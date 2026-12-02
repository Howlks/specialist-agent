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
 * A command line split into the executable and its arguments, for a configuration that puts the arguments inside
 * `command`. A quoted head is the executable; a path ending in .exe, .cmd, .bat or .com followed by a space ends there
 * (so `C:\Program Files\nodejs\node.exe` stays whole); otherwise the first word is the executable. The arguments are
 * split by spaces, without quotes: only the first one that is not an option is ever shown.
 */
export function splitCommand(command: string): { exe: string; args: string[] } {
  const s = String(command || '').trim()
  const words = (rest: string | undefined) => (rest || '').split(/\s+/).filter(Boolean)
  if (!/\s/.test(s)) return { exe: s, args: [] }
  const quoted = /^(["'])(.*?)\1(?:\s+([\s\S]*))?$/.exec(s)
  if (quoted) return { exe: quoted[2]!, args: words(quoted[3]) }
  // Only a command that starts as a path: "npx -y mcp.example.com" is a launcher with a package, not a program.
  const program = /^(?:[a-z]:[\\/]|[\\/~.])/i.test(s) ? /^(.*?\.(?:exe|cmd|bat|com))(?:\s+([\s\S]*))?$/i.exec(s) : null
  if (program) return { exe: program[1]!, args: words(program[2]) }
  const [exe, ...args] = words(s)
  return { exe: exe!, args }
}

/** A command wrapped whole in quotes, without them. */
const unquote = (s: string) => /^(["'])(.*)\1$/.exec(s)?.[2] ?? s

/**
 * The executable as the description shows it: in double quotes when it has a space and `splitCommand` would not read
 * it back whole (a path without .exe, .cmd, .bat or .com), so the description read again stays the same.
 */
const shown = (exe: string) => (/\s/.test(exe) && splitCommand(`${exe} x`).exe !== exe ? `"${exe}"` : exe)

/**
 * By command: the executable and, for npx, uvx, bunx and pnpm dlx, the first argument that is not an option; for the
 * others (docker, node <script>), only the executable. On Windows, `cmd /c npx ...` counts as the inner `npx ...`. A
 * command with the arguments inside it (no separate `args`) is split first (see `splitCommand`); with separate `args`,
 * the command is the whole executable, spaces and all (`/Users/ana/Library/Application Support/Foo/server`).
 */
export function commandDescription(command: string, args: readonly string[] = []): string {
  const split = args.length ? { exe: unquote(String(command || '').trim()), args: [] } : splitCommand(command)
  const exe = split.exe
  if (!exe) return ''
  if (split.args.length) args = split.args
  const name = programName(exe)
  if (name === 'cmd' && String(args[0] || '').toLowerCase() === '/c' && args[1]) return commandDescription(String(args[1]), args.slice(2).map(String))
  if (LAUNCHERS.has(name)) {
    const pkg = firstArgument(args.map(String))
    return pkg ? `${shown(exe)} ${pkg}` : shown(exe)
  }
  if (name === 'pnpm' && args[0] === 'dlx') {
    const pkg = firstArgument(args.slice(1).map(String))
    return pkg ? `${shown(exe)} dlx ${pkg}` : `${shown(exe)} dlx`
  }
  return shown(exe)
}

/** The description of a server from its configuration: the origin of the address or the summarized command. */
export function serverDescription(c: { url?: unknown; command?: unknown; args?: unknown }): string {
  if (c.url) return originOf(String(c.url))
  return commandDescription(String(c.command || ''), Array.isArray(c.args) ? c.args.map(String) : [])
}

/**
 * A description written with the whole line (before this rule) becomes the new one. A description that already is
 * the new one stays the same (an executable with spaces comes in quotes, which `splitCommand` reads back whole).
 */
export function descriptionWithoutSecrets(line: string): string {
  const t = String(line || '').trim()
  if (ADDRESS.test(t)) return originOf(t.split(/\s+/)[0]!)
  return commandDescription(t)
}
