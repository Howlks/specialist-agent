// Minimal TOML for the Codex config.toml: reads tables and simple values and changes one key by touching only its
// line, without rewriting the file (comments and order stay as the person left them).

export interface TomlTable {
  path: string[]
  /** [[table]] (array of tables). */
  isList: boolean
  /** Header line (-1 at the root). */
  line: number
  values: Record<string, unknown>
}

/** "a.b.\"c d\"" → ["a", "b", "c d"] */
export function keyParts(s: string): string[] {
  const out: string[] = []
  let i = 0
  const t = s.trim()
  while (i < t.length) {
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] === '"' || t[i] === "'") {
      const q = t[i]!
      let j = i + 1
      let v = ''
      while (j < t.length && t[j] !== q) {
        if (q === '"' && t[j] === '\\') j++
        v += t[j]
        j++
      }
      out.push(v)
      i = j + 1
    } else {
      let j = i
      while (j < t.length && t[j] !== '.' && t[j] !== ' ' && t[j] !== '\t') j++
      out.push(t.slice(i, j))
      i = j
    }
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] === '.') i++
  }
  return out
}

const header = (line: string): { path: string[]; isList: boolean } | null => {
  const m = /^\s*(\[\[?)\s*(.+?)\s*\]\]?\s*(?:#.*)?$/.exec(line)
  return m ? { path: keyParts(m[2]!), isList: m[1] === '[[' } : null
}

/** Reads a simple TOML value starting at i. Returns the value and where it stopped. */
function readValue(s: string, i: number): [unknown, number] {
  while (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === '\r') i++
  const c = s[i]
  if (s.startsWith('"""', i) || s.startsWith("'''", i)) {
    const q = s.slice(i, i + 3)
    const end = s.indexOf(q, i + 3)
    return [s.slice(i + 3, end < 0 ? s.length : end).replace(/^\r?\n/, ''), end < 0 ? s.length : end + 3]
  }
  if (c === '"') {
    let j = i + 1
    let v = ''
    while (j < s.length && s[j] !== '"') {
      if (s[j] === '\\') {
        const e = s[j + 1]
        v += e === 'n' ? '\n' : e === 't' ? '\t' : e === '\\' ? '\\' : e === '"' ? '"' : e || ''
        j += 2
        continue
      }
      v += s[j]
      j++
    }
    return [v, j + 1]
  }
  if (c === "'") {
    const end = s.indexOf("'", i + 1)
    return [s.slice(i + 1, end), end + 1]
  }
  if (c === '[') {
    const arr: unknown[] = []
    i++
    for (;;) {
      while (/[\s,]/.test(s[i] || '') || s[i] === '#') {
        if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++
        else i++
      }
      if (i >= s.length || s[i] === ']') return [arr, i + 1]
      const [v, j] = readValue(s, i)
      arr.push(v)
      i = j
    }
  }
  if (c === '{') {
    const obj: Record<string, unknown> = {}
    i++
    for (;;) {
      while (/[\s,]/.test(s[i] || '')) i++
      if (i >= s.length || s[i] === '}') return [obj, i + 1]
      const eq = s.indexOf('=', i)
      if (eq < 0) return [obj, s.length]
      const key = keyParts(s.slice(i, eq)).join('.')
      const [v, j] = readValue(s, eq + 1)
      obj[key] = v
      i = j
    }
  }
  const m = /^[^\s,\]}#]+/.exec(s.slice(i))
  const raw = m ? m[0] : ''
  const v = raw === 'true' ? true : raw === 'false' ? false : /^[+-]?\d[\d_]*(\.\d+)?$/.test(raw) ? Number(raw.replace(/_/g, '')) : raw
  return [v, i + raw.length]
}

export function parseToml(text: string): TomlTable[] {
  const s = String(text || '').replace(/\r\n/g, '\n')
  const lines = s.split('\n')
  const starts: number[] = []
  let pos = 0
  for (const l of lines) {
    starts.push(pos)
    pos += l.length + 1
  }
  const tables: TomlTable[] = [{ path: [], isList: false, line: -1, values: {} }]
  let current = tables[0]!
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n]!
    if (!l.trim() || l.trim().startsWith('#')) continue
    const h = header(l)
    if (h && l.trim().startsWith('[')) {
      current = { ...h, line: n, values: {} }
      tables.push(current)
      continue
    }
    const eq = l.indexOf('=')
    if (eq < 0) continue
    const key = keyParts(l.slice(0, eq)).join('.')
    const [v, end] = readValue(s, starts[n]! + eq + 1)
    current.values[key] = v
    // Multi-line value (list or long text): skips the lines it took.
    while (n + 1 < lines.length && starts[n + 1]! < end) n++
  }
  return tables
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** The lines of the text, each with its own line break (the last one may have none). */
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
const bare = (line: string) => line.replace(/\r?\n$/, '')
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')

/** Where the table starts and ends (the next header line), or null. */
function range(lines: string[], path: readonly string[]): [number, number] | null {
  let start = -1
  for (let n = 0; n < lines.length; n++) {
    const l = bare(lines[n]!)
    if (!l.trim().startsWith('[')) continue
    const h = header(l)
    if (!h) continue
    if (start >= 0) return [start, n]
    if (!h.isList && same(h.path, path)) start = n
  }
  return start >= 0 ? [start, lines.length] : null
}

