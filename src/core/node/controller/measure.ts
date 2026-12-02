// Measures what an MCP server costs: starts the server (stdio), asks for the tool list and stops it.
// Runs only with "context --measure". Remote servers (url) stay on the estimate: they need a login.
import { spawn } from 'node:child_process'
import type { McpTool } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { type McpConfig, fingerprint } from './adapter.ts'
import { readJson, writeJson } from './files.ts'
import { type Measurements, measurementsFromDisk, measurementsToDisk } from './store-format.ts'

/** The measurements file, inside the controller's home folder. Name shared with the manager. */
export const MEASUREMENTS_FILE = 'mcp-medidas.json'

const quote = (a: string) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)

export async function measureServer(c: McpConfig, { timeout = 20000, env = process.env }: { timeout?: number; env?: Record<string, string | undefined> } = {}): Promise<McpTool[]> {
  if (!c.command) throw new Error(t().err.remoteNoLogin)
  const win = process.platform === 'win32'
  // On Windows, npx and other .cmd files only run through the shell.
  const child = win
    ? spawn([c.command, ...(c.args || [])].map(quote).join(' '), { shell: true, env: { ...env, ...(c.env || {}) }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    : spawn(c.command, c.args || [], { env: { ...env, ...(c.env || {}) }, stdio: ['pipe', 'pipe', 'ignore'] })
  // A server that dies before reading makes the pipe fail (EPIPE): without a listener that error would end this
  // process. The exit and the timeout already end the measurement with a message.
  child.stdin.on('error', () => undefined)
  const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n')
  const tools: McpTool[] = []
  try {
    return await new Promise<McpTool[]>((resolve, reject) => {
      const clock = setTimeout(() => reject(new Error(t().err.noAnswer)), timeout)
      let rest = ''
      let pages = 0
      child.on('error', (e) => (clearTimeout(clock), reject(e)))
      child.on('exit', () => (clearTimeout(clock), reject(new Error(t().err.closed))))
      child.stdout.on('data', (b: Buffer) => {
        rest += b.toString('utf8')
        let n
        while ((n = rest.indexOf('\n')) >= 0) {
          const line = rest.slice(0, n).trim()
          rest = rest.slice(n + 1)
          if (!line.startsWith('{')) continue
          let msg: { id?: number; result?: { tools?: McpTool[]; nextCursor?: string }; error?: { message?: string } }
          try {
            msg = JSON.parse(line)
          } catch {
            continue
          }
          if (msg.id === 1) {
            send({ jsonrpc: '2.0', method: 'notifications/initialized' })
            send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
          } else if (msg.id === 2) {
            if (msg.error) return clearTimeout(clock), reject(new Error(msg.error.message || t().err.serverError))
            tools.push(...(msg.result?.tools || []))
            if (msg.result?.nextCursor && ++pages < 10) send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { cursor: msg.result.nextCursor } })
            else return clearTimeout(clock), resolve(tools)
          }
        }
      })
      send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'specialist-context-meter', version: '1' } } })
    })
  } finally {
    child.stdin.end()
    // Through the Windows shell, kill closes only cmd: taskkill /T takes the server along.
    if (win && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined)
    else child.kill()
  }
}

export const readMeasurements = (file: string): Measurements => measurementsFromDisk(readJson<unknown>(file, {}))

/** Measures the servers and keeps only names, descriptions and schemas (never the configuration, which may hold a password). */
export async function measureAll(
  servers: readonly { name: string; config: McpConfig }[],
  file: string,
  { measure = measureServer, now = () => new Date() }: { measure?: (c: McpConfig) => Promise<McpTool[]>; now?: () => Date } = {},
): Promise<{ name: string; tools?: number; error?: string }[]> {
  const measurements = readMeasurements(file)
  const out = await Promise.all(
    servers.map(async ({ name, config }) => {
      try {
        const tools = (await measure(config)).map((x) => ({ name: String(x.name), description: x.description, inputSchema: x.inputSchema }))
        measurements[fingerprint(config)] = { tools, at: now().toISOString() }
        return { name, tools: tools.length }
      } catch (e) {
        return { name, error: e instanceof Error ? e.message : String(e) }
      }
    }),
  )
  writeJson(file, measurementsToDisk(measurements))
  return out
}
