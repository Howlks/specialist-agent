// Liga um item instalado (skill, plugin, conector) ao item do catálogo, para herdar categorias e tema.
// Só liga quando o nome aponta para um item só: melhor não reconhecer do que reconhecer errado.
import type { Catalog } from '../types.ts'

export interface EtiquetaCatalogo {
  id: string
  cats: string[]
  temas: string[]
}

export type LigarAoCatalogo = (nome: string) => EtiquetaCatalogo | null

/** Nome do conector em "claude mcp add [opções] NOME ...". */
function nomeMcp(cmd: string): string | null {
  const t = cmd.split(/\s+/)
  const i = t.findIndex((x, n) => x === 'add' && t[n - 1] === 'mcp')
  if (i < 0) return null
  const comValor = new Set(['--scope', '-s', '--transport', '-t', '-e', '--env', '--header', '-H'])
  for (let n = i + 1; n < t.length; n++) {
    const w = t[n]!
    if (w === '--') return null
    if (comValor.has(w)) n++
    else if (!w.startsWith('-')) return w
  }
  return null
}

export function criarLigacao(catalog: Catalog | null | undefined): LigarAoCatalogo {
  if (!catalog) return () => null
  const nomes = new Map<string, Set<string>>()
  const add = (k: string | null | undefined, id: string) => {
    if (!k) return
    const key = k.toLowerCase()
    if (!nomes.has(key)) nomes.set(key, new Set())
    nomes.get(key)!.add(id)
  }
  for (const m of catalog.itens) {
    add(m.id, m.id)
    const i = m.i || ({} as Catalog['itens'][number]['i'])
    if (i.t === 'skilldir') add(i.dir, m.id)
    const detect = m.detect as { skills?: string[] } | undefined
    for (const s of detect?.skills || []) add(s, m.id)
    for (const c of [...(i.t === 'cmd' ? i.c || [] : []), i.msg || '', i.win || '', i.mac || '']) {
      const plugin = /plugin install\s+([\w.-]+)@[\w.-]+/.exec(c)
      if (plugin) add(plugin[1], m.id)
      if (/\bmcp add\b/.test(c)) add(nomeMcp(c), m.id)
    }
  }
  const byId = new Map(catalog.itens.map((m) => [m.id, m]))
  const temas = new Map<string, Set<string>>()
  for (const p of catalog.pacotes) for (const id of p.mods) if (p.tema) temas.set(id, new Set([...(temas.get(id) || []), p.tema]))
  return (nome) => {
    const k = String(nome || '').toLowerCase()
    const ids = nomes.get(k) || nomes.get(k.split('@')[0] || '')
    if (!ids || ids.size !== 1) return null
    const id = [...ids][0]!
    const m = byId.get(id)!
    return { id, cats: [...(m.cats || [])], temas: [...(temas.get(id) || [])] }
  }
}
