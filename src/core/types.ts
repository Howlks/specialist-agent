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

/** The security check of a catalog item: the level found, and the curation's review, which wins. */
export interface SecurityCheck {
  nivel?: string
  revisado?: { nivel?: string; [field: string]: unknown }
  [field: string]: unknown
}

export interface CatalogItem {
  id: string
  /** The item's display name. */
  name?: string
  cats?: string[]
  i: InstallSpec
  detect?: { skills?: string[] }
  /** Catalog ids the item needs installed too. */
  deps?: string[]
  /** The build's estimate of the tokens the item adds to every conversation. */
  tok?: number
  /** Advanced use: 1 or true shows the risk warning before installing. */
  avancado?: number | boolean
  seg?: SecurityCheck
  [field: string]: unknown
}

export interface Pack {
  id: string
  mods: string[]
  tema?: string
  /** Advanced use pack. */
  avancado?: number | boolean
  [field: string]: unknown
}

export interface Catalog {
  temas?: Record<string, unknown>
  itens: CatalogItem[]
  pacotes: Pack[]
  [field: string]: unknown
}
