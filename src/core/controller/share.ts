// Sharing a profile: the profile as the content of the manager's `SAP-` code and back, the dependencies of each
// side, a free id for a received profile, and the catalog facts a preview shows (seal, advanced use, token weight).
// Pure: runs in the browser and in Node. The code itself (prefix, base64url, the limits) belongs to the manager.
import type { Catalog, CatalogItem, Pack } from '../types.ts'
import { t } from '../texts.ts'
import { RESERVED_PROFILE_IDS, isProfileId } from './profiles.ts'
import type { Profile } from './types.ts'

/**
 * The content of a `SAP-` code. A wire format the manager defines, so its keys are the ones it writes: `enabled` are
 * the catalog ids the profile keeps enabled, `stashed` the ones it installs and leaves in the library, and `note` is
 * the profile's description.
 */
export interface SharedProfile {
  version: 1
  id: string
  name: string
  note: string
  keywords: string[]
  categories: string[]
  enabled: string[]
  stashed: string[]
}

/** The effective seal of a catalog item; `none` when it has none. */
export type Seal = 'ok' | 'warning' | 'risk' | 'none'
export const SEALS: readonly Seal[] = Object.freeze(['ok', 'warning', 'risk', 'none'])

/** The longest profile id. */
export const PROFILE_ID_MAX = 32

type Lookup = (id: string) => CatalogItem | undefined

