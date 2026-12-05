// The format of the files in ~/.specialist-agent: a contract shared with the manager's controller, which reads and
// writes the same files. The JSON keys and values on disk keep their original (Portuguese) names; the code works with
// the English types. Every read and write of those files goes through here.
//
// manifesto.json  { versao, guardados, criados, perfis, ordens }
// perfis.json     { versao, fixos, orcamento, perfis: { <id>: { nome, descricao, palavras, categorias, itensCatalogo, incluir, excluir, ferramentas } } }
// controlador.json { automatico, desde, ultimaTroca, ultimaFalha }
// mcp-medidas.json { <fingerprint>: { ferramentas, em, instrucoes? } }
// ajustes-guardados.json { versao, guardados: [{ id, tipo, fonte, arquivo, projeto?, caminho, valor, grupo?, grupoInteiro?, inicio, fim, removido, depois, em }] }
import { AIS, KIND_SEGMENT, type Ai, type CreatedEntry, type ItemKind, type Lever, type Manifest, type Profile, type ProfileState, type ProfilesConfig, type StoredItem } from '../../controller/types.ts'
import { cleanTools } from '../../controller/profiles.ts'
import type { McpTool } from '../../controller/tokens.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])
const optional = <K extends string, V>(key: K, v: V | undefined): Partial<Record<K, V>> => (v === undefined ? {} : ({ [key]: v } as Record<K, V>))

const KIND_FROM_DISK = new Map<string, ItemKind>(Object.entries(KIND_SEGMENT).map(([kind, seg]) => [seg, kind as ItemKind]))
export const kindFromDisk = (v: unknown): ItemKind => KIND_FROM_DISK.get(String(v)) ?? (String(v) as ItemKind)
export const kindToDisk = (k: ItemKind): string => KIND_SEGMENT[k] ?? k

// --- levers: { modo: 'arquivo', caminho } | { modo: 'json', arquivo, chave } | { modo: 'toml', arquivo, tabela } | { modo: 'flag', arquivo, chave }

export function leverFromDisk(v: unknown): Lever {
  const o = isObj(v) ? v : {}
  switch (o.modo) {
    case 'arquivo':
      return { mode: 'file', path: String(o.caminho ?? '') }
    case 'toml':
      return { mode: 'toml', file: String(o.arquivo ?? ''), table: strings(o.tabela) }
    case 'flag':
      return { mode: 'flag', file: String(o.arquivo ?? ''), key: strings(o.chave) }
    default:
      return { mode: 'json', file: String(o.arquivo ?? ''), key: strings(o.chave) }
  }
}

export function leverToDisk(l: Lever): Obj {
  switch (l.mode) {
    case 'file':
      return { modo: 'arquivo', caminho: l.path }
    case 'toml':
      return { modo: 'toml', arquivo: l.file, tabela: l.table }
    case 'flag':
      return { modo: 'flag', arquivo: l.file, chave: l.key }
    case 'json':
      return { modo: 'json', arquivo: l.file, chave: l.key }
  }
}

/** A lever read from disk is usable: it has a mode and a target. */
const validLever = (v: unknown): boolean => isObj(v) && (v.modo === 'arquivo' ? typeof v.caminho === 'string' : typeof v.arquivo === 'string' && ['json', 'toml', 'flag'].includes(String(v.modo)))

// --- manifest

function storedFromDisk(g: Obj): StoredItem {
  return {
    id: String(g.id ?? ''),
    ai: String(g.ia ?? '') as Ai,
    kind: kindFromDisk(g.tipo),
    name: String(g.nome ?? ''),
    description: String(g.descricao ?? ''),
    tags: strings(g.tags),
    tokens: Number(g.tokens) || 0,
    ...optional('fullTokens', typeof g.tokensCheio === 'number' ? g.tokensCheio : undefined),
    lever: leverFromDisk(g.alavanca),
    storedPath: typeof g.para === 'string' ? g.para : null,
    ...('anterior' in g ? { previous: g.anterior } : {}),
    ...optional('instructionsFile', typeof g.instrucoes === 'string' ? g.instrucoes : undefined),
    ...optional('catalogId', typeof g.catalogo === 'string' ? g.catalogo : undefined),
    at: String(g.em ?? ''),
  }
}

function storedToDisk(s: StoredItem): Obj {
  return {
    id: s.id,
    ia: s.ai,
    tipo: kindToDisk(s.kind),
    nome: s.name,
    descricao: s.description,
    tags: s.tags,
    tokens: s.tokens,
    ...optional('tokensCheio', s.fullTokens),
    alavanca: leverToDisk(s.lever),
    para: s.storedPath,
    ...(s.previous !== undefined ? { anterior: s.previous } : {}),
    ...optional('instrucoes', s.instructionsFile),
    ...optional('catalogo', s.catalogId),
    em: s.at,
  }
}

