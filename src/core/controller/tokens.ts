// Estimate of the context cost in tokens. It is for comparing and deciding what to store, not for billing:
// ~4 characters per token, the average of English text and code.

import { t } from '../texts.ts'

export const CHARS_PER_TOKEN = 4

export const estimateTokens = (text: unknown): number => {
  const s = String(text ?? '')
  return s ? Math.ceil(s.length / CHARS_PER_TOKEN) : 0
}

/** Claude Code cuts a skill's description and when_to_use at 1,536 characters in the list. */
export const SKILL_DESCRIPTION_LIMIT = 1536

/** One line of the list the AI sees: "- name: description" (Codex adds the path too). */
export function listingCost(name: string, description: string, { limit = SKILL_DESCRIPTION_LIMIT, extra = '' }: { limit?: number; extra?: string } = {}): number {
  return estimateTokens(`- ${name}: ${String(description || '').slice(0, limit)}${extra ? ' ' + extra : ''}`)
}

export interface McpTool {
  name: string
  description?: string
  inputSchema?: unknown
}

/** An MCP tool loaded in full: name, description and the parameter schema. */
export const toolCost = (tool: McpTool): number => estimateTokens(JSON.stringify({ name: tool.name, description: tool.description || '', input_schema: tool.inputSchema || {} }))

export const fullMcpCost = (tools: readonly McpTool[]): number => tools.reduce((s, x) => s + toolCost(x), 0)

/** With Claude Code tool search (the default), only the names stay in the context. */
export const mcpNamesCost = (server: string, tools: readonly McpTool[]): number => tools.reduce((s, x) => s + estimateTokens(`mcp__${server}__${x.name}`) + 1, 0)

/** Server not measured yet: an average (10 tools of ~150 tokens). "context --measure" replaces it with the real value. */
export const UNMEASURED_MCP = { tools: 10, perTool: 150, perName: 8 }

/** 1234 → "1,2 mil" (pt) or "1.2k" (en); 950 → "950". */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  const { thousand, decimal } = t().tokens
  const k = n / 1000
  return (k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, '').replace('.', decimal)) + thousand
}