/** Finds a catalog item by id, without case. */
export function catalogLookup(catalog: Catalog | null | undefined): Lookup {
  const byId = new Map<string, CatalogItem>()
  for (const m of Array.isArray(catalog?.items) ? catalog.items : []) if (m && typeof m.id === 'string' && !byId.has(m.id.toLowerCase())) byId.set(m.id.toLowerCase(), m)
  return (id) => byId.get(String(id ?? '').toLowerCase())
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

/**
 * The shared profile of a profile: `enabled` are the ids of `catalogItems` and `include` that are in the catalog,
 * `stashed` those of `exclude`; without case, written as the catalog writes them, in the profile's order, each once.
 * An id on both sides stays only in `stashed`. Whatever is not a catalog id goes to `leftOut`, once each.
 */
export function sharedFromProfile(profile: Profile, catalog: Catalog | null | undefined): { shared: SharedProfile; leftOut: string[] } {
  const find = catalogLookup(catalog)
  const leftOut: string[] = []
  const side = (names: readonly string[]) => {
    const out: string[] = []
    for (const n of names) {
      const m = find(n)
      if (!m) {
        if (!leftOut.includes(n)) leftOut.push(n)
      } else if (!out.includes(m.id)) out.push(m.id)
    }
    return out
  }
  const stashed = side(strings(profile.exclude))
  const enabled = side([...strings(profile.catalogItems), ...strings(profile.include)]).filter((id) => !stashed.includes(id))
  return {
    shared: {
      version: 1,
      id: profile.id,
      name: profile.name,
      note: profile.description,
      keywords: [...strings(profile.keywords)],
      categories: [...strings(profile.categories)],
      enabled,
      stashed,
    },
    leftOut,
  }
}

/**
 * The ids and every dependency of theirs (`deps`, followed to the end), each before the item that needs it, each once;
 * a cycle is cut. Ids are written as the catalog writes them; the ones not in it go to `missing`.
 */
export function withDependencies(ids: readonly string[], catalog: Catalog | null | undefined): { ids: string[]; missing: string[] } {
  const find = catalogLookup(catalog)
  const out: string[] = []
  const missing: string[] = []
  const visiting = new Set<string>()
  const add = (raw: string, requested: boolean) => {
    const m = find(raw)
    if (!m) {
      if (requested && !missing.includes(raw)) missing.push(raw)
      return
    }
    if (out.includes(m.id) || visiting.has(m.id)) return
    visiting.add(m.id)
    for (const d of strings(m.deps)) add(d, false)
    visiting.delete(m.id)
    out.push(m.id)
  }
  for (const id of ids) add(String(id), true)
  return { ids: out, missing }
}

/**
 * What a shared profile leaves enabled and stashed: `enabled` is its `enabled` with their dependencies; `stashed` is
 * its `stashed` with theirs, without what is already enabled (a dependency of an enabled item is enabled; one that only
 * serves a stashed item stays stashed). Ids not in the catalog go to `missing`.
 */
export function sharedSides(shared: Pick<SharedProfile, 'enabled' | 'stashed'>, catalog: Catalog | null | undefined): { enabled: string[]; stashed: string[]; missing: string[] } {
  const on = withDependencies(strings(shared.enabled), catalog)
  const off = withDependencies(strings(shared.stashed), catalog)
  return {
    enabled: on.ids,
    stashed: off.ids.filter((id) => !on.ids.includes(id)),
    missing: [...new Set([...on.missing, ...off.missing])],
  }
}

/**
 * The profile to write for a received shared profile, under the id given (see `freeProfileId`): `catalogItems` are
 * the enabled side with dependencies, `exclude` the stashed side, `include` is empty.
 */
export function profileFromShared(shared: SharedProfile, id: string, catalog: Catalog | null | undefined): Profile {
  const sides = sharedSides(shared, catalog)
  return {
    id,
    name: String(shared.name ?? ''),
    description: String(shared.note ?? ''),
    keywords: strings(shared.keywords),
    categories: strings(shared.categories),
    catalogItems: sides.enabled,
    include: [],
    exclude: sides.stashed,
  }
}

/**
 * The id itself when it is free, otherwise `<id>-2`, `-3`... with the start cut so the whole id fits in 32
 * characters. The reserved words are always taken. The id is lowercased and cut to 32 characters (hyphens left at the
 * end go); what is still not a valid profile id (empty, accents, other signs) throws. Every id returned is valid.
 */
export function freeProfileId(id: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((x) => String(x).toLowerCase()))
  for (const r of RESERVED_PROFILE_IDS) used.add(r)
  const base = String(id ?? '').toLowerCase().slice(0, PROFILE_ID_MAX).replace(/-+$/, '')
  if (!isProfileId(base)) throw Object.assign(new Error(t().err.invalidProfileId(String(id ?? ''))), { userInput: true })
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const head = base.slice(0, PROFILE_ID_MAX - suffix.length).replace(/-+$/, '')
    const candidate = `${head}${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

/** The effective seal: the curation's review wins over the check; anything but `ok`, `warning` or `risk` is `none`. */
export function itemSeal(item: CatalogItem | null | undefined): Seal {
  const security = item?.security
  if (!security || typeof security !== 'object') return 'none'
  const level = (typeof security.reviewed === 'object' && security.reviewed ? security.reviewed.level : undefined) || security.level
  return level === 'ok' || level === 'warning' || level === 'risk' ? level : 'none'
}

const advanced = (x: { advanced?: unknown } | null | undefined) => !!x && (x.advanced === 1 || x.advanced === true)

/** Advanced use: the item is marked, or every pack that has it is an advanced use pack. */
export function isAdvancedItem(item: CatalogItem | null | undefined, packs: readonly Pack[] = []): boolean {
  if (!item) return false
  if (advanced(item)) return true
  const containing = packs.filter((p) => Array.isArray(p.mods) && p.mods.includes(item.id))
  return containing.length > 0 && containing.every(advanced)
}

/** The token estimate of an item, or null without one. */
export function itemTokens(item: CatalogItem | null | undefined): number | null {
  const tok = item?.tok
  return typeof tok === 'number' && Number.isFinite(tok) && tok >= 0 ? tok : null
}

export interface Weight {
  /** The sum of the estimates. */
  tokens: number
  /** Ids without an estimate (counted as 0). */
  withoutEstimate: string[]
  /** Some item had an estimate. */
  estimated: boolean
}

/** The sum of the token estimate of each id once (ids not in the catalog are ignored). */
export function catalogWeight(ids: readonly string[], catalog: Catalog | null | undefined): Weight {
  const find = catalogLookup(catalog)
  const seen = new Set<string>()
  const out: Weight = { tokens: 0, withoutEstimate: [], estimated: false }
  for (const raw of ids) {
    const m = find(raw)
    if (!m || seen.has(m.id)) continue
    seen.add(m.id)
    const tok = itemTokens(m)
    if (tok === null) out.withoutEstimate.push(m.id)
    else {
      out.tokens += tok
      out.estimated = true
    }
  }
  return out
}

/** An empty count per seal. */
export const sealCounts = (): Record<Seal, number> => ({ ok: 0, warning: 0, risk: 0, none: 0 })
