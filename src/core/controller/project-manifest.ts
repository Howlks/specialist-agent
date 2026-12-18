// The project manifest (specialist.json): the catalog skills, plugins, mods and MCP servers a repository uses, at
// pinned commits, with an optional profile and a context limit per AI. Reading and checking the file, comparing it with
// an AI's inventory and building it from what is installed. Pure: runs in the browser and in Node; the controller reads
// the disk (folders, commits) and passes what it found.
import type { Catalog, CatalogItem } from '../types.ts'
import { t } from '../texts.ts'
import { MANAGER_ROUTER_NAME, MANAGER_SERVER_NAME, ROUTER_NAME, SERVER_NAME } from './router.ts'
import { catalogLookup, itemSeal } from './share.ts'
import { AIS, type Ai, type ContextItem, type Profile } from './types.ts'

/** The file name, in the project folder. */
export const PROJECT_MANIFEST_FILE = 'specialist.json'
export const PROJECT_MANIFEST_VERSION = 1
/** The catalog kinds the manifest takes. */
export const PROJECT_KINDS: readonly string[] = Object.freeze(['skill', 'plugin', 'mod', 'mcp'])
/** The id of the manifest's profile: it never goes to profiles.json. */
export const PROJECT_PROFILE_ID = 'project'

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/
const COMMIT = /^[0-9a-f]{40}$/
const PROFILE_KEYS = ['include', 'exclude', 'categories'] as const

/** An item of the manifest: a catalog id and, for an item installed from a repository, the full commit. */
export interface ProjectEntry {
  id: string
  commit?: string
}

/** The manifest's profile: lists as in a profile of profiles.json. */
export interface ProjectProfile {
  include: string[]
  exclude: string[]
  categories: string[]
}

/** specialist.json in the code. On disk: `{ version, items: ["<id>" | "<id>@<commit>"], profile?, budget? }`. */
export interface ProjectManifest {
  version: 1
  items: ProjectEntry[]
  profile?: ProjectProfile
  /** Always-on tokens per AI. */
  budget?: Partial<Record<Ai, number>>
}

export type ProjectProblemCode =
  | 'missingFile'
  | 'notJson'
  | 'notObject'
  | 'version'
  | 'itemsNotList'
  | 'itemNotText'
  | 'badId'
  | 'repeated'
  | 'notInCatalog'
  | 'otherKind'
  | 'commitMissing'
  | 'badCommit'
  | 'commitNotAllowed'
  | 'profileNotObject'
  | 'profileKey'
  | 'profileList'
  | 'budgetNotObject'
  | 'budgetKey'
  | 'budgetValue'
  | 'risk'
  | 'otherCommit'
  | 'unanalyzed'

export interface ProjectProblem {
  code: ProjectProblemCode
  /** The item (or key) the problem is about. */
  item?: string
  message: string
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** An item installed from a repository: `repo`, `skilldir`, or a `claude plugin install` command. It goes with its commit. */
export function needsCommit(item: CatalogItem | null | undefined): boolean {
  const i = item?.i
  if (!i) return false
  if (i.t === 'repo' || i.t === 'skilldir') return true
  return i.t === 'cmd' && Array.isArray(i.c) && i.c.some((c) => typeof c === 'string' && /\bclaude\s+plugin\s+install\b/.test(c))
}

/** The catalog item's kind is one the manifest takes. */
const takenKind = (item: CatalogItem | null | undefined) => !!item && typeof item.kind === 'string' && PROJECT_KINDS.includes(item.kind)

/** Reads the parsed file: the valid entries, the profile and budget when valid, and every problem. */
function read(raw: unknown, catalog: Catalog | null | undefined) {
  const problems: ProjectProblem[] = []
  const add = (code: ProjectProblemCode, message: string, item?: string) => problems.push({ code, message, ...(item !== undefined ? { item } : {}) })
  const entries: ProjectEntry[] = []
  if (!isObject(raw)) {
    add('notObject', t().project.notObject(PROJECT_MANIFEST_FILE))
    return { entries, problems }
  }
  if (raw.version !== PROJECT_MANIFEST_VERSION) add('version', t().project.version(raw.version === undefined ? '—' : JSON.stringify(raw.version)))

  const find = catalogLookup(catalog)
  if (!Array.isArray(raw.items)) add('itemsNotList', t().project.itemsNotList)
  else {
    const seen = new Set<string>()
    raw.items.forEach((value, n) => {
      if (typeof value !== 'string') return add('itemNotText', t().project.itemNotText(n + 1))
      const at = value.indexOf('@')
      const id = at < 0 ? value : value.slice(0, at)
      const commit = at < 0 ? undefined : value.slice(at + 1)
      if (!ID.test(id)) return add('badId', t().project.badId(id), id)
      if (seen.has(id)) return add('repeated', t().project.repeated(id), id)
      seen.add(id)
      const m = find(id)
      if (!m) return add('notInCatalog', t().project.notInCatalog(id), id)
      if (!takenKind(m)) return add('otherKind', t().project.otherKind(id, typeof m.kind === 'string' ? m.kind : ''), id)
      if (needsCommit(m)) {
        if (commit === undefined) return add('commitMissing', t().project.commitMissing(id), id)
        if (!COMMIT.test(commit)) return add('badCommit', t().project.badCommit(id, commit), id)
        entries.push({ id, commit })
      } else {
        if (commit !== undefined) return add('commitNotAllowed', t().project.commitNotAllowed(id), id)
        entries.push({ id })
      }
    })
  }

  let profile: ProjectProfile | undefined
  if (raw.profile !== undefined) {
    if (!isObject(raw.profile)) add('profileNotObject', t().project.profileNotObject, 'profile')
    else {
      const p = raw.profile
      let ok = true
      for (const key of Object.keys(p)) {
        if (!(PROFILE_KEYS as readonly string[]).includes(key)) {
          add('profileKey', t().project.profileKey(key), `profile.${key}`)
          ok = false
        }
      }
      const list = (key: (typeof PROFILE_KEYS)[number]): string[] => {
        const v = p[key]
        if (v === undefined) return []
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
          add('profileList', t().project.profileList(key), `profile.${key}`)
          ok = false
          return []
        }
        return [...(v as string[])]
      }
      const value = { include: list('include'), exclude: list('exclude'), categories: list('categories') }
      if (ok) profile = value
    }
  }

