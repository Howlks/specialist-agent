// Which tools of a connector stay on. The profile's `tools` says it; Claude Code gets the other tools in
// `permissions.deny` of the user's settings.json, OpenCode in `permission`, and Codex, Antigravity, Gemini CLI and VS Code
// get the list of the ones that stay, inside the server. The way back is in
// ~/.specialist-agent/tool-filters.json: the cut that undoes the change byte for byte and, for a file someone changed in
// the meantime, what was added. The person's own rules never go into it and never change. The file is shared with the
// manager, like the rest of the folder.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { listed, toolsFor } from '../../controller/profiles.ts'
import { type McpTool, estimateTokens, fullMcpCost, mcpNamesCost, toolCost } from '../../controller/tokens.ts'
import {
  NEW_SETTINGS,
  TOOL_LISTS,
  addDeny,
  addPermissions,
  applyEdit,
  codexToolLists,
  denyRule,
  denyRules,
  isAmbiguousConnector,
  isListAi,
  openCodeDenies,
  openCodeTool,
  removeDeny,
  removePermissions,
  restoreEnabledTools,
  restoreToolList,
  setEnabledTools,
  setToolList,
  settingsShape,
  toolLists,
  undoEdit,
  type EnabledToolsEdit,
} from '../../controller/tool-filter-text.ts'
import { AI_NAME, type Ai, type ContextItem, type Profile, type StoredItem } from '../../controller/types.ts'
import { t } from '../../texts.ts'
import { type Adapter, type Environment, type McpConfig, type Measurements, measurementKey } from './adapter.ts'
import { claudePaths } from './claude.ts'
import { codexPaths } from './codex.ts'
import { FileError, readConfigJson, readConfigJsonc, readJson, readText, readTextStrict, removeFile, writeJson } from './files.ts'
import { type Library, storedRef } from './library.ts'
import { type ToolFilter, type ToolFilterEntry, toolFilterFromDisk, toolFilterToDisk, toolFiltersFromDisk, toolFiltersToDisk } from './store-format.ts'
import { createTableAdapter } from './table-adapter.ts'
import { transaction } from './transaction.ts'

/** The note of what the profile's filters added, inside the controller's home folder. Shared with the manager. */
export const TOOL_FILTERS_FILE = 'tool-filters.json'

/** Why a connector the profile names in `tools` stays whole. */
export type WholeReason = 'pinned' | 'not-manageable' | 'not-measured' | 'off' | 'no-known-tools' | 'no-filter-in-ai' | 'multiline-value' | 'ambiguous-name' | 'no-filter-in-file' | 'own-permissions'

export interface FilteredConnector {
  id: string
  connector: string
  enabled: string[]
  /** The tools that leave, with what each one costs in every conversation. */
  disabled: { name: string; tokens: number }[]
  total: number
}

export interface WholeConnector {
  connector: string
  reason: WholeReason
  tokens: number
  estimated?: boolean
}

/** What a profile change does to the tools of the connectors. */
export interface ToolFilterChange {
  filtered: FilteredConnector[]
  /** Names in the profile's list that the measurement does not have. */
  unknown: { connector: string; tools: string[] }[]
  whole: WholeConnector[]
  /** Connectors that get back the tools a profile had turned off. */
  released: string[]
  /** The configuration file that changes, or null. */
  file: string | null
}

/** A connector the profile filters: what stays on, what leaves. */
export interface WantedFilter {
  item: ContextItem
  enabled: string[]
  disabled: string[]
  total: number
}

/** The filter of an AI as it was at one moment: the note, the file with it and the file without it. */
export interface FilterState {
  filter: ToolFilter
  text: string | null
  left: string | null
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null)
const sha = (text: string | null) => createHash('sha256').update(text === null ? '\u0000missing' : text).digest('hex')

interface Measured {
  tools: McpTool[]
  /** With tool search in Claude Code, only the names load. */
  namesOnly: boolean
  /** The whole connector, with every tool on. */
  whole: number
}

const toolTokens = (connector: string, m: Measured, tool: McpTool) => (m.namesOnly ? mcpNamesCost(connector, [tool]) : toolCost(tool))
const costWithout = (connector: string, m: Measured, off: ReadonlySet<string>) => m.whole - m.tools.filter((x) => off.has(x.name)).reduce((n, x) => n + toolTokens(connector, m, x), 0)

