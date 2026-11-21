// Estimativa do custo de contexto em tokens. Serve para comparar e decidir o que guardar, não para cobrar:
// ~4 caracteres por token, a média de texto em inglês e de código.

import { t } from '../textos.ts'

export const CHARS_POR_TOKEN = 4

export const estimarTokens = (texto: unknown): number => {
  const s = String(texto ?? '')
  return s ? Math.ceil(s.length / CHARS_POR_TOKEN) : 0
}

/** O Claude Code corta descrição e when_to_use de uma skill em 1.536 caracteres na lista. */
export const LIMITE_DESCRICAO_SKILL = 1536

/** Uma linha da lista que a IA vê: "- nome: descrição" (o Codex põe também o caminho). */
export function custoListagem(nome: string, descricao: string, { limite = LIMITE_DESCRICAO_SKILL, extra = '' }: { limite?: number; extra?: string } = {}): number {
  return estimarTokens(`- ${nome}: ${String(descricao || '').slice(0, limite)}${extra ? ' ' + extra : ''}`)
}

export interface FerramentaMcp {
  name: string
  description?: string
  inputSchema?: unknown
}

/** Uma ferramenta MCP carregada inteira: nome, descrição e o esquema dos parâmetros. */
export const custoFerramenta = (t: FerramentaMcp): number => estimarTokens(JSON.stringify({ name: t.name, description: t.description || '', input_schema: t.inputSchema || {} }))

export const custoMcpCheio = (ferramentas: readonly FerramentaMcp[]): number => ferramentas.reduce((s, t) => s + custoFerramenta(t), 0)

/** Com a busca de ferramentas do Claude Code (o padrão), só os nomes ficam no contexto. */
export const custoMcpNomes = (servidor: string, ferramentas: readonly FerramentaMcp[]): number =>
  ferramentas.reduce((s, t) => s + estimarTokens(`mcp__${servidor}__${t.name}`) + 1, 0)

/** Conector ainda não medido: uma média (10 ferramentas de ~150 tokens). "contexto --medir" troca pelo valor real. */
export const MCP_SEM_MEDIDA = { ferramentas: 10, porFerramenta: 150, porNome: 8 }

/** 1234 → "1,2 mil" (pt) ou "1.2k" (en); 950 → "950". */
export function formatarTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  const { mil, decimal } = t().tokens
  const k = n / 1000
  return (k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, '').replace('.', decimal)) + mil
}