/**
 * Changes (or removes, with value null) one key of a table: only its line changes, and every other line keeps its own
 * line break. The value comes already in TOML ("false"); a simple value gives way to it with the spaces and the comment
 * of its line kept. Returns the new text, or null if the table does not exist.
 */
export function setKey(text: string, path: readonly string[], key: string, tomlValue: string | null): string | null {
  const lines = linesOf(text)
  const r = range(lines, path)
  if (!r) return null
  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\s*=[ \\t]*`)
  const found = lines.slice(r[0] + 1, r[1]).findIndex((l) => re.test(l))
  if (found >= 0) {
    const n = r[0] + 1 + found
    const line = bare(lines[n]!)
    const end = lines[n]!.slice(line.length)
    if (tomlValue !== null) {
      const start = re.exec(line)![0]
      const simple = /^(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'[\]{},#]+)([ \t]*(?:#.*)?)$/.exec(line.slice(start.length))
      lines[n] = (simple ? start + tomlValue + simple[1]! : `${key} = ${tomlValue}`) + end
    } else {
      lines.splice(n, 1)
      // The last line of the file, without a line break: the one before it becomes the last, as it was before the key.
      if (!end) lines[n - 1] = bare(lines[n - 1]!)
    }
  } else if (tomlValue !== null) {
    const top = bare(lines[r[0]]!)
    const end = lines[r[0]]!.slice(top.length)
    lines.splice(r[0], 1, top + (end || eolOf(text)), `${key} = ${tomlValue}${end}`)
  }
  return lines.join('')
}

/** A TOML key: without quotes when possible. */
export const tomlKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k))

/** A value TOML can hold on one line: text, number, boolean, a list or an inline table of those. */
export type TomlInput = string | number | boolean | readonly TomlInput[] | { readonly [k: string]: TomlInput | null | undefined }

/** The value in TOML, on one line: an object becomes an inline table (`{ KEY = "v" }`); null and undefined keys are left out. */
export function tomlValue(v: TomlInput): string {
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return `[${v.map(tomlValue).join(', ')}]`
  const pairs = Object.entries(v as Record<string, TomlInput | null | undefined>).filter((e): e is [string, TomlInput] => e[1] !== null && e[1] !== undefined)
  return pairs.length ? `{ ${pairs.map(([k, x]) => `${tomlKey(k)} = ${tomlValue(x)}`).join(', ')} }` : '{}'
}

/**
 * Appends a table at the end, after a blank line; the text before it stays whole. Objects go as inline tables, and null
 * or undefined values are left out.
 */
export function appendTable(text: string, path: readonly string[], values: Record<string, TomlInput | null | undefined>): string {
  const eol = eolOf(text)
  const lines = [`[${path.map(tomlKey).join('.')}]`, ...Object.entries(values).flatMap(([k, v]) => (v === null || v === undefined ? [] : [`${tomlKey(k)} = ${tomlValue(v)}`]))]
  const gap = !text.trim() ? '' : !text.endsWith('\n') ? eol + eol : /\n[ \t]*\r?\n$/.test(text) ? '' : eol
  return text + gap + lines.join(eol) + eol
}

/**
 * Removes the whole table (header and keys, up to the next header). Comment lines right above the next header belong
 * to it (`# blender for 3D` over `[mcp_servers.blender]`) and stay. A table at the end of the file takes the blank line
 * above it too. Every other line stays as it is. Returns null if the table does not exist.
 */
export function removeTable(text: string, path: readonly string[]): string | null {
  const lines = linesOf(text)
  const r = range(lines, path)
  if (!r) return null
  let start = r[0]
  let end = r[1]
  if (end < lines.length) {
    // Back over the comments and blank lines above the next header; the first comment of that run starts what stays.
    let top = end
    while (top > r[0] + 1 && (!lines[top - 1]!.trim() || lines[top - 1]!.trim().startsWith('#'))) top--
    const comment = lines.slice(top, end).findIndex((l) => l.trim().startsWith('#'))
    if (comment >= 0) end = top + comment
  } else if (start > 0 && !lines[start - 1]!.trim()) start--
  lines.splice(start, end - start)
  return lines.join('')
}

export const tableByPath = (tables: readonly TomlTable[], path: readonly string[]) => tables.find((t) => !t.isList && same(t.path, path))

const startsWith = (a: readonly string[], b: readonly string[]) => b.every((x, i) => a[i] === x)

/** Whether `rest` is defined inside a value: keys come flattened with dots ("env.KEY") and inline tables nest. */
function definedIn(value: unknown, rest: readonly string[]): boolean {
  if (!rest.length) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).some(([k, v]) => {
    const parts = k.split('.')
    if (parts.length >= rest.length) return startsWith(parts, rest)
    return startsWith(rest, parts) && definedIn(v, rest.slice(parts.length))
  })
}

/**
 * Whether the key path exists in any form TOML allows: a [header] at it or under it, a dotted key
 * (`mcp_servers.x.command = ...`, also inside `[mcp_servers]`) or an inline table (`x = { ... }`).
 */
export function keyDefined(tables: readonly TomlTable[], path: readonly string[]): boolean {
  return tables.some((t) => {
    if (t.path.length >= path.length) return startsWith(t.path, path)
    return startsWith(path, t.path) && definedIn(t.values, path.slice(t.path.length))
  })
}
