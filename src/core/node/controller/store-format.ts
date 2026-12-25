// The format of the files in ~/.specialist-agent: a contract shared with the manager's controller, which reads and
// writes the same files. The JSON keys on disk are the English names of the types. Every read and write of those files
// goes through here. A file of an older format (no `version`, or other keys) reads as empty and never stops the reader.
//
// library/manifest.json  { version, stored, created, profiles, keyOrders }
// profiles.json          { version, pinned, budget, profiles: { <id>: { name, description, keywords, categories, catalogItems, include, exclude, tools } } }
// controller.json        { enabled, since, lastSwitch, lastFailure }
// mcp-measurements.json  { <fingerprint>: { tools, at, instructions? } }
// tool-filters.json      { version, filters: { <ai>: { file, at, edits: [{ start, removed, inserted }], before, after, created: { file, permissions, deny }, connectors: [{ id, connector, enabled, total, rules?, line?, previous? }] } } }
// saved-settings.json    { version, stashed: [{ id, kind, source, file, project?, path, value, group?, wholeGroup?, change: { start, end, removed }, afterHash, at }] }
import { AIS, KIND_SEGMENT, type Ai, type CreatedEntry, type ItemKind, type Lever, type Manifest, type Profile, type ProfileState, type ProfilesConfig, type StoredItem } from '../../controller/types.ts'
import { cleanTools } from '../../controller/profiles.ts'
import type { TextEdit } from '../../controller/tool-filter-text.ts'
import type { McpTool } from '../../controller/tokens.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])
const optional = <K extends string, V>(key: K, v: V | undefined): Partial<Record<K, V>> => (v === undefined ? {} : ({ [key]: v } as Record<K, V>))

const KIND_FROM_DISK = new Map<string, ItemKind>(Object.entries(KIND_SEGMENT).map(([kind, seg]) => [seg, kind as ItemKind]))
export const kindFromDisk = (v: unknown): ItemKind => KIND_FROM_DISK.get(String(v)) ?? (String(v) as ItemKind)
export const kindToDisk = (k: ItemKind): string => KIND_SEGMENT[k] ?? k

// --- levers: { mode: 'file', path } | { mode: 'json', file, key } | { mode: 'toml', file, table } | { mode: 'flag', file, key }

export function leverFromDisk(v: unknown): Lever {
  const o = isObj(v) ? v : {}
  switch (o.mode) {
    case 'file':
      return { mode: 'file', path: String(o.path ?? '') }
    case 'toml':
      return { mode: 'toml', file: String(o.file ?? ''), table: strings(o.table) }
    case 'flag':
      return { mode: 'flag', file: String(o.file ?? ''), key: strings(o.key) }
    default:
      return { mode: 'json', file: String(o.file ?? ''), key: strings(o.key) }
  }
}

export function leverToDisk(l: Lever): Obj {
  switch (l.mode) {
    case 'file':
      return { mode: 'file', path: l.path }
    case 'toml':
      return { mode: 'toml', file: l.file, table: l.table }
    case 'flag':
      return { mode: 'flag', file: l.file, key: l.key }
    case 'json':
      return { mode: 'json', file: l.file, key: l.key }
  }
}

/** A lever read from disk is usable: it has a mode and a target. */
const validLever = (v: unknown): boolean => isObj(v) && (v.mode === 'file' ? typeof v.path === 'string' : typeof v.file === 'string' && ['json', 'toml', 'flag'].includes(String(v.mode)))

// --- manifest

const newlyFromDisk = (v: unknown) => (isObj(v) ? { newlyCreated: { file: !!v.file, parent: !!v.parent } } : {})
const newlyToDisk = (n: { file: boolean; parent: boolean } | undefined) => (n ? { newlyCreated: { file: n.file, parent: n.parent } } : {})

