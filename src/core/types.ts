// Types shared by the controller. The catalog is optional: without one, the controller does not
// recognize installed items by name and profiles fall back to words and categories.

export type OS = 'win' | 'mac' | 'linux'

/** How an item is installed. Only the fields the catalog link reads. */
export interface InstallSpec {
  t?: string
  c?: string[]
  win?: string
  mac?: string
  msg?: string
  dir?: string
  [field: string]: unknown
}

/** A seal level of the catalog: `ok`, `warning` or `risk` (`info` only on a finding). */
export type SealLevel = 'ok' | 'warning' | 'risk'

/** One finding of a security check: its level (`info`, `warning`, `risk`...) and where it was found. */
export interface SecurityFinding {
  level?: string
  [field: string]: unknown
}

/** The security check of a catalog item (`security`): the level found, and the curation's review, which wins. */
export interface SecurityCheck {
  level?: string
  /** When the repository was checked (YYYY-MM-DD). */
  checkedAt?: string
  /** The commit of the repository that was analyzed (hex; 40 characters from the security phase 2 on). */
  commit?: string
  /** The findings, as a list with a level each, or as counts by level. */
  findings?: SecurityFinding[] | Record<string, number>
  reviewed?: { level?: string; [field: string]: unknown }
  [field: string]: unknown
}

export interface CatalogItem {
  id: string
  /** The item's display name. */
  name?: string
  /** skill, plugin, mod, mcp, app, cli, lib... */
  kind?: string
  cats?: string[]
  i: InstallSpec
  detect?: { skills?: string[] }
  /** Catalog ids the item needs installed too. */
  deps?: string[]
  /** The build's estimate of the tokens the item adds to every conversation. */
  tok?: number
  /** Advanced use: 1 or true shows the risk warning before installing. */
  advanced?: number | boolean
  security?: SecurityCheck
  [field: string]: unknown
}

export interface Pack {
  id: string
  mods: string[]
  /** The pack's theme id (a key of the catalog's `themes`). */
  theme?: string
  /** Advanced use pack. */
  advanced?: number | boolean
  [field: string]: unknown
}

/** The catalog as the library reads it: `items`, `packs` and `themes` (the site's `/catalog.json` has more keys). */
export interface Catalog {
  themes?: Record<string, unknown>
  items: CatalogItem[]
  packs: Pack[]
  [field: string]: unknown
}