function createdFromDisk(c: Obj): CreatedEntry {
  const n = isObj(c.novo) ? c.novo : null
  return {
    ai: String(c.ia ?? '') as Ai,
    lever: leverFromDisk(c.alavanca),
    value: c.valor,
    ...(n ? { newlyCreated: { file: !!n.arquivo, parent: !!n.pai } } : {}),
  }
}

function createdToDisk(c: CreatedEntry): Obj {
  return {
    ia: c.ai,
    alavanca: leverToDisk(c.lever),
    valor: c.value,
    ...(c.newlyCreated ? { novo: { arquivo: c.newlyCreated.file, pai: c.newlyCreated.parent } } : {}),
  }
}

function profileStateFromDisk(e: unknown): ProfileState | null {
  if (!isObj(e) || typeof e.ativo !== 'string') return null
  return { active: e.ativo, before: strings(e.antes), at: String(e.em ?? '') }
}

const profileStateToDisk = (e: ProfileState): Obj => ({ ativo: e.active, antes: e.before, em: e.at })

/** The manifest version this code reads and writes. */
export const MANIFEST_VERSION = 1

/** An entry of `guardados` or `criados` this code can decode: an object with a lever it knows. */
const decodable = (e: unknown): e is Obj => isObj(e) && validLever(e.alavanca)

/**
 * The disk manifest (already parsed, version checked by the caller) as the English type. Entries it cannot decode
 * (a lever it does not know) are not used, but are kept in `opaque` so a rewrite puts them back unchanged: another
 * version of the manager may have written them, and dropping the record would orphan the library copy.
 */
export function manifestFromDisk(raw: Obj): Manifest {
  const profiles: Manifest['profiles'] = {}
  if (isObj(raw.perfis)) for (const [ai, e] of Object.entries(raw.perfis)) {
    const state = profileStateFromDisk(e)
    if (state) profiles[ai as Ai] = state
  }
  const orders = isObj(raw.ordens) ? Object.fromEntries(Object.entries(raw.ordens).map(([k, v]) => [k, strings(v)])) : undefined
  const stored: unknown[] = Array.isArray(raw.guardados) ? raw.guardados : []
  const created: unknown[] = Array.isArray(raw.criados) ? raw.criados : []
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
    versao: MANIFEST_VERSION,
    guardados: [...m.stored.map(storedToDisk), ...(m.opaque?.stored ?? [])],
    criados: [...m.created.map(createdToDisk), ...(m.opaque?.created ?? [])],
    perfis: Object.fromEntries(Object.entries(m.profiles).filter(([, e]) => e).map(([ai, e]) => [ai, profileStateToDisk(e!)])),
    ...(m.keyOrders ? { ordens: m.keyOrders } : {}),
  }
}

/** A backup's `manifesto.json` (the manager's backup): `versao`, `guardados` and `ordens`; never `criados` nor the profile states. */
export function backupManifestToDisk(stored: readonly StoredItem[], orders: Record<string, string[]> | undefined): Obj {
  return { versao: MANIFEST_VERSION, guardados: stored.map(storedToDisk), ...(orders && Object.keys(orders).length ? { ordens: orders } : {}) }
}

/** A received backup manifest: null when it is not an object of `versao` 1. Entries it cannot decode go to `opaque`. */
export function backupManifestFromDisk(raw: unknown): { stored: StoredItem[]; opaque: unknown[]; orders: Record<string, string[]> } | null {
  if (!isObj(raw) || raw.versao !== MANIFEST_VERSION) return null
  const list: unknown[] = Array.isArray(raw.guardados) ? raw.guardados : []
  const orders = isObj(raw.ordens) ? Object.fromEntries(Object.entries(raw.ordens).map(([k, v]) => [k, strings(v)])) : {}
  return { stored: list.filter(decodable).map(storedFromDisk), opaque: list.filter((g) => !decodable(g)), orders }
}

// --- perfis.json

function profileFromDisk(p: Obj): Partial<Profile> {
  return {
    ...optional('name', typeof p.nome === 'string' ? p.nome : undefined),
    ...optional('description', typeof p.descricao === 'string' ? p.descricao : undefined),
    ...optional('keywords', Array.isArray(p.palavras) ? p.palavras.map(String) : undefined),
    ...optional('categories', Array.isArray(p.categorias) ? p.categorias.map(String) : undefined),
    ...optional('catalogItems', Array.isArray(p.itensCatalogo) ? p.itensCatalogo.map(String) : undefined),
    ...optional('include', Array.isArray(p.incluir) ? p.incluir.map(String) : undefined),
    ...optional('exclude', Array.isArray(p.excluir) ? p.excluir.map(String) : undefined),
    ...optional('tools', cleanTools(p.ferramentas)),
  }
}