function storedFromDisk(g: Obj): StoredItem {
  return {
    id: String(g.id ?? ''),
    ai: String(g.ai ?? '') as Ai,
    kind: kindFromDisk(g.kind),
    name: String(g.name ?? ''),
    description: String(g.description ?? ''),
    tags: strings(g.tags),
    tokens: Number(g.tokens) || 0,
    ...optional('fullTokens', typeof g.fullTokens === 'number' ? g.fullTokens : undefined),
    lever: leverFromDisk(g.lever),
    storedPath: typeof g.storedPath === 'string' ? g.storedPath : null,
    ...('previous' in g ? { previous: g.previous } : {}),
    ...newlyFromDisk(g.newlyCreated),
    ...optional('instructionsFile', typeof g.instructionsFile === 'string' ? g.instructionsFile : undefined),
    ...optional('catalogId', typeof g.catalogId === 'string' ? g.catalogId : undefined),
    at: String(g.at ?? ''),
  }
}

function storedToDisk(s: StoredItem): Obj {
  return {
    id: s.id,
    ai: s.ai,
    kind: kindToDisk(s.kind),
    name: s.name,
    description: s.description,
    tags: s.tags,
    tokens: s.tokens,
    ...optional('fullTokens', s.fullTokens),
    lever: leverToDisk(s.lever),
    storedPath: s.storedPath,
    ...(s.previous !== undefined ? { previous: s.previous } : {}),
    ...newlyToDisk(s.newlyCreated),
    ...optional('instructionsFile', s.instructionsFile),
    ...optional('catalogId', s.catalogId),
    at: s.at,
  }
}

function createdFromDisk(c: Obj): CreatedEntry {
  return {
    ai: String(c.ai ?? '') as Ai,
    lever: leverFromDisk(c.lever),
    value: c.value,
    ...newlyFromDisk(c.newlyCreated),
    // Only white space: it is written back as it is.
    ...optional('fileEnd', typeof c.fileEnd === 'string' && !c.fileEnd.trim() ? c.fileEnd : undefined),
  }
}

function createdToDisk(c: CreatedEntry): Obj {
  return {
    ai: c.ai,
    lever: leverToDisk(c.lever),
    value: c.value,
    ...newlyToDisk(c.newlyCreated),
    ...optional('fileEnd', c.fileEnd),
  }
}

function profileStateFromDisk(e: unknown): ProfileState | null {
  if (!isObj(e) || typeof e.active !== 'string') return null
  const stored = Array.isArray(e.stored) ? e.stored.filter((x): x is Obj => isObj(x) && typeof x.ref === 'string' && validLever(x.lever)).map((x) => ({ ref: String(x.ref), lever: leverFromDisk(x.lever) })) : undefined
  return { active: e.active, before: strings(e.before), ...optional('stored', stored), at: String(e.at ?? '') }
}

const profileStateToDisk = (e: ProfileState): Obj => ({ active: e.active, before: e.before, ...optional('stored', e.stored?.map((x) => ({ ref: x.ref, lever: leverToDisk(x.lever) }))), at: e.at })

/** The manifest version this code reads and writes. */
export const MANIFEST_VERSION = 1

/** An entry of `stored` or `created` this code can decode: an object with a lever it knows. */
const decodable = (e: unknown): e is Obj => isObj(e) && validLever(e.lever)

/**
 * The disk manifest (already parsed, version checked by the caller) as the English type. Entries it cannot decode
 * (a lever it does not know) are not used, but are kept in `opaque` so a rewrite puts them back unchanged: another
 * version of the manager may have written them, and dropping the record would orphan the library copy.
 */
export function manifestFromDisk(raw: Obj): Manifest {
  const profiles: Manifest['profiles'] = {}
  if (isObj(raw.profiles)) for (const [ai, e] of Object.entries(raw.profiles)) {
    const state = profileStateFromDisk(e)
    if (state) profiles[ai as Ai] = state
  }
  const orders = isObj(raw.keyOrders) ? Object.fromEntries(Object.entries(raw.keyOrders).map(([k, v]) => [k, strings(v)])) : undefined
  const stored: unknown[] = Array.isArray(raw.stored) ? raw.stored : []
  const created: unknown[] = Array.isArray(raw.created) ? raw.created : []
  const opaque = { stored: stored.filter((g) => !decodable(g)), created: created.filter((c) => !decodable(c)) }
  return {
    version: 1,
    stored: stored.filter(decodable).map(storedFromDisk),
    created: created.filter(decodable).map(createdFromDisk),
    profiles,
    ...(orders ? { keyOrders: orders } : {}),
    ...(opaque.stored.length || opaque.created.length ? { opaque } : {}),
  }
}

