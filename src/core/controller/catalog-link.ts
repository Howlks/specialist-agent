// Links an installed item (skill, plugin, server) to the catalog item, to inherit categories and theme.
// It links only when the name points to a single item: better not to recognize than to recognize wrong.
import type { Catalog } from '../types.ts'

export interface CatalogTag {
  id: string
  cats: string[]
  themes: string[]
}

export type CatalogLinker = (name: string) => CatalogTag | null

/** The server name in "claude mcp add [options] NAME ...". Null without one, also when `--` comes before any name. */
export function mcpName(cmd: string): string | null {
  const t = cmd.split(/\s+/)
  const i = t.findIndex((x, n) => x === 'add' && t[n - 1] === 'mcp')
  if (i < 0) return null
  const withValue = new Set(['--scope', '-s', '--transport', '-t', '-e', '--env', '--header', '-H'])
  for (let n = i + 1; n < t.length; n++) {
    const w = t[n]!
    if (w === '--') return null
    if (withValue.has(w)) n++
    else if (!w.startsWith('-')) return w
  }
  return null
}

export function createCatalogLinker(catalog: Catalog | null | undefined): CatalogLinker {
  if (!catalog) return () => null
  // A catalog of another shape (an older one without `items`) links nothing.
  const items = Array.isArray(catalog.items) ? catalog.items : []
  const packs = Array.isArray(catalog.packs) ? catalog.packs : []
  const names = new Map<string, Set<string>>()
  const add = (k: string | null | undefined, id: string) => {
    if (!k) return
    const key = k.toLowerCase()
    if (!names.has(key)) names.set(key, new Set())
    names.get(key)!.add(id)
  }
  for (const m of items) {
    add(m.id, m.id)
    const i = m.i || ({} as Catalog['items'][number]['i'])
    if (i.t === 'skilldir') add(i.dir, m.id)
    const detect = m.detect as { skills?: string[] } | undefined
    for (const s of detect?.skills || []) add(s, m.id)
    for (const c of [...(i.t === 'cmd' ? i.c || [] : []), i.msg || '', i.win || '', i.mac || '']) {
      const plugin = /plugin install\s+([\w.-]+)@[\w.-]+/.exec(c)
      if (plugin) add(plugin[1], m.id)
      if (/\bmcp add\b/.test(c)) add(mcpName(c), m.id)
    }
  }
  const byId = new Map(items.map((m) => [m.id, m]))
  const themes = new Map<string, Set<string>>()
  for (const p of packs) for (const id of Array.isArray(p.mods) ? p.mods : []) if (p.theme) themes.set(id, new Set([...(themes.get(id) || []), p.theme]))
  return (name) => {
    const k = String(name || '').toLowerCase()
    const ids = names.get(k) || names.get(k.split('@')[0] || '')
    if (!ids || ids.size !== 1) return null
    const id = [...ids][0]!
    const m = byId.get(id)!
    return { id, cats: [...(m.cats || [])], themes: [...(themes.get(id) || [])] }
  }
}
