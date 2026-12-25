// The text side of a profile that keeps on only some tools of a connector (Profile.tools): the rules it adds to
// `permissions.deny` of Claude Code's settings.json, the `enabled_tools` line of Codex's config.toml, the list inside the
// server of Antigravity, Gemini CLI and VS Code, and the `permission` entries of OpenCode. Every change is one cut of the
// text, so the rest of the file stays byte for byte and undoing it gives the same file back.
// Pure: also runs in a browser.
import { type JsonNode, jsonSpans, memberText, nodeAt, parseJsonc, plainJson, removeItem, removeMember, withoutChild } from './json-edit.ts'
import { keyParts, parseToml, tableByPath, tomlValue } from './toml.ts'

/** One change of a text: at `start`, `removed` gives way to `inserted`. */
export interface TextEdit {
  start: number
  removed: string
  inserted: string
}

export const applyEdit = (text: string, e: TextEdit): string => text.slice(0, e.start) + e.inserted + text.slice(e.start + e.removed.length)

/** The text before the edit, or null when what the edit left is no longer there. */
export function undoEdit(text: string, e: TextEdit): string | null {
  return text.slice(e.start, e.start + e.inserted.length) === e.inserted ? text.slice(0, e.start) + e.removed + text.slice(e.start + e.inserted.length) : null
}

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')

// --- Claude Code: names and permissions.deny

/** How Claude Code writes a connector or tool name in a rule: any character outside `A-Za-z0-9_-` becomes `_`. */
export const ruleName = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_')

export const denyRule = (connector: string, tool: string): string => `mcp__${ruleName(connector)}__${ruleName(tool)}`

/** Claude Code splits a rule at `__`: with a connector name like this one, a rule may reach another connector. */
export const isAmbiguousConnector = (name: string): boolean => ruleName(name).includes('__') || ruleName(name).endsWith('_')

type Container = Exclude<JsonNode, { kind: 'value' }>

const childrenOf = (n: Container) => (n.kind === 'array' ? n.items.map((x) => ({ start: x.start, end: x.end })) : n.members.map((m) => ({ start: m.start, end: m.node.end })))

/** The white space at the start of the line `at` is in, when nothing else comes before it; else null. */
function lineIndent(text: string, at: number): string | null {
  const before = text.slice(text.lastIndexOf('\n', at - 1) + 1, at)
  return /^[ \t]*$/.test(before) ? before : null
}

/** What goes into a container after its last child: `write` gets the indentation of a child (null: on one line). */
function append(text: string, n: Container, depth: number, write: (indent: string | null) => string): TextEdit {
  const eol = eolOf(text)
  const last = childrenOf(n).at(-1)
  if (last) {
    const indent = text.slice(n.start, last.start).includes('\n') ? lineIndent(text, last.start) : null
    return { start: last.end, removed: '', inserted: `,${indent === null ? (/,\s/.test(text) ? ' ' : '') : eol + indent}${write(indent)}` }
  }
  const inner = text.slice(n.start + 1, n.end - 1)
  // A comment in an empty list or object is the person's: it stays, above what goes in.
  const kept = inner.trimEnd()
  const start = n.start + 1 + kept.length
  const removed = inner.slice(kept.length)
  const unit = /\n([ \t]+)\S/.exec(text)?.[1] ?? (kept ? '  ' : undefined)
  if (unit === undefined) return { start, removed, inserted: write(null) }
  const own = unit.repeat(depth)
  return { start, removed, inserted: `${eol}${own}${unit}${write(own + unit)}${eol}${own}` }
}

/** What a settings file the profile creates starts from. */
export const NEW_SETTINGS = '{}\n'

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Whether `permissions.deny` can be written in the settings text (`other`: one of them has another type). */
export function settingsShape(text: string): 'ok' | 'other' {
  const root = parseJsonc(text)
  if (!isObject(root)) return 'other'
  if (root.permissions === undefined) return 'ok'
  if (!isObject(root.permissions)) return 'other'
  return root.permissions.deny === undefined || Array.isArray(root.permissions.deny) ? 'ok' : 'other'
}

