// A descrição de um conector MCP que vai para o contexto, o manifesto da biblioteca e as respostas do conector.
// Segredo costuma morar nos argumentos (--token=...) e no endereço (?api_key=...): a descrição guarda só o que
// identifica o conector, nunca a linha inteira.

/** Esquema e host (com porta) de um endereço, sem usuário, senha, caminho nem parâmetros. Vazio se não for endereço. */
export function origemDe(url: string): string {
  try {
    const u = new URL(String(url).trim())
    return u.host ? `${u.protocol}//${u.host}` : ''
  } catch {
    return ''
  }
}

const ENDERECO = /^[a-z][\w+.-]*:\/\//i
const LANCADORES = new Set(['npx', 'uvx', 'bunx'])
const nomeDoPrograma = (exe: string) => (exe.split(/[\\/]/).pop() || '').toLowerCase().replace(/\.(exe|cmd|bat)$/, '')

/** O primeiro argumento que não é opção; se for um endereço, só a origem dele. */
function primeiroArgumento(args: readonly string[]): string {
  const a = args.find((x) => x && !x.startsWith('-'))
  if (!a) return ''
  return ENDERECO.test(a) ? origemDe(a) : a
}

/**
 * Por comando: o executável e, para npx, uvx, bunx e pnpm dlx, o primeiro argumento que não é opção; para os outros
 * (docker, node <script>), só o executável. No Windows, `cmd /c npx ...` vale como o `npx ...` de dentro.
 */
export function descricaoDeComando(comando: string, args: readonly string[] = []): string {
  const exe = String(comando || '').trim()
  if (!exe) return ''
  const nome = nomeDoPrograma(exe)
  if (nome === 'cmd' && String(args[0] || '').toLowerCase() === '/c' && args[1]) return descricaoDeComando(String(args[1]), args.slice(2).map(String))
  if (LANCADORES.has(nome)) {
    const pacote = primeiroArgumento(args.map(String))
    return pacote ? `${exe} ${pacote}` : exe
  }
  if (nome === 'pnpm' && args[0] === 'dlx') {
    const pacote = primeiroArgumento(args.slice(1).map(String))
    return pacote ? `${exe} dlx ${pacote}` : `${exe} dlx`
  }
  return exe
}

/** A descrição de um conector pela configuração dele: a origem do endereço ou o comando resumido. */
export function descricaoDeConector(c: { url?: unknown; command?: unknown; args?: unknown }): string {
  if (c.url) return origemDe(String(c.url))
  return descricaoDeComando(String(c.command || ''), Array.isArray(c.args) ? c.args.map(String) : [])
}

/**
 * Uma descrição que já foi gravada com a linha inteira (antes desta regra) vira a nova. Descrição que já é a nova
 * continua igual.
 */
export function descricaoSemSegredo(linha: string): string {
  const t = String(linha || '').trim()
  if (ENDERECO.test(t)) return origemDe(t.split(/\s+/)[0]!)
  const [comando, ...args] = t.split(/\s+/)
  return descricaoDeComando(comando || '', args)
}
