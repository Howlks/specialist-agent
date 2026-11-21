// Servidor MCP pelo stdin/stdout (JSON-RPC, uma mensagem por linha). Erros vão para o stderr.
import { createInterface } from 'node:readline'
import type { IA } from '../../core/controlador/tipos.ts'
import { t } from '../../core/textos.ts'
import { iaDoCliente } from '../controlador.ts'
import { createTools, listaDeFerramentas, podar, type Tools } from './tools.ts'

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

export interface RpcMessage {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown>; clientInfo?: { name?: string } }
}

export interface OpcoesMcp {
  /** Descrições curtas e respostas sem espaços nem campos vazios: menos tokens. */
  compacto?: boolean
  /** Recebe o nome do cliente (claude-code, cursor-vscode, codex-mcp-client) no initialize. */
  cliente?: (nome: string | undefined) => void
}

type RpcReply = { jsonrpc: '2.0'; id: RpcMessage['id']; result?: unknown; error?: { code: number; message: string } }

/** Responde uma mensagem JSON-RPC. Devolve null para notificações. */
export async function handleMessage(msg: RpcMessage, tools: Tools, version: string, opcoes: OpcoesMcp = {}): Promise<RpcReply | null> {
  // Uma linha JSON que não é um objeto (null, número, lista) recebe erro e não derruba o conector.
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }
  const reply = (result: unknown): RpcReply | null => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, result })
  const error = (code: number, message: string): RpcReply | null => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } })
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion
      opcoes.cliente?.(msg.params?.clientInfo?.name)
      return reply({ protocolVersion: asked && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: 'specialist-agent', version } })
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: listaDeFerramentas(!!opcoes.compacto) })
    case 'tools/call': {
      const name = msg.params?.name || ''
      const fn = tools[name]
      if (!fn) return error(-32602, `Unknown tool: ${name}`)
      try {
        const out = await fn(msg.params?.arguments || {})
        const text = opcoes.compacto ? JSON.stringify(podar(out)) : JSON.stringify(out, null, 2)
        return reply({ content: [{ type: 'text', text }], isError: !!(out && out.error) })
      } catch (e) {
        return reply({ content: [{ type: 'text', text: t().mcp.erroConector(e instanceof Error ? e.message : String(e)) }], isError: true })
      }
    }
    default:
      return error(-32601, `Method not found: ${msg.method}`)
  }
}

export async function runMcp(version: string, { compacto = false }: { compacto?: boolean } = {}): Promise<number> {
  let ia: IA | null = null
  const tools = createTools({ ia: () => ia })
  const opcoes: OpcoesMcp = { compacto, cliente: (nome) => (ia = iaDoCliente(nome)) }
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
    void handleMessage(msg, tools, version, opcoes)
      .then((out) => {
        if (out) process.stdout.write(JSON.stringify(out) + '\n')
      })
      .catch((e) => process.stderr.write(`specialist-agent mcp: ${e instanceof Error ? e.message : String(e)}\n`))
  })
  await new Promise((resolve) => rl.on('close', resolve))
  return 0
}
