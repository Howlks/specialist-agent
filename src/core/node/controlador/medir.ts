// Mede quanto um conector MCP custa: liga o servidor (stdio), pede a lista de ferramentas e desliga.
// Só roda com "contexto --medir". Conectores remotos (url) ficam na estimativa: pedem login.
import { spawn } from 'node:child_process'
import type { FerramentaMcp } from '../../controlador/tokens.ts'
import type { ConfigMcp, Medidas } from './adaptador.ts'
import { digital } from './adaptador.ts'
import { lerJson, gravarJson } from './arquivos.ts'

const aspas = (a: string) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)

export async function medirServidor(c: ConfigMcp, { tempo = 20000, env = process.env }: { tempo?: number; env?: Record<string, string | undefined> } = {}): Promise<FerramentaMcp[]> {
  if (!c.command) throw new Error('conector remoto: não dá para medir sem login')
  const win = process.platform === 'win32'
  // No Windows, npx e outros .cmd só rodam pelo shell.
  const filho = win
    ? spawn([c.command, ...(c.args || [])].map(aspas).join(' '), { shell: true, env: { ...env, ...(c.env || {}) }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    : spawn(c.command, c.args || [], { env: { ...env, ...(c.env || {}) }, stdio: ['pipe', 'pipe', 'ignore'] })
  const enviar = (m: unknown) => filho.stdin.write(JSON.stringify(m) + '\n')
  const ferramentas: FerramentaMcp[] = []
  try {
    return await new Promise<FerramentaMcp[]>((ok, erro) => {
      const relogio = setTimeout(() => erro(new Error('o conector não respondeu a tempo')), tempo)
      let resto = ''
      let paginas = 0
      filho.on('error', (e) => (clearTimeout(relogio), erro(e)))
      filho.on('exit', () => (clearTimeout(relogio), erro(new Error('o conector fechou antes de responder'))))
      filho.stdout.on('data', (b: Buffer) => {
        resto += b.toString('utf8')
        let n
        while ((n = resto.indexOf('\n')) >= 0) {
          const linha = resto.slice(0, n).trim()
          resto = resto.slice(n + 1)
          if (!linha.startsWith('{')) continue
          let msg: { id?: number; result?: { tools?: FerramentaMcp[]; nextCursor?: string }; error?: { message?: string } }
          try {
            msg = JSON.parse(linha)
          } catch {
            continue
          }
          if (msg.id === 1) {
            enviar({ jsonrpc: '2.0', method: 'notifications/initialized' })
            enviar({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
          } else if (msg.id === 2) {
            if (msg.error) return clearTimeout(relogio), erro(new Error(msg.error.message || 'erro do conector'))
            ferramentas.push(...(msg.result?.tools || []))
            if (msg.result?.nextCursor && ++paginas < 10) enviar({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { cursor: msg.result.nextCursor } })
            else return clearTimeout(relogio), ok(ferramentas)
          }
        }
      })
      enviar({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'specialist-agent-medidor', version: '1' } } })
    })
  } finally {
    filho.stdin.end()
    // Pelo shell do Windows, o kill fecha só o cmd: o taskkill /T leva junto o servidor.
    if (win && filho.pid) spawn('taskkill', ['/pid', String(filho.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined)
    else filho.kill()
  }
}

export const lerMedidas = (arquivo: string): Medidas => lerJson<Medidas>(arquivo, {})

/** Mede os conectores e guarda só nomes, descrições e esquemas (nunca a configuração, que pode ter senha). */
export async function medirTodos(
  conectores: readonly { nome: string; config: ConfigMcp }[],
  arquivo: string,
  { medir = medirServidor, agora = () => new Date() }: { medir?: (c: ConfigMcp) => Promise<FerramentaMcp[]>; agora?: () => Date } = {},
): Promise<{ nome: string; ferramentas?: number; erro?: string }[]> {
  const medidas = lerMedidas(arquivo)
  const out = await Promise.all(
    conectores.map(async ({ nome, config }) => {
      try {
        const ferramentas = (await medir(config)).map((f) => ({ name: String(f.name), description: f.description, inputSchema: f.inputSchema }))
        medidas[digital(config)] = { ferramentas, em: agora().toISOString() }
        return { nome, ferramentas: ferramentas.length }
      } catch (e) {
        return { nome, erro: e instanceof Error ? e.message : String(e) }
      }
    }),
  )
  gravarJson(arquivo, medidas)
  return out
}