export function manifestToDisk(m: Manifest): Obj {
  return {
    version: MANIFEST_VERSION,
    stored: [...m.stored.map(storedToDisk), ...(m.opaque?.stored ?? [])],
    created: [...m.created.map(createdToDisk), ...(m.opaque?.created ?? [])],
    profiles: Object.fromEntries(Object.entries(m.profiles).filter(([, e]) => e).map(([ai, e]) => [ai, profileStateToDisk(e!)])),
    ...(m.keyOrders ? { keyOrders: m.keyOrders } : {}),
  }
}

/** A backup's `manifest.json` (the manager's backup): `version`, `stored` and `keyOrders`; never `created` nor the profile states. */
export function backupManifestToDisk(stored: readonly StoredItem[], orders: Record<string, string[]> | undefined): Obj {
  return { version: MANIFEST_VERSION, stored: stored.map(storedToDisk), ...(orders && Object.keys(orders).length ? { keyOrders: orders } : {}) }
}

/** A received backup manifest: null when it is not an object of `version` 1. Entries it cannot decode go to `opaque`. */
export function backupManifestFromDisk(raw: unknown): { stored: StoredItem[]; opaque: unknown[]; orders: Record<string, string[]> } | null {
  if (!isObj(raw) || raw.version !== MANIFEST_VERSION) return null
  const list: unknown[] = Array.isArray(raw.stored) ? raw.stored : []
  const orders = isObj(raw.keyOrders) ? Object.fromEntries(Object.entries(raw.keyOrders).map(([k, v]) => [k, strings(v)])) : {}
  return { stored: list.filter(decodable).map(storedFromDisk), opaque: list.filter((g) => !decodable(g)), orders }
}

// --- profiles.json

function profileFromDisk(p: Obj): Partial<Profile> {
  return {
    ...optional('name', typeof p.name === 'string' ? p.name : undefined),
    ...optional('description', typeof p.description === 'string' ? p.description : undefined),
    ...optional('keywords', Array.isArray(p.keywords) ? p.keywords.map(String) : undefined),
    ...optional('categories', Array.isArray(p.categories) ? p.categories.map(String) : undefined),
    ...optional('catalogItems', Array.isArray(p.catalogItems) ? p.catalogItems.map(String) : undefined),
    ...optional('include', Array.isArray(p.include) ? p.include.map(String) : undefined),
    ...optional('exclude', Array.isArray(p.exclude) ? p.exclude.map(String) : undefined),
    ...optional('tools', cleanTools(p.tools)),
  }
}

/** `budget`: only an AI id with a whole number greater than 0. */
function budgetFromDisk(v: unknown): Partial<Record<Ai, number>> {
  if (!isObj(v)) return {}
  return Object.fromEntries(Object.entries(v).filter(([ai, n]) => (AIS as readonly string[]).includes(ai) && typeof n === 'number' && Number.isInteger(n) && n > 0)) as Partial<Record<Ai, number>>
}

/** profiles.json as the English type. Anything outside the format counts as absent. */
export function profilesConfigFromDisk(raw: unknown): ProfilesConfig {
  const c = isObj(raw) ? raw : {}
  const profiles: Record<string, Partial<Profile>> = {}
  if (isObj(c.profiles)) for (const [id, p] of Object.entries(c.profiles)) if (isObj(p)) profiles[id] = profileFromDisk(p)
  return { version: 1, pinned: strings(c.pinned), profiles, budget: budgetFromDisk(c.budget), router: c.router !== false }
}

/** The disk profiles.json with a new pinned list; everything else the file had stays as it was. */
export const withPinned = (raw: unknown, pinned: readonly string[]): Obj => ({ ...(isObj(raw) ? raw : {}), version: 1, pinned: [...pinned] })

/** A profile as written in `profiles.<id>` (the id is the key). `tools` only when it has tools. */
export const profileToDisk = (p: Profile): Obj => ({
  name: p.name,
  description: p.description,
  keywords: [...p.keywords],
  categories: [...p.categories],
  catalogItems: [...p.catalogItems],
  include: [...p.include],
  exclude: [...p.exclude],
  ...optional('tools', cleanTools(p.tools)),
})

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The disk profiles.json with the profile written under its id; every other key and profile, and the entry's own keys
 * it does not write, stay as they were. With `base` (the default profile of that id), only the fields that differ from
 * it are written and the equal ones leave the entry; an entry left empty goes. `tools` undefined keeps the entry's
 * `tools`; an empty `tools` removes it.
 */