  let budget: Partial<Record<Ai, number>> | undefined
  if (raw.budget !== undefined) {
    if (!isObject(raw.budget)) add('budgetNotObject', t().project.budgetNotObject, 'budget')
    else {
      const out: Partial<Record<Ai, number>> = {}
      let ok = true
      for (const [key, v] of Object.entries(raw.budget)) {
        if (!(AIS as readonly string[]).includes(key)) {
          add('budgetKey', t().project.budgetKey(key, AIS.join(', ')), `budget.${key}`)
          ok = false
        } else if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
          add('budgetValue', t().project.budgetValue(key), `budget.${key}`)
          ok = false
        } else out[key as Ai] = v
      }
      if (ok) budget = out
    }
  }
  return { entries, profile, budget, problems }
}

/** Parses the text of the file (null: there is no file). A leading BOM is fine. */
function parse(text: string | null | undefined): { raw?: unknown; problem?: ProjectProblem } {
  if (text === null || text === undefined) return { problem: { code: 'missingFile', message: t().project.missingFile(PROJECT_MANIFEST_FILE) } }
  try {
    return { raw: JSON.parse(text.replace(/^﻿/, '')) }
  } catch (e) {
    return { problem: { code: 'notJson', message: t().project.notJson(PROJECT_MANIFEST_FILE, e instanceof Error ? e.message : String(e)) } }
  }
}

/**
 * Reads specialist.json (its text; null when there is no file). The manifest comes only when there is no problem;
 * otherwise every problem comes at once. An unknown top-level key is ignored. Without a catalog, every id is unknown.
 */
export function parseProjectManifest(text: string | null | undefined, catalog: Catalog | null | undefined): { manifest: ProjectManifest | null; problems: ProjectProblem[] } {
  const { raw, problem } = parse(text)
  if (problem) return { manifest: null, problems: [problem] }
  const r = read(raw, catalog)
  if (r.problems.length) return { manifest: null, problems: r.problems }
  return {
    manifest: { version: 1, items: r.entries, ...(r.profile ? { profile: r.profile } : {}), ...(r.budget ? { budget: r.budget } : {}) },
    problems: [],
  }
}

/** How a manifest item's commit stands against the one the catalog analyzed (`security.commit`). */
export interface AnalyzedCommit {
  /** match: the manifest's commit starts with the analyzed one; differs; unanalyzed: no analyzed commit; none: the item has no commit. */
  state: 'match' | 'differs' | 'unanalyzed' | 'none'
  /** The first 7 hex of each, when there is one. */
  asked?: string
  analyzed?: string
  /** The plan's note: "manifest asks for <7>, analyzed <7>" or "no analyzed commit". */
  note?: string
}

/** The analyzed commit of a catalog item: 7 to 40 hex, lowercased; anything else is none. */
const securityCommit = (item: CatalogItem | undefined): string | null => {
  const c = item?.security?.commit
  return typeof c === 'string' && /^[0-9a-f]{7,40}$/i.test(c) ? c.toLowerCase() : null
}

