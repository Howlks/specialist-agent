// The MCP servers a Claude Code plugin declares: the `.mcp.json` at its root, with or without the `mcpServers` key,
// and the `mcpServers` of its manifest (plugin.json or the marketplace entry), which can be an object, a path or a
// list of both.
import { isAbsolute, relative, resolve } from 'node:path'
import type { McpConfig } from './adapter.ts'
import { readJson } from './files.ts'

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const inlineServers = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => isObj(v))) as Record<string, McpConfig>

/** The servers of an MCP file: the ones in `mcpServers`; without the key, the top-level ones with `command`, `url` or `type`. */
export function serversOfMcpFile(json: unknown): Record<string, McpConfig> {
  if (!isObj(json)) return {}
  if (isObj(json.mcpServers)) return inlineServers(json.mcpServers)
  return Object.fromEntries(Object.entries(json).filter(([, v]) => isObj(v) && ('command' in v || 'url' in v || 'type' in v))) as Record<string, McpConfig>
}

/** A path relative to the plugin folder, as Claude Code asks. An absolute path, or one out of the folder, is not read. */
function insidePlugin(root: string, path: string): string | null {
  const c = path.replace(/\$\{CLAUDE_PLUGIN_ROOT\}[\\/]?/g, './')
  if (isAbsolute(c)) return null
  const target = resolve(root, c)
  const r = relative(resolve(root), target)
  return r && !r.startsWith('..') && !isAbsolute(r) ? target : null
}

/** Every server of the plugin at `root`: `.mcp.json` plus what `declared` (the manifest's `mcpServers`) brings. */
export function pluginServers(root: string, declared?: unknown): Record<string, McpConfig> {
  const out = { ...serversOfMcpFile(readJson<unknown>(resolve(root, '.mcp.json'), null)) }
  for (const d of Array.isArray(declared) ? declared : [declared]) {
    if (typeof d === 'string') {
      const f = insidePlugin(root, d)
      if (f) Object.assign(out, serversOfMcpFile(readJson<unknown>(f, null)))
    } else if (isObj(d)) Object.assign(out, isObj(d.mcpServers) ? serversOfMcpFile(d) : inlineServers(d))
  }
  return out
}