/** `orcamento`: only an AI id with a whole number greater than 0. */
function budgetFromDisk(v: unknown): Partial<Record<Ai, number>> {
  if (!isObj(v)) return {}
  return Object.fromEntries(Object.entries(v).filter(([ai, n]) => (AIS as readonly string[]).includes(ai) && typeof n === 'number' && Number.isInteger(n) && n > 0)) as Partial<Record<Ai, number>>
}

/** perfis.json as the English type. Anything outside the format counts as absent. */
export function profilesConfigFromDisk(raw: unknown): ProfilesConfig {
  const c = isObj(raw) ? raw : {}
  const profiles: Record<string, Partial<Profile>> = {}
  if (isObj(c.perfis)) for (const [id, p] of Object.entries(c.perfis)) if (isObj(p)) profiles[id] = profileFromDisk(p)
  return { version: 1, pinned: strings(c.fixos), profiles, budget: budgetFromDisk(c.orcamento) }
}

/** The disk perfis.json with a new pinned list; everything else the file had stays as it was. */
export const withPinned = (raw: unknown, pinned: readonly string[]): Obj => ({ ...(isObj(raw) ? raw : {}), versao: 1, fixos: [...pinned] })

/** A profile as written in `perfis.<id>` (the id is the key). `ferramentas` only when it has tools. */
export const profileToDisk = (p: Profile): Obj => ({
  nome: p.name,
  descricao: p.description,
  palavras: [...p.keywords],
  categorias: [...p.categories],
  itensCatalogo: [...p.catalogItems],
  incluir: [...p.include],
  excluir: [...p.exclude],
  ...optional('ferramentas', cleanTools(p.tools)),
})

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The disk perfis.json with the profile written under its id; every other key and profile, and the entry's own keys
 * it does not write, stay as they were. With `base` (the default profile of that id), only the fields that differ from
 * it are written and the equal ones leave the entry; an entry left empty goes. `tools` undefined keeps the entry's
 * `ferramentas`; an empty `tools` removes it.
 */
export function withProfile(raw: unknown, profile: Profile, base?: Profile | null): Obj {
  const c = isObj(raw) ? raw : {}
  const profiles = isObj(c.perfis) ? c.perfis : {}
  const before = Object.hasOwn(profiles, profile.id) && isObj(profiles[profile.id]) ? (profiles[profile.id] as Obj) : {}
  const entry: Obj = { ...before }
  const full = profileToDisk(profile)
  const defaults = base ? profileToDisk(base) : null
  for (const [k, v] of Object.entries(full)) {
    if (defaults && sameValue(v, defaults[k])) delete entry[k]
    else entry[k] = v
  }
  if (profile.tools !== undefined && !full.ferramentas) delete entry.ferramentas
  if (!Object.keys(entry).length) return { ...c, versao: 1, perfis: withoutKey(profiles, profile.id) }
  return { ...c, versao: 1, perfis: { ...profiles, [profile.id]: entry } }
}

const withoutKey = (o: Obj, key: string): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))

/** The disk perfis.json without the entry `perfis.<id>`; everything else stays as it was. */
export function withoutProfile(raw: unknown, id: string): Obj {
  const c = isObj(raw) ? raw : {}
  return { ...c, versao: 1, perfis: withoutKey(isObj(c.perfis) ? c.perfis : {}, id) }
}

/** The disk perfis.json with `orcamento.<ai>` set, or removed with null (and `orcamento` too when it ends up empty). */
export function withBudget(raw: unknown, ai: Ai, tokens: number | null): Obj {
  const c = isObj(raw) ? raw : {}
  const budget: Obj = isObj(c.orcamento) ? { ...c.orcamento } : {}
  if (tokens === null) delete budget[ai]
  else budget[ai] = tokens
  if (!Object.keys(budget).length) return { ...withoutKey(c, 'orcamento'), versao: 1 }
  return { ...c, versao: 1, orcamento: budget }
}

// --- controlador.json (automatic mode)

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

/** Only `automatico: true` turns it on. Absent, unreadable or out of format: off. */
export function autoStateFromDisk(raw: unknown): AutoState {
  if (!isObj(raw) || raw.automatico !== true) return { enabled: false }
  return {
    enabled: true,
    ...(isDate(raw.desde) ? { since: raw.desde } : {}),
    ...(isDate(raw.ultimaTroca) ? { lastSwitch: raw.ultimaTroca } : {}),
    ...(isDate(raw.ultimaFalha) ? { lastFailure: raw.ultimaFalha } : {}),
  }
}

