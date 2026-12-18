// Measures what an MCP server costs: starts the server (stdio), asks for the tool list (and keeps the instructions
// text of its initialize answer) and stops it. Runs only with "context --measure". Remote servers (url) stay on the
// estimate: they need a login.
import { spawn } from 'node:child_process'
import type { McpTool } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { type McpConfig, measurementKey, withPluginRoot } from './adapter.ts'
import { readJson, writeJson } from './files.ts'
import { type Measurements, measurementsFromDisk, measurementsToDisk } from './store-format.ts'

/** The measurements file, inside the controller's home folder. Name shared with the manager. */
export const MEASUREMENTS_FILE = 'mcp-measurements.json'

const quote = (a: string) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)

export interface MeasureOptions {
  timeout?: number
  env?: Record<string, string | undefined>
  /** The folder of the Claude Code plugin that declares the server: `${CLAUDE_PLUGIN_ROOT}` becomes it. */
  pluginRoot?: string
  /** The folder the server runs in (a project server: the project folder). */
  cwd?: string
}

/** What a server sends when asked: its tools and the instructions text of the `initialize` answer. */
export interface ServerInspection {
  tools: McpTool[]
  instructions?: string
}


/** Measures one server: its tools (see `inspectServer` for the instructions too). */
export async function measureServer(c: McpConfig, options: MeasureOptions = {}): Promise<McpTool[]> {
  return (await inspectServer(c, options)).tools
}

/** Starts the server (stdio), asks for `initialize` and `tools/list`, and stops it. */
export async function inspectServer(config: McpConfig, { timeout = 20000, env = process.env, pluginRoot, cwd }: MeasureOptions = {}): Promise<ServerInspection> {
  if (!config.command) throw new Error(t().err.remoteNoLogin)
  const c = withPluginRoot(config, pluginRoot)
  const command = c.command!
  const win = process.platform === 'win32'
  const childEnv = { ...env, ...(pluginRoot ? { CLAUDE_PLUGIN_ROOT: pluginRoot } : {}), ...(c.env || {}) }
  // On Windows, npx and other .cmd files only run through the shell.
  const child = win
    ? spawn([command, ...(c.args || [])].map(quote).join(' '), { shell: true, env: childEnv, cwd, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    : spawn(command, c.args || [], { env: childEnv, cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  // A server that dies before reading makes the pipe fail (EPIPE): without a listener that error would end this
  // process. The exit and the timeout already end the measurement with a message.
  child.stdin.on('error', () => undefined)
  const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n')
  const tools: McpTool[] = []
  let instructions: string | undefined
  try {
    return await new Promise<ServerInspection>((resolve, reject) => {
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
          let msg: { id?: number; result?: { tools?: McpTool[]; nextCursor?: string; instructions?: unknown }; error?: { message?: string } }
          try {
            msg = JSON.parse(line)
          } catch {
            continue
          }
          if (msg.id === 1) {
            if (typeof msg.result?.instructions === 'string' && msg.result.instructions.trim()) instructions = msg.result.instructions
            send({ jsonrpc: '2.0', method: 'notifications/initialized' })
            send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
          } else if (msg.id === 2) {
            if (msg.error) return clearTimeout(clock), reject(new Error(msg.error.message || t().err.serverError))
            tools.push(...(msg.result?.tools || []))
            if (msg.result?.nextCursor && ++pages < 10) send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { cursor: msg.result.nextCursor } })
            else return clearTimeout(clock), resolve({ tools, ...(instructions ? { instructions } : {}) })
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

/** A server to measure: the configuration as written and how to start it (with it, the key of the measurement). */
export interface MeasureTarget {
  name: string
  config: McpConfig
  /** The id of the Claude Code plugin that declares it (shown with the name). */
  plugin?: string
  pluginRoot?: string
  cwd?: string
}

export interface MeasureResult {
  name: string
  plugin?: string
  tools?: number
  error?: string
  /**
   * Not started: turned off by the person, remote (it stays on the estimate), or from the project's own files without
   * the person's approval (`untrusted`). Only with `listSkipped`.
   */
  skipped?: 'off' | 'remote' | 'untrusted'
  /** The same server (same configuration, started the same way) as this one, measured once: its tools or error are copied. */
  sameAs?: string
}

/** How many servers start at the same time: each may download a package (npx, uvx) and has its own timeout. */
export const MEASURE_CONCURRENCY = 4

/** Runs `fn` on every item, at most `limit` at a time; the answers keep the order of the items. */
async function inPool<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/**
 * Measures the servers, `MEASURE_CONCURRENCY` at a time, and keeps only names, descriptions, schemas and the
 * instructions text (never the configuration, which may hold a password), by `measurementKey`. `measure` may answer
 * the tools alone or `{ tools, instructions }`. The answers keep the order of the servers.
 */
export async function measureAll(
  servers: readonly MeasureTarget[],
  file: string,
  { measure = inspectServer, now = () => new Date() }: { measure?: (c: McpConfig, options: MeasureOptions) => Promise<McpTool[] | ServerInspection>; now?: () => Date } = {},
): Promise<MeasureResult[]> {
  const measurements = readMeasurements(file)
  const out = await inPool(servers, MEASURE_CONCURRENCY, async ({ name, config, plugin, pluginRoot, cwd }): Promise<MeasureResult> => {
    const who = plugin ? { name, plugin } : { name }
    try {
      const answer = await measure(config, { ...(pluginRoot ? { pluginRoot } : {}), ...(cwd ? { cwd } : {}) })
      const found = Array.isArray(answer) ? { tools: answer } : answer
      const tools = (found.tools || []).map((x) => ({ name: String(x.name), description: x.description, inputSchema: x.inputSchema }))
      const instructions = typeof found.instructions === 'string' && found.instructions.trim() ? found.instructions : undefined
      measurements[measurementKey(config, { pluginRoot, cwd })] = { tools, at: now().toISOString(), ...(instructions ? { instructions } : {}) }
      return { ...who, tools: tools.length }
    } catch (e) {
      return { ...who, error: e instanceof Error ? e.message : String(e) }
    }
  })
  writeJson(file, measurementsToDisk(measurements))
  return out
}