/** The manifest's commit against the analyzed one: the install plan installs only the analyzed commit, never the manifest's. */
export function analyzedCommit(entry: ProjectEntry, catalog: Catalog | null | undefined): AnalyzedCommit {
  if (!entry.commit) return { state: 'none' }
  const asked = entry.commit.slice(0, 7)
  const checked = securityCommit(catalogLookup(catalog)(entry.id))
  if (!checked) return { state: 'unanalyzed', asked, note: t().project.unanalyzed }
  const analyzed = checked.slice(0, 7)
  if (entry.commit.startsWith(checked)) return { state: 'match', asked, analyzed }
  return { state: 'differs', asked, analyzed, note: t().project.otherCommit(asked, analyzed) }
}

/**
 * `project --check`: only the file, without reading the machine. Problems: those of `parseProjectManifest`, then each
 * valid item with the `risk` seal, then each item whose commit differs from the analyzed one. An item with a commit and
 * no analyzed commit is a warning.
 */
export function checkProjectManifest(text: string | null | undefined, catalog: Catalog | null | undefined): { manifest: ProjectManifest | null; problems: ProjectProblem[]; warnings: ProjectProblem[] } {
  const { raw, problem } = parse(text)
  if (problem) return { manifest: null, problems: [problem], warnings: [] }
  const r = read(raw, catalog)
  const find = catalogLookup(catalog)
  const problems = [...r.problems]
  const warnings: ProjectProblem[] = []
  for (const e of r.entries) if (itemSeal(find(e.id)) === 'risk') problems.push({ code: 'risk', item: e.id, message: t().project.risk(e.id) })
  for (const e of r.entries) {
    const a = analyzedCommit(e, catalog)
    if (a.state === 'differs') problems.push({ code: 'otherCommit', item: e.id, message: `${e.id}: ${a.note}` })
    else if (a.state === 'unanalyzed') warnings.push({ code: 'unanalyzed', item: e.id, message: `${e.id}: ${a.note}` })
  }
  const manifest = problems.length ? null : parseProjectManifest(text, catalog).manifest
  return { manifest, problems, warnings }
}

/** What the comparison knows of an item's folder (`repo` and `skilldir`). */
export interface InstalledFolder {
  exists: boolean
  /** The folder's commit (40 lowercase hex), or null when it cannot be read. */
  commit: string | null
}

export interface InstalledState {
  /** The AI's inventory, library included (the controller's `items(ai)`). */
  items: readonly ContextItem[]
  /** The folder of a catalog item installed into one (`repo`, `skilldir`); null when it has none. */
  folder?: (item: CatalogItem) => InstalledFolder | null
}

export interface ProjectDiff {
  /** Listed and not installed: no inventory item with the id, and no folder. */
  missing: ProjectEntry[]
  /** Installed and not listed: the inventory items of each catalog id, in id order. */
  extra: { id: string; items: ContextItem[] }[]
  /** Installed at another commit than the manifest's. */
  otherCommit: { id: string; wanted: string; installed: string }[]
  /** Installed, with a commit in the manifest, but the installed commit cannot be read. */
  unknownCommit: string[]
  /** Inventory items without a catalog id (they go into no list). */
  unlinked: number
}

/** The controller's own router and connector (and the manager's), which never come from the catalog. */
const isOwn = (i: ContextItem) =>
  ((i.kind === 'skill' || i.kind === 'rule') && (i.name === ROUTER_NAME || i.name === MANAGER_ROUTER_NAME)) ||
  ((i.kind === 'mcp' || i.kind === 'plugin') && [SERVER_NAME, MANAGER_SERVER_NAME].includes(i.kind === 'plugin' ? i.name.split('@')[0]! : i.name))

const lower = (s: string | undefined) => (s || '').toLowerCase()

/** The installed commit of a catalog id: its folder's, otherwise the first inventory item's. */
function installedCommit(linked: readonly ContextItem[], folder: InstalledFolder | null): string | null {
  if (folder?.exists && folder.commit) return folder.commit
  for (const i of linked) if (i.commit) return i.commit
  return null
}