/** The text without what the profile added. */
function withoutFilter(ai: Ai, text: string, f: ToolFilter): string {
  if (sha(text) === f.after) {
    let out: string | null = text
    for (const e of [...f.edits].reverse()) out = out === null ? null : undoEdit(out, e)
    if (out !== null) return out
  }
  // The note was written and the file was not (the program stopped in between): there is nothing to undo.
  if (sha(text) === f.before) return text
  // Someone changed the file after the profile: only what the profile added leaves, and only while it is still there.
  let out = text
  for (const c of f.connectors) if (c.line !== undefined) out = isListAi(ai) ? restoreToolList(out, c.connector, TOOL_LISTS[ai].allow, c.line, c.previous ?? null) : restoreEnabledTools(out, c.connector, c.line, c.previous ?? null)
  const rules = f.connectors.flatMap((c) => c.rules ?? [])
  if (!rules.length) return out
  return ai === 'opencode' ? removePermissions(out, rules, f.created.permissions) : removeDeny(out, rules, f.created)
}

/** The edit that leaves only those tools on in the server's own entry. */
const listEdit = (ai: Ai, text: string, connector: string, enabled: readonly string[]): EnabledToolsEdit =>
  isListAi(ai) ? setToolList(text || '{}', connector, TOOL_LISTS[ai].allow, enabled) : setEnabledTools(text, connector, enabled)

export interface ToolFiltersContext {
  /** The controller's home folder (~/.specialist-agent). */
  root: string
  environment: Environment
  /** Writes and deletes the AIs' files, keeping one .sa-bak copy per operation. */
  lib: Pick<Library, 'writeConfigText' | 'removeConfig'>
  now?: () => Date
}