export function withProfile(raw: unknown, profile: Profile, base?: Profile | null): Obj {
  const c = isObj(raw) ? raw : {}
  const profiles = isObj(c.profiles) ? c.profiles : {}
  const before = Object.hasOwn(profiles, profile.id) && isObj(profiles[profile.id]) ? (profiles[profile.id] as Obj) : {}
  const entry: Obj = { ...before }
  const full = profileToDisk(profile)
  const defaults = base ? profileToDisk(base) : null
  for (const [k, v] of Object.entries(full)) {
    if (defaults && sameValue(v, defaults[k])) delete entry[k]
    else entry[k] = v
  }
  if (profile.tools !== undefined && !full.tools) delete entry.tools
  if (!Object.keys(entry).length) return { ...c, version: 1, profiles: withoutKey(profiles, profile.id) }
  return { ...c, version: 1, profiles: { ...profiles, [profile.id]: entry } }
}

const withoutKey = (o: Obj, key: string): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))

/** The disk profiles.json without the entry `profiles.<id>`; everything else stays as it was. */
export function withoutProfile(raw: unknown, id: string): Obj {
  const c = isObj(raw) ? raw : {}
  return { ...c, version: 1, profiles: withoutKey(isObj(c.profiles) ? c.profiles : {}, id) }
}

/** The disk profiles.json with `budget.<ai>` set, or removed with null (and `budget` too when it ends up empty). */
export function withBudget(raw: unknown, ai: Ai, tokens: number | null): Obj {
  const c = isObj(raw) ? raw : {}
  const budget: Obj = isObj(c.budget) ? { ...c.budget } : {}
  if (tokens === null) delete budget[ai]
  else budget[ai] = tokens
  if (!Object.keys(budget).length) return { ...withoutKey(c, 'budget'), version: 1 }
  return { ...c, version: 1, budget }
}

// --- controller.json (automatic mode)

export interface AutoState {
  enabled: boolean
  /** When the person turned it on (ISO date). */
  since?: string
  /** The last profile switch made by automatic mode (ISO date). */
  lastSwitch?: string
  /** The last attempt that failed and was undone: it counts for the cooldown too, so it does not repeat on every message. */
  lastFailure?: string
}

const isDate = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** Only `enabled: true` turns it on. Absent, unreadable or out of format: off. */
export function autoStateFromDisk(raw: unknown): AutoState {
  if (!isObj(raw) || raw.enabled !== true) return { enabled: false }
  return {
    enabled: true,
    ...(isDate(raw.since) ? { since: raw.since } : {}),
    ...(isDate(raw.lastSwitch) ? { lastSwitch: raw.lastSwitch } : {}),
    ...(isDate(raw.lastFailure) ? { lastFailure: raw.lastFailure } : {}),
  }
}

/** Turning it off drops the cooldown marks: turning it on again starts from zero. */
export function autoStateToDisk(s: AutoState): Obj {
  if (!s.enabled) return { enabled: false }
  return { enabled: true, since: s.since, ...optional('lastSwitch', s.lastSwitch), ...optional('lastFailure', s.lastFailure) }
}

// --- mcp-measurements.json

/** Measured tools of each server ("context --measure"), by the configuration fingerprint, with its instructions text when it sends one. */
export type Measurements = Record<string, { tools: McpTool[]; at: string; instructions?: string }>

export function measurementsFromDisk(raw: unknown): Measurements {
  const out: Measurements = {}
  if (isObj(raw))
    for (const [k, v] of Object.entries(raw))
      if (isObj(v) && Array.isArray(v.tools)) out[k] = { tools: v.tools as McpTool[], at: String(v.at ?? ''), ...optional('instructions', typeof v.instructions === 'string' && v.instructions ? v.instructions : undefined) }
  return out
}

export const measurementsToDisk = (m: Measurements): Obj => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { tools: v.tools, at: v.at, ...optional('instructions', v.instructions || undefined) }]))

// --- tool-filters.json: the tools a profile turned off in the connectors of each AI, with the way back

