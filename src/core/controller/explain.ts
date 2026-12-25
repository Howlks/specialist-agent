// Explaining a profile before applying it: the files that change and the security of what it enables. Pure: the
// controller (`explainProfile`) gives it the planned items and the library folder.
import type { Catalog } from '../types.ts'
import { type Seal, catalogLookup, itemSeal, sealCounts } from './share.ts'
import type { ContextItem, Lever } from './types.ts'

const leverTarget = (l: Lever): string => (l.mode === 'file' ? l.path : l.file)

/**
 * The files and folders a profile change touches: the file of its tool filter, the lever path or file of each item it enables and then of each it
 * stores (when the item has a lever), each once, and then the library folder.
 */
export function filesThatChange(change: { enable: readonly ContextItem[]; store: readonly ContextItem[]; toolFilters?: { file: string | null } }, libraryFolder: string): string[] {
  const out: string[] = change.toolFilters?.file ? [change.toolFilters.file] : []
  for (const i of [...change.enable, ...change.store]) {
    const target = i.lever ? leverTarget(i.lever) : ''
    if (target && !out.includes(target)) out.push(target)
  }
  if (libraryFolder && !out.includes(libraryFolder)) out.push(libraryFolder)
  return out
}

export interface EnabledSecurity {
  /** How many items have each effective seal; `none` is "not analyzed" (no catalog item or no seal). */
  counts: Record<Seal, number>
  /** The items at `warning` or `risk`, in the order given. */
  flagged: { id: string; name: string; seal: 'warning' | 'risk' }[]
}

/** The effective seal of each item's catalog item, counted, with the `warning` and `risk` ones listed. */
export function enabledSecurity(items: readonly ContextItem[], catalog: Catalog | null | undefined): EnabledSecurity {
  const find = catalogLookup(catalog)
  const counts = sealCounts()
  const flagged: EnabledSecurity['flagged'] = []
  for (const i of items) {
    const seal = i.catalogId ? itemSeal(find(i.catalogId)) : 'none'
    counts[seal]++
    if (seal === 'warning' || seal === 'risk') flagged.push({ id: i.id, name: i.name, seal })
  }
  return { counts, flagged }
}
