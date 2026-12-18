// The preview of a shared profile, for the showcase card and the paste field: what it enables, what they need, what it
// stashes, each item's seal and advanced use mark, and the context cost. Pure: reads nothing and writes nothing.
import type { Catalog } from '../types.ts'
import { type Seal, type SharedProfile, type Weight, catalogLookup, catalogWeight, isAdvancedItem, itemSeal, sealCounts, sharedSides } from './share.ts'

export interface PreviewItem {
  id: string
  /** The catalog's name, otherwise the id. */
  name: string
  seal: Seal
  advanced: boolean
}

export interface ProfilePreview {
  /** The code's `enabled`, in the code's order. */
  enabled: PreviewItem[]
  /** What the enabled ones need that the code does not list as enabled. */
  dependencies: PreviewItem[]
  /** The code's `stashed` that stay stashed, with the dependencies only they need. */
  stashed: PreviewItem[]
  /** Ids of the code that are not in the catalog. */
  missing: string[]
  /** How many of the items above have each seal. */
  seals: Record<Seal, number>
  /** The token estimate of what stays enabled (enabled and dependencies); a stashed item weighs nothing. */
  cost: Weight
}

export function profilePreview(shared: Pick<SharedProfile, 'enabled' | 'stashed'>, catalog: Catalog | null | undefined): ProfilePreview {
  const find = catalogLookup(catalog)
  const packs = Array.isArray(catalog?.packs) ? catalog.packs : []
  const sides = sharedSides(shared, catalog)
  const item = (id: string): PreviewItem => {
    const m = find(id)
    return { id, name: typeof m?.name === 'string' && m.name ? m.name : id, seal: itemSeal(m), advanced: isAdvancedItem(m, packs) }
  }
  const listed = new Set<string>()
  for (const raw of Array.isArray(shared.enabled) ? shared.enabled : []) {
    const m = find(String(raw))
    if (m) listed.add(m.id)
  }
  // The enabled ones in the code's order; the dependencies in the order they are needed.
  const enabled = [...listed].map(item)
  const dependencies = sides.enabled.filter((id) => !listed.has(id)).map(item)
  const stashed = sides.stashed.map(item)
  const seals = sealCounts()
  for (const i of [...enabled, ...dependencies, ...stashed]) seals[i.seal]++
  return { enabled, dependencies, stashed, missing: sides.missing, seals, cost: catalogWeight(sides.enabled, catalog) }
}
