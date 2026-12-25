// Which tools of a connector stay on. The profile's `tools` says it; Claude Code gets the other tools in
// `permissions.deny` of the user's settings.json and Codex gets `enabled_tools` in config.toml. The way back is in
// ~/.specialist-agent/tool-filters.json: the cut that undoes the change byte for byte and, for a file someone changed in
// the meantime, what was added. The person's own rules never go into it and never change. The file is shared with the
// manager, like the rest of the folder.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { listed, toolsFor } from '../../controller/profiles.ts'
import { type McpTool, estimateTokens, fullMcpCost, mcpNamesCost, toolCost } from '../../controller/tokens.ts'
import { NEW_SETTINGS, addDeny, applyEdit, codexToolLists, denyRule, denyRules, isAmbiguousConnector, removeDeny, restoreEnabledTools, setEnabledTools, settingsShape, toolLists, undoEdit } from '../../controller/tool-filter-text.ts'
import { AI_NAME, type Ai, type ContextItem, type Profile, type StoredItem } from '../../controller/types.ts'
import { t } from '../../texts.ts'
import { type Adapter, type Environment, type McpConfig, type Measurements, measurementKey } from './adapter.ts'
import { claudePaths } from './claude.ts'
import { codexPaths } from './codex.ts'
import { FileError, readConfigJson, readConfigJsonc, readJson, readText, readTextStrict, writeJson } from './files.ts'
import type { Library } from './library.ts'
import { remove } from './remove.ts'
import { type ToolFilter, type ToolFilterEntry, toolFilterFromDisk, toolFilterToDisk, toolFiltersFromDisk, toolFiltersToDisk } from './store-format.ts'

/** The note of what the profile's filters added, inside the controller's home folder. Shared with the manager. */
export const TOOL_FILTERS_FILE = 'tool-filters.json'

/** Why a connector the profile names in `tools` stays whole. */
export type WholeReason = 'pinned' | 'not-manageable' | 'not-measured' | 'off' | 'no-known-tools' | 'no-filter-in-ai' | 'multiline-value' | 'ambiguous-name'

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
function withoutFilter(text: string, f: ToolFilter): string {
  if (sha(text) === f.after) {
    let out: string | null = text
    for (const e of [...f.edits].reverse()) out = out === null ? null : undoEdit(out, e)
    if (out !== null) return out
  }
  // The note was written and the file was not (the program stopped in between): there is nothing to undo.
  if (sha(text) === f.before) return text
  // Someone changed the file after the profile: only what the profile added leaves, and only while it is still there.
  let out = text
  for (const c of f.connectors) if (c.line !== undefined) out = restoreEnabledTools(out, c.connector, c.line, c.previous ?? null)
  const rules = f.connectors.flatMap((c) => c.rules ?? [])
  return rules.length ? removeDeny(out, rules, f.created) : out
}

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
  const fileOf = (ai: Ai): string | null => (ai === 'claude' ? claudePaths(env).settings : ai === 'codex' ? codexPaths(env).config : null)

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
    else remove(stateFile)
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
      return withoutFilter(text, f)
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
    const names = (off: (name: string) => boolean | undefined) => new Set(tools.map((x) => x.name).filter(off))
    if (ai === 'claude') {
      const project = env.project ? ['settings.json', 'settings.local.json'].map((n) => readText(join(env.project!, '.claude', n))) : []
      const rules = new Set([user, ...project].flatMap(denyRules))
      return names((x) => rules.has(denyRule(item.name, x)))
    }
    if (ai === 'codex') {
      const lists = (item.scope === 'user' ? codexToolLists(user, item.name) : null) ?? toolLists(config)
      return names((x) => (lists.enabled && !lists.enabled.includes(x)) || lists.disabled?.includes(x))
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
    const readNow = (i: ContextItem) => {
      const server = find(i)
      const id = i.id.replace(/#\d+$/, '')
      const copy = server ? null : (stored.find((x) => (x.id === i.id || x.id === id) && x.lever.mode === 'json')?.storedPath ?? null)
      const config = server?.config ?? (copy ? readJson<McpConfig | null>(copy, null) : null)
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
      // Codex: the profile's list takes the place of the person's `enabled_tools`; `disabled_tools` goes on.
      const own = ai === 'codex' ? new Set(codexToolLists(user, i.name)?.disabled ?? []) : r.off
      return costWithout(i.name, r.m, new Set([...own, ...r.m.tools.map((x) => x.name).filter((x) => !keep.includes(x))]))
    }
    return { user, read, after }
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
      const cannotWrite = (): WholeReason | null => {
        if (ai === 'claude') return ambiguous() ? 'ambiguous-name' : null
        const e = setEnabledTools(from.user ?? '', i.name, enabled)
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
    if (text !== null && ai === 'claude') readConfigJsonc(filter.file, text)
    const left = text === null ? null : withoutFilter(text, filter)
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

  /** The note first, then the file: the note leaves if the file cannot be written. */
  function writeBoth(ai: Ai, f: ToolFilter, text: string | null, out: string | null): void {
    note(ai, f)
    try {
      if (out !== null && out !== text) lib.writeConfigText(f.file, out, text)
    } catch (e) {
      note(ai, null)
      throw e
    }
  }

  /** Puts the entries in the AI's file as it is now. `skip`: a Codex table that is not there any more is left out instead of failing. */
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
    } else {
      out = text ?? ''
      for (const c of entries) {
        const e = setEnabledTools(out, c.connector, c.enabled)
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
    put(ai, file, wanted.map((w) => ({ id: w.item.id, connector: w.item.name, enabled: w.enabled, total: w.total, ...(ai === 'claude' ? { rules: w.disabled.map((x) => denyRule(w.item.name, x)) } : {}) })))
  }

  /** Puts back a filter `release` took out (a change that failed and is being undone): the same bytes, if the file is still as `release` left it. */
  function reapply(ai: Ai, s: FilterState | null): void {
    if (!s || current(ai)) return
    const { file } = s.filter
    if (readTextStrict(file) === s.left) writeBoth(ai, s.filter, s.left, s.text)
    else put(ai, file, s.filter.connectors, { skip: true })
  }

  return { stateFile, fileOf, current, state, weigh, reader, plan, release, write, reapply }
}

export type ToolFilters = ReturnType<typeof createToolFilters>
