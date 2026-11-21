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
  [campo: string]: unknown
}

export interface CatalogItem {
  id: string
  cats?: string[]
  i: InstallSpec
  detect?: { skills?: string[] }
  [campo: string]: unknown
}

export interface Pack {
  id: string
  mods: string[]
  tema?: string
  [campo: string]: unknown
}

export interface Catalog {
  temas?: Record<string, unknown>
  itens: CatalogItem[]
  pacotes: Pack[]
  [campo: string]: unknown
}