/** A connector of a filter. */
export interface ToolFilterEntry {
  id: string
  connector: string
  enabled: string[]
  total: number
  /** Claude Code and OpenCode: the rules the profile added. */
  rules?: string[]
  /** The other AIs: the line or value written and the one it replaced (null: there was none). */
  line?: string
  previous?: string | null
}

export interface ToolFilter {
  file: string
  at: string
  /** In the order they were made; undone from the last to the first. */
  edits: TextEdit[]
  /** Fingerprints (SHA-256) of the file before and after. */
  before: string
  after: string
  /** What did not exist in the file: it leaves too when nothing else is in it. */
  created: { file: boolean; permissions: boolean; deny: boolean }
  connectors: ToolFilterEntry[]
}

export const TOOL_FILTERS_VERSION = 1

/** The filters by AI, each still as it is on disk (`toolFilterFromDisk`); an empty file has none. null: another version. */
export function toolFiltersFromDisk(raw: Obj): Obj | null {
  if (!Object.keys(raw).length) return {}
  return raw.version === TOOL_FILTERS_VERSION && isObj(raw.filters) ? raw.filters : null
}

export const toolFiltersToDisk = (filters: Obj): Obj => ({ version: TOOL_FILTERS_VERSION, filters })

/** One AI's filter, or null when it is out of shape: it is the only way back, so a guess would lose something. */
export function toolFilterFromDisk(f: unknown): ToolFilter | null {
  if (!isObj(f) || typeof f.file !== 'string' || typeof f.before !== 'string' || typeof f.after !== 'string' || !isObj(f.created) || !Array.isArray(f.edits) || !Array.isArray(f.connectors)) return null
  const isEdit = (e: unknown): e is Obj => isObj(e) && Number.isInteger(e.start) && typeof e.removed === 'string' && typeof e.inserted === 'string'
  const isEntry = (c: unknown): c is Obj => isObj(c) && typeof c.connector === 'string' && (c.rules === undefined || Array.isArray(c.rules)) && (c.line === undefined || typeof c.line === 'string')
  if (!f.edits.every(isEdit) || !f.connectors.every(isEntry)) return null
  return {
    file: f.file,
    at: String(f.at ?? ''),
    edits: f.edits.map((e) => ({ start: e.start as number, removed: e.removed as string, inserted: e.inserted as string })),
    before: f.before,
    after: f.after,
    created: { file: f.created.file === true, permissions: f.created.permissions === true, deny: f.created.deny === true },
    connectors: f.connectors.map((c) => ({
      id: String(c.id ?? ''),
      connector: c.connector as string,
      enabled: strings(c.enabled),
      total: Number(c.total) || 0,
      ...optional('rules', c.rules === undefined ? undefined : strings(c.rules)),
      ...(typeof c.line === 'string' ? { line: c.line, previous: typeof c.previous === 'string' ? c.previous : null } : {}),
    })),
  }
}

export const toolFilterToDisk = (f: ToolFilter): Obj => ({
  file: f.file,
  at: f.at,
  edits: f.edits.map((e) => ({ start: e.start, removed: e.removed, inserted: e.inserted })),
  before: f.before,
  after: f.after,
  created: { file: f.created.file, permissions: f.created.permissions, deny: f.created.deny },
  connectors: f.connectors.map((c) => ({ id: c.id, connector: c.connector, enabled: c.enabled, total: c.total, ...optional('rules', c.rules), ...(c.line !== undefined ? { line: c.line, previous: c.previous ?? null } : {}) })),
})

// --- saved-settings.json: hooks and permission rules taken out of a Claude Code settings file

/** A hook handler or a permission rule taken out of its settings file, with what gives the file back. */
export interface StashedSetting {
  id: string
  kind: 'hook' | 'permission'
  source: 'user' | 'project' | 'local'
  file: string
  project?: string
  /** Its place in the file (JSON keys and indexes). */
  path: (string | number)[]
  /** Its JSON text, as it was in the file. */
  value: string
  /** A hook: the other keys of its group (matcher), and whether the whole group went with it. */
  group?: Record<string, unknown>
  wholeGroup?: boolean
  /** The text that left: the common start and end of the file before and after, and the part of before in between. */
  change: { start: number; end: number; removed: string }
  /** SHA-256 (hex) of the file right after the stash: the same text gets back the text before, byte for byte. */
  afterHash: string
  at: string
  /** Keys of the note this version does not know (another version of the manager wrote them): written back unchanged. */
  extra?: Record<string, unknown>
}