/** The rules of `permissions.deny` in the settings text (none when it is missing or has another shape). */
export function denyRules(text: string | null): string[] {
  try {
    const root = parseJsonc(text ?? '{}') as { permissions?: { deny?: unknown } } | null
    const deny = root?.permissions?.deny
    return Array.isArray(deny) ? deny.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The edit that adds the rules at the end of `permissions.deny`, creating what is missing. `text` null: a new file. */
export function addDeny(text: string | null, rules: readonly string[]): { base: string; edit: TextEdit } {
  const base = text ?? NEW_SETTINGS
  const eol = eolOf(base)
  const root = jsonSpans(plainJson(base))
  // A new file has no indentation of its own: two spaces, like the ones Claude Code writes.
  const unit = /\n([ \t]+)\S/.exec(base)?.[1] ?? (base === NEW_SETTINGS ? '  ' : null)
  const list = (indent: string | null) => (indent === null || unit === null ? `[${rules.map((r) => JSON.stringify(r)).join(', ')}]` : `[${eol}${rules.map((r) => indent + unit + JSON.stringify(r)).join(`,${eol}`)}${eol}${indent}]`)
  const deny = (indent: string | null) => `"deny": ${list(indent)}`
  const permissions = (indent: string | null) => (indent === null || unit === null ? `"permissions": { ${deny(null)} }` : `"permissions": {${eol}${indent}${unit}${deny(indent + unit)}${eol}${indent}}`)
  if (base === NEW_SETTINGS) return { base, edit: { start: 1, removed: '', inserted: `${eol}  ${permissions('  ')}${eol}` } }
  const perms = nodeAt(root, ['permissions'])
  if (perms?.kind !== 'object') return { base, edit: append(base, root as Container, 0, permissions) }
  const current = nodeAt(perms, ['deny'])
  if (current?.kind !== 'array') return { base, edit: append(base, perms, 1, deny) }
  return { base, edit: append(base, current, 2, (indent) => rules.map((r) => JSON.stringify(r)).join(indent === null ? ', ' : `,${eol}${indent}`)) }
}

/**
 * Takes the rules out of `permissions.deny` of a file someone changed after the profile: each one once, the last one
 * found. `created` says which containers the profile created: those leave too, if nothing else is in them.
 */
export function removeDeny(text: string, rules: readonly string[], created: { permissions: boolean; deny: boolean }): string {
  let out = text
  for (const rule of rules) {
    const deny = nodeAt(jsonSpans(plainJson(out)), ['permissions', 'deny'])
    if (deny?.kind !== 'array') break
    const at = deny.items.findLastIndex((n) => n.kind === 'value' && out[n.start] === '"' && JSON.parse(out.slice(n.start, n.end)) === rule)
    if (at >= 0) out = removeItem(out, ['permissions', 'deny'], at)
  }
  if (created.deny && /^\[\s*\]$/.test(memberText(out, ['permissions', 'deny']) ?? '')) out = removeMember(out, ['permissions', 'deny'])
  if (created.permissions && /^\{\s*\}$/.test(memberText(out, ['permissions']) ?? '')) out = removeMember(out, ['permissions'])
  return out
}

// --- Antigravity, Gemini CLI and VS Code: a list inside the server

/** The AIs with a list of allowed tools in each server of `mcpServers`, and the list of refused ones, applied over it. */
export const TOOL_LISTS = {
  antigravity: { allow: 'enabledTools', deny: 'disabledTools' },
  'gemini-cli': { allow: 'includeTools', deny: 'excludeTools' },
  vscode: { allow: 'tools', deny: null },
} as const
export type ListAi = keyof typeof TOOL_LISTS
export const isListAi = (ai: string): ai is ListAi => Object.hasOwn(TOOL_LISTS, ai)

/** The text without the member at `path`: the same bytes as before it was appended, and a comment around it stays. */
function withoutAppended(text: string, path: readonly string[]): string {
  const parent = nodeAt(jsonSpans(plainJson(text)), path.slice(0, -1))
  if (parent?.kind !== 'object') return text
  const at = parent.members.findLastIndex((m) => m.key === path.at(-1))
  const before = parent.members[at - 1]
  const appended = before && at === parent.members.length - 1 && /^[\s,]*$/.test(text.slice(before.node.end, parent.members[at]!.start))
  return appended ? withoutChild(text, parent, at) : removeMember(text, path)
}

/** The edit that makes the list `key` of the server the one given: only that value changes, or that member comes in. */
export function setToolList(text: string, connector: string, key: string, tools: readonly string[]): EnabledToolsEdit {
  const server = nodeAt(jsonSpans(plainJson(text)), ['mcpServers', connector])
  if (server?.kind !== 'object') return { reason: 'no-table' }
  const line = `[${tools.map((x) => JSON.stringify(x)).join(', ')}]`
  const own = nodeAt(server, [key])
  if (!own) return { edit: append(text, server, 2, () => `${JSON.stringify(key)}: ${line}`), line, previous: null }
  const previous = text.slice(own.start, own.end)
  return { edit: { start: own.start, removed: previous, inserted: line }, line, previous }
}

/** Puts the list back in a file someone changed after the profile, only while its value is still the profile's. */
export function restoreToolList(text: string, connector: string, key: string, line: string, previous: string | null): string {
  const path = ['mcpServers', connector, key]
  const own = nodeAt(jsonSpans(plainJson(text)), path)
  if (!own || text.slice(own.start, own.end) !== line) return text
  return previous === null ? withoutAppended(text, path) : text.slice(0, own.start) + previous + text.slice(own.end)
}

// --- OpenCode: permission

/** How OpenCode names a server's tool, also in a permission. */
export const openCodeTool = (connector: string, tool: string): string => `${ruleName(connector)}_${ruleName(tool)}`

/**
 * Which tools the configuration denies. The last entry that matches decides, and a tool whose entry is "deny" does not
 * go to the model (`disabled` in packages/opencode/src/permission/index.ts). `tools` is the older way to write the same.
 */
export function openCodeDenies(config: Record<string, unknown>): (tool: string) => boolean {
  const older = isObject(config.tools) ? Object.entries(config.tools).map(([k, v]) => [k, v === false ? 'deny' : 'allow']) : []
  const own = typeof config.permission === 'string' ? { '*': config.permission } : isObject(config.permission) ? config.permission : {}
  const rules = Object.entries({ ...Object.fromEntries(older), ...own }).map(([k, v]) => {
    const last = isObject(v) ? Object.entries(v).at(-1) : null
    const test = new RegExp(`^${k.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 's')
    return { test, deny: last ? last[0] === '*' && last[1] === 'deny' : v === 'deny' }
  })
  return (tool) => rules.findLast((r) => r.test.test(tool))?.deny ?? false
}

/** The edit that adds `"<tool>": "deny"` at the end of `permission`, creating it. A text there ("ask") becomes its `*` entry, which is how OpenCode reads it. */
export function addPermissions(text: string, tools: readonly string[]): TextEdit {
  const root = jsonSpans(plainJson(text)) as Container
  const eol = eolOf(text)
  const entries = (indent: string | null) => tools.map((x) => `${JSON.stringify(x)}: "deny"`).join(indent === null ? ', ' : `,${eol}${indent}`)
  const own = nodeAt(root, ['permission'])
  if (own?.kind === 'object') return append(text, own, 1, entries)
  if (own) {
    const removed = text.slice(own.start, own.end)
    return { start: own.start, removed, inserted: `{ "*": ${removed}, ${entries(null)} }` }
  }
  const unit = /\n([ \t]+)\S/.exec(text)?.[1]
  return append(text, root, 0, (indent) => (indent === null || unit === undefined ? `"permission": { ${entries(null)} }` : `"permission": {${eol}${indent}${unit}${entries(indent + unit)}${eol}${indent}}`))
}

/** Takes those entries out of a file someone changed after the profile, while they still say "deny". `created`: the profile made `permission`. */
export function removePermissions(text: string, tools: readonly string[], created: boolean): string {
  let out = text
  for (const tool of tools) if (memberText(out, ['permission', tool]) === '"deny"') out = withoutAppended(out, ['permission', tool])
  return created && /^\{\s*\}$/.test(memberText(out, ['permission']) ?? '') ? withoutAppended(out, ['permission']) : out
}

// --- Codex: enabled_tools

interface Line {
  start: number
  /** Without the line break. */
  end: number
  /** With the line break. */
  next: number
}

function linesOf(text: string): Line[] {
  const out: Line[] = []
  for (let start = 0; start < text.length; ) {
    const n = text.indexOf('\n', start)
    const next = n < 0 ? text.length : n + 1
    out.push({ start, end: n < 0 ? next : text[n - 1] === '\r' && n > start ? n - 1 : n, next })
    start = next
  }
  return out
}

/** Whether the value that starts at `at` ends inside the text given (lists and triple quotes may go on to other lines). */
function closes(line: string, at: number): boolean {
  let depth = 0
  for (let i = at; i < line.length; i++) {
    const ch = line[i]!
    if (ch === '#') {
      // A comment goes up to the end of its line.
      const end = line.indexOf('\n', i)
      if (end < 0) break
      i = end
      continue
    }
    if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
      const close = line.indexOf(line.slice(i, i + 3), i + 3)
      if (close < 0) return false
      i = close + 2
    } else if (ch === '"' || ch === "'") {
      i++
      while (i < line.length && line[i] !== ch) i += ch === '"' && line[i] === '\\' ? 2 : 1
    } else if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') depth--
  }
  return depth <= 0
}

const KEY = 'enabled_tools'
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** The header line of the table and the line of its `enabled_tools`, skipping the lines a long value takes. */
function findKey(text: string, path: readonly string[]): { header: Line; key: Line | null; closed: boolean } | null {
  const lines = linesOf(text)
  let header: Line | null = null
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n]!
    const s = text.slice(l.start, l.end)
    const t = s.trim()
    if (!t || t.startsWith('#')) continue
    if (t.startsWith('[')) {
      if (header) break
      const m = /^\[\s*([^[].*?)\s*\]\s*(?:#.*)?$/.exec(t)
      if (m && same(keyParts(m[1]!), path)) header = l
      continue
    }
    const eq = /^\s*(?:"[^"]*"|'[^']*'|[^="'])*=/.exec(s)?.[0].length
    if (eq === undefined) continue
    const closed = closes(s, eq)
    if (header && same(keyParts(s.slice(0, eq - 1)), [KEY])) return { header, key: l, closed }
    if (closed) continue
    // The value goes on: up to the line where the text from here on is closed.
    let end = n + 1
    while (end < lines.length && !closes(text.slice(l.start, lines[end]!.end), eq)) end++
    n = end
  }
  return header && { header, key: null, closed: true }
}

export type EnabledToolsEdit = { edit: TextEdit; line: string; previous: string | null } | { reason: 'multiline-value' | 'no-table' }

/** The edit that makes `enabled_tools` of `[mcp_servers.<connector>]` the list given: only that line changes. */
export function setEnabledTools(text: string, connector: string, tools: readonly string[]): EnabledToolsEdit {
  const found = findKey(text, ['mcp_servers', connector])
  if (!found) return { reason: 'no-table' }
  const line = `${KEY} = ${tomlValue([...tools])}`
  const { header, key } = found
  if (key) {
    if (!found.closed) return { reason: 'multiline-value' }
    const previous = text.slice(key.start, key.end)
    return { edit: { start: key.start, removed: previous, inserted: line }, line, previous }
  }
  const eol = eolOf(text)
  const inserted = header.next === header.end ? eol + line : line + eol
  return { edit: { start: header.next, removed: '', inserted }, line, previous: null }
}

/** Puts `enabled_tools` back in a file someone changed after the profile, only while the line is still the profile's. */
export function restoreEnabledTools(text: string, connector: string, line: string, previous: string | null): string {
  const found = findKey(text, ['mcp_servers', connector])
  if (!found?.key || !found.closed || text.slice(found.key.start, found.key.end) !== line) return text
  const { start, end, next } = found.key
  if (previous !== null) return text.slice(0, start) + previous + text.slice(end)
  return text.slice(0, start) + text.slice(next)
}

/** `enabled_tools` and `disabled_tools` of the connector's table in the config.toml text; null: no such table. */
export function codexToolLists(text: string | null, connector: string): { enabled?: string[]; disabled?: string[] } | null {
  const table = tableByPath(parseToml(text ?? ''), ['mcp_servers', connector])
  return table ? toolLists(table.values) : null
}

/** The two lists of a Codex connector's configuration. */
export function toolLists(config: object): { enabled?: string[]; disabled?: string[] } {
  const c = config as Record<string, unknown>
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)
  const enabled = names(c.enabled_tools)
  const disabled = names(c.disabled_tools)
  return { ...(enabled ? { enabled } : {}), ...(disabled ? { disabled } : {}) }
}
