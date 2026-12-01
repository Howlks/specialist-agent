// MCP server over stdin/stdout (JSON-RPC, one message per line). Errors go to stderr.
import { createInterface } from 'node:readline'
import type { Ai } from '../../core/controller/types.ts'
import { SERVER_NAME } from '../../core/controller/router.ts'
import { t } from '../../core/texts.ts'
import { aiOfClient } from '../controller.ts'
import { createTools, prune, toolList, type Tools } from './tools.ts'

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

export interface RpcMessage {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown>; clientInfo?: { name?: string } }
}

export interface McpServerOptions {
  /** Short descriptions and answers without spaces or empty fields: fewer tokens. */
  compact?: boolean
  /** Receives the client name (claude-code, cursor-vscode, codex-mcp-client) on initialize. */
  client?: (name: string | undefined) => void
}

type RpcReply = { jsonrpc: '2.0'; id: RpcMessage['id']; result?: unknown; error?: { code: number; message: string } }

/** Answers one JSON-RPC message. Returns null for notifications. */
export async function handleMessage(msg: RpcMessage, tools: Tools, version: string, options: McpServerOptions = {}): Promise<RpcReply | null> {
  // A JSON line that is not an object (null, number, list) gets an error and does not bring the connector down.
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }
  const reply = (result: unknown): RpcReply | null => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, result })
  const error = (code: number, message: string): RpcReply | null => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } })
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion
      options.client?.(msg.params?.clientInfo?.name)
      return reply({ protocolVersion: asked && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version } })
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: toolList(!!options.compact) })
    case 'tools/call': {
      const name = msg.params?.name || ''
      const fn = tools[name]
      if (!fn) return error(-32602, `Unknown tool: ${name}`)
      try {
        const out = await fn(msg.params?.arguments || {})
        const text = options.compact ? JSON.stringify(prune(out)) : JSON.stringify(out, null, 2)
        return reply({ content: [{ type: 'text', text }], isError: !!(out && out.error) })
      } catch (e) {
        return reply({ content: [{ type: 'text', text: t().mcp.serverError(e instanceof Error ? e.message : String(e)) }], isError: true })
      }
    }
    default:
      return error(-32601, `Method not found: ${msg.method}`)
  }
}

export async function runMcp(version: string, { compact = false }: { compact?: boolean } = {}): Promise<number> {
  let ai: Ai | null = null
  const tools = createTools({ ai: () => ai })
  const options: McpServerOptions = { compact, client: (name) => (ai = aiOfClient(name)) }
  const rl = createInterface({ input: process.stdin })
  rl.on('line', (line) => {
    if (!line.trim()) return
    let msg: RpcMessage
    try {
      msg = JSON.parse(line) as RpcMessage
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n')
      return
    }
    void handleMessage(msg, tools, version, options)
      .then((out) => {
        if (out) process.stdout.write(JSON.stringify(out) + '\n')
      })
      .catch((e) => process.stderr.write(`${SERVER_NAME} mcp: ${e instanceof Error ? e.message : String(e)}\n`))
  })
  await new Promise((resolve) => rl.on('close', resolve))
  return 0
}