export function createToolFilters({ root, environment: env, lib, now = () => new Date() }: ToolFiltersContext) {
  const stateFile = join(root, TOOL_FILTERS_FILE)
  /** The file an AI's filter goes to; null: that AI has no filter here. */
  const fileOf = (ai: Ai): string | null => {
    if (ai === 'claude') return claudePaths(env).settings
    if (ai === 'codex') return codexPaths(env).config
    // The file where a new server of that AI goes. OpenCode reads its .jsonc file last, and that is the one it gives.
    const lever = isListAi(ai) || ai === 'opencode' ? createTableAdapter(ai, env).serverLever!('') : null
    return lever?.mode === 'json' ? lever.file : null
  }

  /** The AI's file as an object; for reading, one with an error counts as empty. */
  const parsed = (ai: Ai, text: string | null): Record<string, unknown> => {
    try {
      return readConfigJsonc(fileOf(ai)!, text)
    } catch {
      return {}
    }
  }

  /** The note on disk. One this version cannot read stops the change: it is the only way back. */
  function notes(): Record<string, unknown> {
    const filters = toolFiltersFromDisk(readConfigJson(stateFile))
    if (!filters) throw new FileError(t().err.toolFiltersOtherVersion(stateFile))
    return filters
  }

  function note(ai: Ai, f: ToolFilter | null): void {
    const { [ai]: _, ...others } = notes()
    const all = f ? { ...others, [ai]: toolFilterToDisk(f) } : others
    if (Object.keys(all).length) writeJson(stateFile, toolFiltersToDisk(all))
    else removeFile(stateFile)
  }

  /** What the last profile filtered in this AI, or null. */
  function current(ai: Ai): ToolFilter | null {
    if (!fileOf(ai)) return null
    const raw = notes()[ai]
    if (raw === undefined) return null
    const f = toolFilterFromDisk(raw)
    if (!f) throw new FileError(t().err.toolFiltersOtherVersion(stateFile))
    return f
  }

  /** The AI's file without what a profile added; for reading, a file with an error counts as it is. */
  function textWithout(ai: Ai): string | null {
    const file = fileOf(ai)
    const text = file ? readText(file) : null
    const f = current(ai)
    if (!f || text === null) return text
    try {
      return withoutFilter(ai, text, f)
    } catch {
      return text
    }
  }

  function measured(name: string, config: McpConfig, adapter: Adapter, m: Measurements[string] | undefined): Measured | null {
    if (!m) return null
    const namesOnly = !!adapter.namesOnly?.(config)
    return { tools: m.tools, namesOnly, whole: (namesOnly ? mcpNamesCost(name, m.tools) : fullMcpCost(m.tools)) + estimateTokens(m.instructions) }
  }

  /** The registration of a connector of the inventory, as the adapter reads it (never a plugin's). */
  function registrations(adapter: Adapter) {
    const all = adapter.allServers?.() ?? adapter.servers()
    return (i: ContextItem) => all.find((s) => !s.plugin && s.name === i.name && s.scope === i.scope && (!s.file || s.file === i.path))
  }

  /** The tools of a connector that are off by the AI's own files, also the ones written by hand. `user`: the text of the user's file. */
  function offByFiles(ai: Ai, item: Pick<ContextItem, 'name' | 'scope'>, tools: readonly McpTool[], config: McpConfig, user: string | null): Set<string> {
    const those = (off: (name: string) => boolean | undefined) => new Set(tools.map((x) => x.name).filter(off))
    if (ai === 'claude') {
      const project = env.project ? ['settings.json', 'settings.local.json'].map((n) => readText(join(env.project!, '.claude', n))) : []
      const rules = new Set([user, ...project].flatMap(denyRules))
      return those((x) => rules.has(denyRule(item.name, x)))
    }
    if (ai === 'codex') {
      const lists = (item.scope === 'user' ? codexToolLists(user, item.name) : null) ?? toolLists(config)
      return those((x) => (lists.enabled && !lists.enabled.includes(x)) || lists.disabled?.includes(x))
    }
    if (isListAi(ai)) {
      const { allow, deny } = TOOL_LISTS[ai]
      const servers = parsed(ai, user).mcpServers
      const own = item.scope === 'user' && isObj(servers) ? servers[item.name] : undefined
      const c = (isObj(own) ? own : config) as Record<string, unknown>
      const enabled = names(c[allow])
      const disabled = deny ? names(c[deny]) : null
      // Copilot: `*` is every tool. Gemini CLI: `name(...)` allows the tool with those arguments.
      const has = (l: readonly string[], x: string) => l.includes(x) || (ai === 'vscode' && l.includes('*')) || (ai === 'gemini-cli' && l.some((e) => e.startsWith(`${x}(`)))
      return those((x) => (enabled && !has(enabled, x)) || disabled?.includes(x))
    }
    if (ai === 'opencode') {
      const denied = openCodeDenies(parsed(ai, user))
      return those((x) => denied(openCodeTool(item.name, x)))
    }
    return new Set()
  }

  /** The inventory with each measured connector counting only the tools that are on. Reads only. */
  function weigh(ai: Ai, adapter: Adapter, items: ContextItem[], measurements: Measurements): ContextItem[] {
    if (!items.some((i) => i.kind === 'mcp' && i.tools)) return items
    const find = registrations(adapter)
    const file = fileOf(ai)
    const user = file ? readText(file) : null
    return items.map((i) => {
      const server = i.kind === 'mcp' && i.tools ? find(i) : undefined
      const m = server ? measured(i.name, server.config, adapter, measurements[measurementKey(server.config, server.launch)]) : null
      if (!server || !m) return i
      const off = offByFiles(ai, i, m.tools, server.config, user)
      const cost = costWithout(i.name, m, off)
      return {
        ...i,
        tokens: i.enabled ? cost : i.tokens,
        cost,
        enabledTools: m.tools.map((x) => x.name).filter((x) => !off.has(x)),
        costPerTool: Object.fromEntries(m.tools.map((x) => [x.name, toolTokens(i.name, m, x)])),
        namesOnly: m.namesOnly,
      }
    })
  }

  /**
   * What each connector costs once the present filter is gone, and with the tools a profile keeps: applying a profile
   * takes the last filter out first. The connectors of `items` are read here, once: the costs stay those of this moment
   * also after a change moved them. Reads only.
   */
  function reader(ai: Ai, adapter: Adapter, measurements: Measurements, stored: readonly StoredItem[], items: readonly ContextItem[]) {
    const find = registrations(adapter)
    const user = textWithout(ai)
    const storedOf = (i: ContextItem) => (i.storedRef ? stored.find((x) => storedRef(x) === i.storedRef && x.lever.mode === 'json') : undefined)
    const readNow = (i: ContextItem) => {
      const server = find(i)
      const copy = server ? null : (storedOf(i)?.storedPath ?? null)
      // The copy is as the AI writes it.
      const raw = copy ? readJson<McpConfig | null>(copy, null) : null
      const config = server?.config ?? (raw && (adapter.serverConfig?.(raw) ?? raw))
      const m = config ? measured(i.name, config, adapter, measurements[measurementKey(config, server?.launch)]) : null
      return m && config ? { m, off: offByFiles(ai, i, m.tools, config, user) } : null
    }
    const known = new Map(items.filter((i) => i.kind === 'mcp').map((i) => [i.id, readNow(i)]))
    const read = (i: ContextItem) => known.get(i.id) ?? null
    /** The tokens of the connector with the profile's `keep`, or with only what the person's files say. */
    const after = (i: ContextItem, keep?: readonly string[]): number => {
      const r = read(i)
      if (!r) return i.cost ?? i.tokens
      if (!keep) return costWithout(i.name, r.m, r.off)
      // The profile's list takes the place of the person's list of allowed tools; their list of refused ones goes on.
      const own = ai === 'codex' ? new Set(codexToolLists(user, i.name)?.disabled ?? []) : isListAi(ai) ? refused(i) : r.off
      return costWithout(i.name, r.m, new Set([...own, ...r.m.tools.map((x) => x.name).filter((x) => !keep.includes(x))]))
    }
    /** The person's own list of refused tools (Antigravity, Gemini CLI). */
    const refused = (i: ContextItem): Set<string> => {
      const servers = parsed(ai, user).mcpServers
      const c = isObj(servers) ? servers[i.name] : null
      const deny = isListAi(ai) ? TOOL_LISTS[ai].deny : null
      return new Set((deny && isObj(c) && names(c[deny])) || [])
    }
    /** The file a connector is in, or goes back to from the library. */
    const place = (i: ContextItem): string | undefined => {
      const lever = i.inLibrary ? storedOf(i)?.lever : undefined
      return lever?.mode === 'json' ? lever.file : i.path
    }
    return { user, read, after, place }
  }

  /** What the profile's `tools` does to the connectors, given which ones end up on (`profile` null: going back). Reads only. */
  function plan({ ai, profile, items, isOn, isPinned, from }: { ai: Ai; profile: Profile | null; items: readonly ContextItem[]; isOn: (i: ContextItem) => boolean; isPinned: (i: ContextItem) => boolean; from: ReturnType<typeof reader> }): { change: ToolFilterChange; wanted: WantedFilter[] } {
    const change: ToolFilterChange = { filtered: [], unknown: [], whole: [], released: [], file: null }
    const wanted: WantedFilter[] = []
    const connectors = items.filter((i) => i.kind === 'mcp')
    for (const i of connectors) {
      // `exclude` wins over `tools`: a connector in both is not asked for.
      const list = profile && !listed(profile.exclude, i) ? toolsFor(profile.tools, i) : null
      if (!list) continue
      const r = from.read(i)
      const known = r?.m.tools.map((x) => x.name) ?? []
      const enabled = known.filter((x) => list.includes(x))
      const off = r?.m.tools.filter((x) => !list.includes(x.name)) ?? []
      const ambiguous = () => {
        const rules = new Set(off.map((x) => denyRule(i.name, x.name)))
        return isAmbiguousConnector(i.name) || connectors.some((x) => x.name !== i.name && denyRule(x.name, '') === denyRule(i.name, '')) || enabled.some((x) => rules.has(denyRule(i.name, x)))
      }
      /** OpenCode: the names of two servers or tools may give the same entry, and an entry of the person is not replaced. */
      const inPermission = (): WholeReason | null => {
        const near = (a: string, b: string) => openCodeTool(a, '').startsWith(openCodeTool(b, ''))
        if (connectors.some((x) => x.name !== i.name && (near(x.name, i.name) || near(i.name, x.name)))) return 'ambiguous-name'
        if (off.some((x) => enabled.some((y) => openCodeTool(i.name, x.name) === openCodeTool(i.name, y)))) return 'ambiguous-name'
        const { permission } = parsed(ai, from.user)
        return isObj(permission) && off.some((x) => !r?.off.has(x.name) && Object.hasOwn(permission, openCodeTool(i.name, x.name))) ? 'own-permissions' : null
      }
      const cannotWrite = (): WholeReason | null => {
        if (ai === 'claude') return ambiguous() ? 'ambiguous-name' : null
        if (ai === 'opencode') return inPermission()
        if (isListAi(ai) && from.place(i) !== fileOf(ai)) return 'no-filter-in-file'
        // Its entry comes back from the library before the filter is written.
        if (isListAi(ai) && i.inLibrary) return null
        const e = listEdit(ai, from.user ?? '', i.name, enabled)
        return 'reason' in e ? (e.reason === 'no-table' ? 'not-manageable' : e.reason) : null
      }
      const whyWhole = (): WholeReason | null => {
        if (!i.manageable) return 'not-manageable'
        if (!isOn(i)) return 'off'
        if (isPinned(i)) return 'pinned'
        if (!fileOf(ai)) return 'no-filter-in-ai'
        if (!r) return 'not-measured'
        return enabled.length ? cannotWrite() : 'no-known-tools'
      }
      const reason = whyWhole()
      const unknown = r ? [...new Set(list)].filter((x) => !known.includes(x)) : []
      if (unknown.length) change.unknown.push({ connector: i.name, tools: unknown })
      if (reason || !r) {
        change.whole.push({ connector: i.name, reason: reason ?? 'not-measured', tokens: from.after(i), ...(r ? {} : { estimated: true }) })
        continue
      }
      wanted.push({ item: i, enabled, disabled: off.map((x) => x.name), total: known.length })
      change.filtered.push({ id: i.id, connector: i.name, enabled, disabled: off.map((x) => ({ name: x.name, tokens: toolTokens(i.name, r.m, x) })), total: known.length })
    }
    const before = current(ai)?.connectors.map((c) => c.connector) ?? []
    change.released = before.filter((n) => !wanted.some((w) => w.item.name === n))
    if (wanted.length || before.length) change.file = fileOf(ai)
    return { change, wanted }
  }

  /** The filter of the AI now, for `reapply`; null when there is none. A file that cannot be read stops here. Reads only. */
  function state(ai: Ai): FilterState | null {
    const filter = current(ai)
    if (!filter) return null
    const text = readTextStrict(filter.file)
    if (text !== null && ai !== 'codex') readConfigJsonc(filter.file, text)
    const left = text === null ? null : withoutFilter(ai, text, filter)
    return { filter, text, left: filter.created.file && left === NEW_SETTINGS ? null : left }
  }

  /** Takes the profile's filter out of the AI's file. A file that cannot be read stops, with the filter and its note as they were. */
  function release(ai: Ai): void {
    const s = state(ai)
    if (!s) return
    const { file } = s.filter
    if (s.left === null && s.text !== null) lib.removeConfig(file, s.text)
    else if (s.left !== null && s.left !== s.text) lib.writeConfigText(file, s.left, s.text)
    note(ai, null)
  }

  /**
   * Servers the person is about to store by hand. Where the list is inside the server (`isListAi`), it would go to the
   * library with it and never come out, so they leave with the tools they had before the profile.
   */
  function releaseStored(ai: Ai, items: readonly ContextItem[]): void {
    const f = isListAi(ai) ? current(ai) : null
    if (!f || !isListAi(ai)) return
    const goes = (c: ToolFilterEntry) => items.some((i) => i.kind === 'mcp' && i.name === c.connector && i.path === f.file)
    const text = f.connectors.some(goes) ? readTextStrict(f.file) : null
    if (text === null) return
    readConfigJsonc(f.file, text)
    const out = f.connectors.filter((c) => goes(c) && c.line !== undefined).reduce((s, c) => restoreToolList(s, c.connector, TOOL_LISTS[ai].allow, c.line!, c.previous ?? null), text)
    if (out !== text) lib.writeConfigText(f.file, out, text)
    // The cuts no longer fit the file: the others leave by their own list.
    const connectors = f.connectors.filter((c) => !goes(c))
    note(ai, connectors.length ? { ...f, edits: [], before: '', after: '', connectors } : null)
  }

  /** The note first, then the file: a program that stops in between leaves a note of what is not there, never the opposite. */
  function writeBoth(ai: Ai, f: ToolFilter, text: string | null, out: string | null): void {
    note(ai, f)
    if (out !== null && out !== text) lib.writeConfigText(f.file, out, text)
  }

  /** Puts the entries in the AI's file as it is now. `skip`: a server that is not there any more is left out instead of failing. */
  function put(ai: Ai, file: string, entries: readonly ToolFilterEntry[], { skip = false } = {}): void {
    const text = readTextStrict(file)
    const edits: ToolFilter['edits'] = []
    const connectors: ToolFilterEntry[] = []
    const created = { file: false, permissions: false, deny: false }
    let out = text
    if (ai === 'claude') {
      const data = readConfigJsonc(file, text)
      if (text !== null && settingsShape(text) !== 'ok') throw new FileError(t().err.permissionsShape(file, AI_NAME[ai]))
      const has = new Set(denyRules(text))
      for (const c of entries) {
        const rules = [...new Set(c.rules ?? [])].filter((r) => !has.has(r))
        for (const r of rules) has.add(r)
        connectors.push({ ...c, rules })
      }
      const rules = connectors.flatMap((c) => c.rules ?? [])
      if (rules.length) {
        const { base, edit } = addDeny(text, rules)
        edits.push(edit)
        out = applyEdit(base, edit)
        created.file = text === null
        created.permissions = data.permissions === undefined
        created.deny = (data.permissions as { deny?: unknown } | undefined)?.deny === undefined
      }
    } else if (ai === 'opencode') {
      const config = readConfigJsonc(file, text)
      const denied = openCodeDenies(config)
      for (const c of entries) connectors.push({ ...c, rules: [...new Set(c.rules ?? [])].filter((x) => !denied(x)) })
      const rules = connectors.flatMap((c) => c.rules ?? [])
      if (rules.length) {
        const base = text ?? NEW_SETTINGS
        const edit = addPermissions(base, rules)
        edits.push(edit)
        out = applyEdit(base, edit)
        created.file = text === null
        created.permissions = config.permission === undefined
      }
    } else {
      if (ai !== 'codex') readConfigJsonc(file, text)
      out = text ?? ''
      for (const c of entries) {
        const e = listEdit(ai, out, c.connector, c.enabled)
        if ('reason' in e) {
          if (skip) continue
          throw new FileError(t().err.noPlaceForTools(c.connector, file))
        }
        edits.push(e.edit)
        connectors.push({ ...c, line: e.line, previous: e.previous })
        out = applyEdit(out, e.edit)
      }
    }
    if (connectors.length) writeBoth(ai, { file, at: now().toISOString(), edits, before: sha(text), after: sha(out), created, connectors }, text, out)
  }

  /** Writes the planned filter in the AI's file (after `release`). */
  function write(ai: Ai, wanted: readonly WantedFilter[]): void {
    const file = fileOf(ai)
    if (!file || !wanted.length) return
    const rule = ai === 'claude' ? denyRule : ai === 'opencode' ? openCodeTool : null
    put(ai, file, wanted.map((w) => ({ id: w.item.id, connector: w.item.name, enabled: w.enabled, total: w.total, ...(rule ? { rules: w.disabled.map((x) => rule(w.item.name, x)) } : {}) })))
  }

  /** Puts back a filter `release` took out (a change that failed and is being undone): the same bytes, if the file is still as `release` left it. */
  function reapply(ai: Ai, s: FilterState | null): void {
    if (!s || current(ai)) return
    const { file } = s.filter
    if (readTextStrict(file) === s.left) writeBoth(ai, s.filter, s.left, s.text)
    else put(ai, file, s.filter.connectors, { skip: true })
  }

  /** The AI's file and the note change together or not at all (transaction.ts). */
  const whole = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A): void => transaction(() => fn(...a))
  return { stateFile, fileOf, current, state, weigh, reader, plan, release: whole(release), releaseStored: whole(releaseStored), write: whole(write), reapply: whole(reapply) }
}

export type ToolFilters = ReturnType<typeof createToolFilters>
