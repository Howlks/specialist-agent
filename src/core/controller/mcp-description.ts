// The description of an MCP server that goes into the context, the library manifest and the connector's answers.
// Secrets usually live in the arguments (--token=...) and in the address (?api_key=...): the description keeps only
// what identifies the server, never the whole line.

/** Scheme and host (with port) of an address, without user, password, path or parameters. Empty if not an address. */
export function originOf(url: string): string {
  try {
    const u = new URL(String(url).trim())
    return u.host ? `${u.protocol}//${u.host}` : ''
  } catch {
    return ''
  }
}

const ADDRESS = /^[a-z][\w+.-]*:\/\//i
const LAUNCHERS = new Set(['npx', 'uvx', 'bunx'])
const programName = (exe: string) => (exe.split(/[\\/]/).pop() || '').toLowerCase().replace(/\.(exe|cmd|bat)$/, '')

/** The first argument that is not an option; if it is an address, only its origin. */
function firstArgument(args: readonly string[]): string {
  const a = args.find((x) => x && !x.startsWith('-'))
  if (!a) return ''
  return ADDRESS.test(a) ? originOf(a) : a
}

/**
 * By command: the executable and, for npx, uvx, bunx and pnpm dlx, the first argument that is not an option; for the
 * others (docker, node <script>), only the executable. On Windows, `cmd /c npx ...` counts as the inner `npx ...`.
 */
export function commandDescription(command: string, args: readonly string[] = []): string {
  const exe = String(command || '').trim()
  if (!exe) return ''
  const name = programName(exe)
  if (name === 'cmd' && String(args[0] || '').toLowerCase() === '/c' && args[1]) return commandDescription(String(args[1]), args.slice(2).map(String))
  if (LAUNCHERS.has(name)) {
    const pkg = firstArgument(args.map(String))
    return pkg ? `${exe} ${pkg}` : exe
  }
  if (name === 'pnpm' && args[0] === 'dlx') {
    const pkg = firstArgument(args.slice(1).map(String))
    return pkg ? `${exe} dlx ${pkg}` : `${exe} dlx`
  }
  return exe
}

/** The description of a server from its configuration: the origin of the address or the summarized command. */
export function serverDescription(c: { url?: unknown; command?: unknown; args?: unknown }): string {
  if (c.url) return originOf(String(c.url))
  return commandDescription(String(c.command || ''), Array.isArray(c.args) ? c.args.map(String) : [])
}

/**
 * A description written with the whole line (before this rule) becomes the new one. A description that already is
 * the new one stays the same.
 */
export function descriptionWithoutSecrets(line: string): string {
  const t = String(line || '').trim()
  if (ADDRESS.test(t)) return originOf(t.split(/\s+/)[0]!)
  const [command, ...args] = t.split(/\s+/)
  return commandDescription(command || '', args)
}