/** Compares the manifest with an AI's inventory: missing, extra and other-commit items. */
export function diffProjectManifest(manifest: Pick<ProjectManifest, 'items'>, state: InstalledState, catalog: Catalog | null | undefined): ProjectDiff {
  const find = catalogLookup(catalog)
  const byCatalog = new Map<string, ContextItem[]>()
  let unlinked = 0
  for (const i of state.items) {
    if (!i.catalogId) {
      if (i.kind !== 'instructions' && !isOwn(i)) unlinked++
      continue
    }
    const k = lower(i.catalogId)
    byCatalog.set(k, [...(byCatalog.get(k) || []), i])
  }
  const out: ProjectDiff = { missing: [], extra: [], otherCommit: [], unknownCommit: [], unlinked }
  const listed = new Set<string>()
  for (const e of manifest.items) {
    listed.add(lower(e.id))
    const m = find(e.id)
    const linked = byCatalog.get(lower(e.id)) || []
    const folder = m && state.folder ? state.folder(m) : null
    if (!linked.length && !folder?.exists) {
      out.missing.push(e)
      continue
    }
    if (!e.commit) continue
    const installed = installedCommit(linked, folder)
    if (!installed) out.unknownCommit.push(e.id)
    else if (installed !== e.commit) out.otherCommit.push({ id: e.id, wanted: e.commit, installed })
  }
  for (const [k, items] of byCatalog) {
    if (listed.has(k)) continue
    const m = find(k)
    if (!takenKind(m)) continue
    out.extra.push({ id: m!.id, items })
  }
  out.extra.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out
}

/**
 * `project --write`: the entries of the inventory items linked to a skill, plugin, mod or MCP catalog item, in id
 * order, each once, with the installed commit where one is needed. An item whose commit cannot be read goes to `leftOut`.
 */
export function projectEntriesFromItems(state: InstalledState, catalog: Catalog | null | undefined): { entries: ProjectEntry[]; leftOut: string[] } {
  const find = catalogLookup(catalog)
  const byId = new Map<string, { m: CatalogItem; items: ContextItem[] }>()
  for (const i of state.items) {
    const m = i.catalogId ? find(i.catalogId) : undefined
    if (!m || !takenKind(m)) continue
    const g = byId.get(m.id) || { m, items: [] }
    g.items.push(i)
    byId.set(m.id, g)
  }
  const entries: ProjectEntry[] = []
  const leftOut: string[] = []
  for (const id of [...byId.keys()].sort()) {
    const { m, items } = byId.get(id)!
    if (!needsCommit(m)) {
      entries.push({ id })
      continue
    }
    const commit = installedCommit(items, state.folder ? state.folder(m) : null)
    if (commit) entries.push({ id, commit })
    else leftOut.push(id)
  }
  return { entries, leftOut }
}

/** The manifest as it goes to disk. */
export function projectManifestToDisk(manifest: ProjectManifest): Record<string, unknown> {
  return {
    version: PROJECT_MANIFEST_VERSION,
    items: manifest.items.map((e) => (e.commit ? `${e.id}@${e.commit}` : e.id)),
    ...(manifest.profile ? { profile: { include: [...manifest.profile.include], exclude: [...manifest.profile.exclude], categories: [...manifest.profile.categories] } } : {}),
    ...(manifest.budget ? { budget: { ...manifest.budget } } : {}),
  }
}

/**
 * The text to write for the entries: `version` 1 and `items`, keeping `profile`, `budget` and every other key of the
 * previous file (its text; null when there is none), in its order. A previous file that is not a JSON object throws:
 * it is not rewritten.
 */
export function projectManifestText(entries: readonly ProjectEntry[], previous: string | null | undefined): string {
  let base: Record<string, unknown> = {}
  if (previous !== null && previous !== undefined) {
    let raw: unknown
    try {
      raw = JSON.parse(previous.replace(/^﻿/, ''))
    } catch {
      raw = undefined
    }
    if (!isObject(raw)) throw Object.assign(new Error(t().project.notRewritten(PROJECT_MANIFEST_FILE)), { userInput: true })
    base = raw
  }
  const items = entries.map((e) => (e.commit ? `${e.id}@${e.commit}` : e.id))
  const out: Record<string, unknown> = 'version' in base ? {} : { version: PROJECT_MANIFEST_VERSION }
  for (const [k, v] of Object.entries(base)) out[k] = k === 'version' ? PROJECT_MANIFEST_VERSION : k === 'items' ? items : v
  if (!('items' in out)) out.items = items
  return JSON.stringify(out, null, 2) + '\n'
}

/**
 * The manifest's profile, or null without `profile`: id `project`, `catalogItems` the ids of the items, and the lists
 * of `profile`. Pass it as a Profile object to `profilePlan` and `applyProfile`; it never goes to profiles.json.
 */
export function projectProfile(manifest: ProjectManifest): Profile | null {
  if (!manifest.profile) return null
  return {
    id: PROJECT_PROFILE_ID,
    name: t().project.profileName,
    description: '',
    keywords: [],
    categories: [...manifest.profile.categories],
    catalogItems: manifest.items.map((e) => e.id),
    include: [...manifest.profile.include],
    exclude: [...manifest.profile.exclude],
  }
}