export interface SettingsStash {
  version: 1
  stashed: StashedSetting[]
  /** Notes this version cannot read (out of shape, or from another version of the manager): written back unchanged. */
  other?: unknown[]
  /** Top-level keys this version does not know: written back unchanged. */
  extra?: Record<string, unknown>
}

export const SETTINGS_STASH_VERSION = 1

const pathFromDisk = (v: unknown): (string | number)[] => (Array.isArray(v) ? v.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number') : [])
const NOTE_KEYS = new Set(['id', 'kind', 'source', 'file', 'project', 'path', 'value', 'group', 'wholeGroup', 'change', 'afterHash', 'at'])
const unknownKeys = (o: Obj, known: Set<string>): Obj | undefined => {
  const rest = Object.fromEntries(Object.entries(o).filter(([k]) => !known.has(k)))
  return Object.keys(rest).length ? rest : undefined
}

/**
 * null: not this format (another `version`, or not an object). An object without `version` (an older format) is an
 * empty stash whose keys all go to `extra`. A note out of shape goes to `other` and unknown keys to `extra`: the stash
 * is the only copy of a removed entry, so nothing of it is dropped on the next write.
 */
export function settingsStashFromDisk(raw: unknown): SettingsStash | null {
  if (isObj(raw) && !Object.hasOwn(raw, 'version')) {
    const extra = unknownKeys(raw, new Set(['stashed']))
    return { version: SETTINGS_STASH_VERSION, stashed: [], ...optional('extra', extra) }
  }
  if (!isObj(raw) || raw.version !== SETTINGS_STASH_VERSION) return null
  // A `stashed` that is not a list cannot be written back as it was: not this format.
  if (raw.stashed !== undefined && !Array.isArray(raw.stashed)) return null
  const stashed: StashedSetting[] = []
  const other: unknown[] = []
  for (const g of Array.isArray(raw.stashed) ? raw.stashed : []) {
    if (!isObj(g) || typeof g.id !== 'string' || typeof g.file !== 'string' || typeof g.value !== 'string' || (g.kind !== 'hook' && g.kind !== 'permission')) {
      other.push(g)
      continue
    }
    const source = g.source === 'project' || g.source === 'local' ? g.source : g.source === 'user' ? 'user' : null
    const change = isObj(g.change) ? g.change : null
    if (!source || !change || typeof change.start !== 'number' || typeof change.end !== 'number' || typeof change.removed !== 'string') {
      other.push(g)
      continue
    }
    stashed.push({
      ...optional('extra', unknownKeys(g, NOTE_KEYS)),
      id: g.id,
      kind: g.kind,
      source,
      file: g.file,
      ...optional('project', typeof g.project === 'string' ? g.project : undefined),
      path: pathFromDisk(g.path),
      value: g.value,
      ...optional('group', isObj(g.group) ? g.group : undefined),
      ...optional('wholeGroup', g.wholeGroup === true ? true : undefined),
      change: { start: change.start, end: change.end, removed: change.removed },
      afterHash: String(g.afterHash ?? ''),
      at: String(g.at ?? ''),
    })
  }
  const extra = unknownKeys(raw, new Set(['version', 'stashed']))
  return { version: SETTINGS_STASH_VERSION, stashed, ...optional('other', other.length ? other : undefined), ...optional('extra', extra) }
}

export const settingsStashToDisk = (s: SettingsStash): Obj => ({
  ...s.extra,
  version: SETTINGS_STASH_VERSION,
  stashed: [
    ...s.stashed.map((g) => ({
      ...g.extra,
      id: g.id,
      kind: g.kind,
      source: g.source,
      file: g.file,
      ...optional('project', g.project),
      path: g.path,
      value: g.value,
      ...optional('group', g.group),
      ...optional('wholeGroup', g.wholeGroup),
      change: { start: g.change.start, end: g.change.end, removed: g.change.removed },
      afterHash: g.afterHash,
      at: g.at,
    })),
    ...(s.other || []),
  ],
})
