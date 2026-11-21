// O controlador de contexto no terminal e no conector MCP: a pasta do usuário e o projeto aberto.
import { homedir } from 'node:os'
import { criarControlador, type Controlador } from '../core/node/controlador/controlador.ts'
import { IAS, type IA } from '../core/controlador/tipos.ts'
import type { Catalog } from '../core/types.ts'
import { UsageError } from './args.ts'

/**
 * Por enquanto não há catálogo embutido: os perfis usam só as palavras e as categorias,
 * e itens instalados não são reconhecidos pelo nome.
 */
const CATALOGO: Catalog | null = null

export function abrirControlador(): Controlador {
  return criarControlador({ home: homedir(), projeto: process.cwd(), catalog: CATALOGO })
}

/** --ia claude | cursor | codex | todas */
export function lerIa(valor: string | undefined): IA | 'todas' | undefined {
  if (valor === undefined) return undefined
  const v = valor.toLowerCase().replace(/^claude-?code$/, 'claude')
  if (v === 'todas' || v === 'all') return 'todas'
  if ((IAS as readonly string[]).includes(v)) return v as IA
  throw new UsageError(`IA desconhecida: ${valor}. Use claude, cursor, codex ou todas.`)
}

/** Os clientes MCP que o controlador atende, pelo nome que mandam no initialize. */
export const CLIENTES_MCP = 'claude-code (Claude Code), cursor (Cursor), codex (Codex)'

/**
 * A IA de um cliente MCP, só pelo nome que ele manda no initialize (claude-code, cursor-vscode, codex-mcp-client).
 * Sem initialize, ou com outro nome, devolve null: o controlador não adivinha a IA e não muda o disco de nenhuma.
 */
export function iaDoCliente(nome: string | undefined): IA | null {
  const n = String(nome || '').toLowerCase()
  if (n.includes('claude-code')) return 'claude'
  if (n.includes('cursor')) return 'cursor'
  if (n.includes('codex')) return 'codex'
  return null
}