/** Turning it off drops the cooldown marks: turning it on again starts from zero. */
export function autoStateToDisk(s: AutoState): Obj {
  if (!s.enabled) return { automatico: false }
  return { automatico: true, desde: s.since, ...optional('ultimaTroca', s.lastSwitch), ...optional('ultimaFalha', s.lastFailure) }
}

// --- mcp-medidas.json

/** Measured tools of each server ("context --measure"), by the configuration fingerprint, with its instructions text when it sends one. */
export type Measurements = Record<string, { tools: McpTool[]; at: string; instructions?: string }>

export function measurementsFromDisk(raw: unknown): Measurements {
  const out: Measurements = {}
  if (isObj(raw))
    for (const [k, v] of Object.entries(raw))
      if (isObj(v) && Array.isArray(v.ferramentas)) out[k] = { tools: v.ferramentas as McpTool[], at: String(v.em ?? ''), ...optional('instructions', typeof v.instrucoes === 'string' && v.instrucoes ? v.instrucoes : undefined) }
  return out
}

export const measurementsToDisk = (m: Measurements): Obj => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { ferramentas: v.tools, em: v.at, ...optional('instrucoes', v.instructions || undefined) }]))

// --- ajustes-guardados.json: hooks and permission rules taken out of a Claude Code settings file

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
const NOTE_KEYS = new Set(['id', 'tipo', 'fonte', 'arquivo', 'projeto', 'caminho', 'valor', 'grupo', 'grupoInteiro', 'inicio', 'fim', 'removido', 'depois', 'em'])
const unknownKeys = (o: Obj, known: Set<string>): Obj | undefined => {
  const rest = Object.fromEntries(Object.entries(o).filter(([k]) => !known.has(k)))
  return Object.keys(rest).length ? rest : undefined
}

/**
 * null: not this format (another `versao`, or not an object). A note out of shape goes to `other` and unknown keys to
 * `extra`: the stash is the only copy of a removed entry, so nothing of it is dropped on the next write.
 */
export function settingsStashFromDisk(raw: unknown): SettingsStash | null {
  if (!isObj(raw) || raw.versao !== SETTINGS_STASH_VERSION) return null
  // A `guardados` that is not a list cannot be written back as it was: not this format.
  if (raw.guardados !== undefined && !Array.isArray(raw.guardados)) return null
  const stashed: StashedSetting[] = []
  const other: unknown[] = []
  for (const g of Array.isArray(raw.guardados) ? raw.guardados : []) {
    if (!isObj(g) || typeof g.id !== 'string' || typeof g.arquivo !== 'string' || typeof g.valor !== 'string' || (g.tipo !== 'gancho' && g.tipo !== 'permissao')) {
      other.push(g)
      continue
    }
    const source = g.fonte === 'project' || g.fonte === 'local' ? g.fonte : g.fonte === 'user' ? 'user' : null
    if (!source || typeof g.inicio !== 'number' || typeof g.fim !== 'number' || typeof g.removido !== 'string') {
      other.push(g)
      continue
    }
    stashed.push({
      ...optional('extra', unknownKeys(g, NOTE_KEYS)),
      id: g.id,
      kind: g.tipo === 'permissao' ? 'permission' : 'hook',
      source,
      file: g.arquivo,
      ...optional('project', typeof g.projeto === 'string' ? g.projeto : undefined),
      path: pathFromDisk(g.caminho),
      value: g.valor,
      ...optional('group', isObj(g.grupo) ? g.grupo : undefined),
      ...optional('wholeGroup', g.grupoInteiro === true ? true : undefined),
      change: { start: g.inicio, end: g.fim, removed: g.removido },
      afterHash: String(g.depois ?? ''),
      at: String(g.em ?? ''),
    })
  }
  const extra = unknownKeys(raw, new Set(['versao', 'guardados']))
  return { version: SETTINGS_STASH_VERSION, stashed, ...optional('other', other.length ? other : undefined), ...optional('extra', extra) }
}

export const settingsStashToDisk = (s: SettingsStash): Obj => ({
  ...s.extra,
  versao: SETTINGS_STASH_VERSION,
  guardados: [
    ...s.stashed.map((g) => ({
    ...g.extra,
    id: g.id,
    tipo: g.kind === 'permission' ? 'permissao' : 'gancho',
    fonte: g.source,
    arquivo: g.file,
    ...optional('projeto', g.project),
    caminho: g.path,
    valor: g.value,
    ...optional('grupo', g.group),
    ...optional('grupoInteiro', g.wholeGroup),
    inicio: g.change.start,
    fim: g.change.end,
    removido: g.change.removed,
    depois: g.afterHash,
      em: g.at,
    })),
    ...(s.other || []),
  ],
})
