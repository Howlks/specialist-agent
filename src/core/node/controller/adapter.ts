// The interface of each AI and the readings they share: skill folders, .md files with
// front matter and MCP servers in JSON. A new adapter only needs to list what it loads, say how to turn each item off
// and where the router lives.
import { createHash } from 'node:crypto'
import { basename, join, relative } from 'node:path'
import type { OS } from '../../types.ts'
import { serverDescription } from '../../controller/mcp-description.ts'
import { asText, firstLine, parseFrontmatter } from '../../controller/frontmatter.ts'
import { MANAGER_ROUTER_NAME, MANAGER_SERVER_NAME, ROUTER_NAME, SERVER_ARGS, SERVER_NAME } from '../../controller/router.ts'
import { UNMEASURED_MCP, estimateTokens, fullMcpCost, listingCost, mcpNamesCost } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { itemId, type Ai, type ContextItem, type ItemKind, type Lever, type Scope } from '../../controller/types.ts'
import { exists, listFiles, listFolders, readText } from './files.ts'
import type { Measurements } from './store-format.ts'

export type { Measurements }
export { itemId }

export type Env = Record<string, string | undefined>

export interface Environment {
  home: string
  /** The open project's folder (cwd), or null. */
  project: string | null
  env: Env
  os: OS
}

/** An MCP server's configuration, as the AIs keep it. */
export interface McpConfig {
  type?: string
  command?: string
  args?: string[]
  url?: string
  env?: Record<string, string>
  alwaysLoad?: boolean
  enabled?: boolean
  [k: string]: unknown
}

/** Fingerprint of the configuration (command, arguments and address; never the environment variables). */
export const fingerprint = (c: McpConfig) => createHash('sha256').update(JSON.stringify([c.command || '', c.args || [], c.url || ''])).digest('hex').slice(0, 16)

/** How a server is started besides its configuration: the Claude Code plugin folder and the folder it runs in. */
export interface Launch {
  /** The folder of the Claude Code plugin that declares it: `${CLAUDE_PLUGIN_ROOT}` becomes it. */
  pluginRoot?: string
  /** The folder it runs in (a project server: the project folder). */
  cwd?: string
}

const PLUGIN_ROOT = /\$\{CLAUDE_PLUGIN_ROOT\}/g

/** The configuration with `${CLAUDE_PLUGIN_ROOT}` replaced by the plugin folder, as Claude Code starts it. */
export function withPluginRoot(c: McpConfig, root?: string): McpConfig {
  if (!root) return c
  const put = (s: string) => s.replace(PLUGIN_ROOT, () => root)
  return {
    ...c,
    ...(typeof c.command === 'string' ? { command: put(c.command) } : {}),
    ...(Array.isArray(c.args) ? { args: c.args.map((a) => put(String(a))) } : {}),
    ...(c.env && typeof c.env === 'object' ? { env: Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, put(String(v))])) } : {}),
  }
}

/**
 * The key of a server's measurement in mcp-measurements.json. A user server: the fingerprint of its configuration (the key
 * the manager also uses). A plugin or project server: the fingerprint of the configuration as started
 * (`${CLAUDE_PLUGIN_ROOT}` replaced) plus the plugin folder and the folder it runs in, so two plugins with the same
 * `node ${CLAUDE_PLUGIN_ROOT}/server.js`, or two projects with the same `node server.js`, are measured apart.
 */
export function measurementKey(c: McpConfig, launch: Launch = {}): string {
  if (!launch.pluginRoot && !launch.cwd) return fingerprint(c)
  const r = withPluginRoot(c, launch.pluginRoot)
  return createHash('sha256')
    .update(JSON.stringify([r.command || '', r.args || [], r.url || '', launch.pluginRoot || '', launch.cwd || '']))
    .digest('hex')
    .slice(0, 16)
}

export interface RouterPlan {
  /** The router's skill or rule file. */
  file: string
  text: string
  /** The AI already sees a router (for example, Cursor reads ~/.claude/skills): no other one is created. */
  alreadyVisible: boolean
  /** The connector registration, if it is not on in this AI yet. */
  server: { lever: Lever; value: McpConfig } | null
  /** The registration the controller makes today in this AI (on Windows, `cmd /c npx`), whether the connector is on or not. */
  registration: { lever: Lever; value: McpConfig }
}

/** The controller's connector command: on Windows the clients need `cmd /c` to run npx. */
export const serverCommand = (os: OS): { command: string; args: string[] } => (os === 'win' ? { command: 'cmd', args: ['/c', 'npx', ...SERVER_ARGS] } : { command: 'npx', args: [...SERVER_ARGS] })

/** An MCP server the AI sees, for measuring. */
export interface ServerEntry {
  name: string
  /** The configuration as written; in an AI with its own shape (`table-adapter.ts`), with `command`, `args`, `env` and `url` filled in. */
  config: McpConfig
  /** Where it is registered: the user's files (default) or the open project's. */
  scope?: Scope
  /** The configuration file it is written in (for a plugin's server, the plugin folder). */
  file?: string
  /** The Claude Code plugin that declares it, and its folder (`${CLAUDE_PLUGIN_ROOT}`). */
  plugin?: { id: string; root: string }
  /** How it is started (plugin folder, working folder); with the configuration, it keys the measurement (`measurementKey`). */
  launch?: Launch
  /** false: the person turned it off (or did not approve it yet, or its plugin is off). Absent counts as on. */
  enabled?: boolean
  /**
   * false: it comes from the project's own files and the person never approved it (Cursor's `.cursor/mcp.json`, the
   * `.codex/config.toml` of a project Codex does not trust). `measure` does not start it without `trustProject`.
   */
  trusted?: boolean
}

export interface Adapter {
  ai: Ai
  name: string
  /** The AI's configuration folder (~/.claude, ~/.cursor, ~/.codex). */
  folder: string
  present(): boolean
  /** Everything this AI loads, on or not. */
  inventory(measurements: Measurements): ContextItem[]
  /** The user's MCP servers (the AI's user configuration only), on or not. */
  servers(): ServerEntry[]
  /** Every MCP server the AI sees, for measuring: the user's, then the open project's and the plugins', on or not. Without it, `servers()`. */
  allServers?(): ServerEntry[]
  router(options?: { project?: boolean }): RouterPlan
  /** Where a new user server goes. Without it: `mcpServers` of Claude Code or Cursor, `mcp_servers` of Codex. */
  serverLever?(name: string): Lever
  /** Every place a user server of that name may be in, when the AI reads more than one. Without it: only `serverLever`. */
  serverLevers?(name: string): Lever[]
  /** A server in this AI's own shape, from the common one (`command` and `args`, or `url`; `type: 'sse'` for the old transport). Without it: as is. */
  serverValue?(config: McpConfig): Record<string, unknown>
  /** The common shape of a server written in this AI's own (the way back of `serverValue`). Without it: as is. */
  serverConfig?(value: Record<string, unknown>): McpConfig
  /** Whether only the tool names of a server with this configuration enter the context (Claude Code's tool search). Without it: never. */
  namesOnly?(config: McpConfig): boolean
  /**
   * The folders items of that kind live in: the user's, or the open project's. The first one is where a new item goes.
   * Without it, the user's are `skills`, `agents`, `commands` and `rules` of `folder`, and ~/.agents/skills.
   */
  itemFolders?(kind: ItemKind, scope?: Scope): string[]
}

/** A server is off by its own configuration: `enabled = false` (Codex) or `disabled: true`. */
export const offInConfig = (c: McpConfig) => c.enabled === false || c.disabled === true

/**
 * The controller's own router and connector never go to the library, and neither do the manager's.
 */
export const isProtected = (kind: ItemKind, name: string) =>
  ((kind === 'skill' || kind === 'rule') && (name === ROUTER_NAME || name === MANAGER_ROUTER_NAME)) ||
  ((kind === 'mcp' || kind === 'plugin') && [SERVER_NAME, MANAGER_SERVER_NAME].includes(kind === 'plugin' ? name.split('@')[0]! : name))

export interface SkillsOptions {
  ai: Ai
  scope: Scope
  /** Can go to the library (a folder that belongs to this AI). */
  manageable: boolean
  reason?: string
  /** Cost of each skill in the list (Codex also shows the path). */
  cost?: (name: string, description: string, file: string) => number
  /** Skill turned off by the AI's configuration (skillOverrides, skills.config): cost 0 and enabled = false. */
  disabled?: (name: string, file: string) => boolean
  /** Skill that shows only its name (skillOverrides name-only). */
  nameOnly?: (name: string) => boolean
}

/** Skills in a folder: each subfolder with a SKILL.md. */
export function skillsIn(dir: string, op: SkillsOptions): ContextItem[] {
  return listFolders(dir).flatMap((folder) => {
    const file = join(dir, folder, 'SKILL.md')
    const text = readText(file)
    if (text === null) return []
    const { fields, body } = parseFrontmatter(text)
    const name = asText(fields.name) || folder
    const description = [asText(fields.description) || firstLine(body), asText(fields.when_to_use)].filter(Boolean).join(' ')
    const manual = fields['disable-model-invocation'] === true
    const disabled = !!op.disabled?.(name, file)
    const cost = op.cost ? op.cost(name, description, file) : listingCost(name, description)
    const whenOn = manual ? 0 : op.nameOnly?.(name) ? estimateTokens(`- ${name}`) : cost
    const prot = isProtected('skill', name)
    return [
      {
        id: itemId(op.ai, 'skill', folder, op.scope),
        ai: op.ai,
        kind: 'skill' as const,
        name,
        description,
        scope: op.scope,
        path: join(dir, folder),
        enabled: !disabled,
        tokens: disabled ? 0 : whenOn,
        cost: whenOn,
        tags: [],
        manageable: op.manageable && !prot,
        reason: prot ? t().reason.router : op.reason,
        lever: { mode: 'file' as const, path: join(dir, folder) },
        instructionsFile: file,
      },
    ]
  })
}

export interface MarkdownOptions {
  ai: Ai
  kind: 'agent' | 'command' | 'rule'
  scope: Scope
  manageable: boolean
  reason?: string
  ext?: string
  /** Cost and whether it loads, from the front matter and the body. */
  cost?: (name: string, description: string, fields: Record<string, unknown>, body: string) => number
}

/** Agents, commands and rules: .md (or .mdc) files with front matter, also in subfolders. */
export function markdownsIn(dir: string, op: MarkdownOptions): ContextItem[] {
  return listFiles(dir, op.ext || '.md').flatMap((file) => {
    const text = readText(file)
    if (text === null) return []
    const { fields, body } = parseFrontmatter(text)
    const rel = relative(dir, file).replace(/\\/g, '/').replace(/\.mdc?$/i, '')
    const name = op.kind === 'agent' ? asText(fields.name) || basename(rel) : rel.replace(/\//g, ':')
    const description = asText(fields.description) || (op.kind === 'rule' ? '' : firstLine(body))
    const tokens = op.cost ? op.cost(name, description, fields, body) : fields['disable-model-invocation'] === true ? 0 : listingCost(name, description)
    const prot = isProtected(op.kind, name)
    return [
      {
        id: itemId(op.ai, op.kind, rel.replace(/\//g, ':'), op.scope),
        ai: op.ai,
        kind: op.kind,
        name,
        description,
        scope: op.scope,
        path: file,
        enabled: true,
        tokens,
        tags: [],
        manageable: op.manageable && !prot,
        reason: prot ? t().reason.router : op.reason,
        lever: { mode: 'file' as const, path: file },
        instructionsFile: file,
      },
    ]
  })
}

/** The text cut to its first `limit` UTF-8 bytes, without splitting a character. */
export function firstBytes(text: string, limit: number): string {
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= limit) return text
  let n = Math.max(0, Math.floor(limit))
  // A continuation byte (10xxxxxx) at the cut: back to the start of that character.
  while (n > 0 && (buf[n]! & 0xc0) === 0x80) n--
  return buf.subarray(0, n).toString('utf8')
}

/**
 * Instructions that load whole (CLAUDE.md, AGENTS.md), up to `limit` UTF-8 bytes. `name` (default: the file name) is
 * the item's name; a path in it ("sub/AGENTS.md") becomes ":" in the id.
 */
export function instructionsIn(ai: Ai, file: string, scope: Scope, limit = Infinity, name = basename(file)): ContextItem[] {
  const text = readText(file)
  if (text === null || !text.trim()) return []
  return [
    {
      id: itemId(ai, 'instructions', name.replace(/\//g, ':'), scope),
      ai,
      kind: 'instructions',
      name,
      description: firstLine(text).slice(0, 120),
      scope,
      path: file,
      enabled: true,
      tokens: estimateTokens(limit === Infinity ? text : firstBytes(text, limit)),
      tags: [],
      manageable: false,
      reason: t().reason.instructions,
    },
  ]
}

export interface McpOptions {
  ai: Ai
  scope: Scope
  file: string
  manageable: boolean
  reason?: string
  /** Only the tool names enter the context (Claude Code tool search). */
  namesOnly?: (name: string, c: McpConfig) => boolean
  disabled?: (name: string, c: McpConfig) => boolean
  lever?: (name: string) => Lever
  /** How the AI starts it (plugin folder, working folder): picks its measurement (`measurementKey`). */
  launch?: Launch
}

/** An MCP server with the cost of its tools (measured, or the average when not measured yet). */
export function mcpItem(name: string, c: McpConfig, op: McpOptions, measurements: Measurements): ContextItem {
  const measured = measurements[measurementKey(c, op.launch)]
  const tools = measured?.tools
  // The server's instructions text enters the context with or without tool search.
  const instructions = estimateTokens(measured?.instructions)
  const full = tools ? fullMcpCost(tools) + instructions : UNMEASURED_MCP.tools * UNMEASURED_MCP.perTool
  const names = tools ? mcpNamesCost(name, tools) + instructions : UNMEASURED_MCP.tools * UNMEASURED_MCP.perName
  const disabled = !!op.disabled?.(name, c) || offInConfig(c)
  const prot = isProtected('mcp', name)
  return {
    id: itemId(op.ai, 'mcp', name, op.scope),
    ai: op.ai,
    kind: 'mcp',
    name,
    // Only what identifies the server: arguments and address may carry secrets.
    description: serverDescription(c),
    scope: op.scope,
    path: op.file,
    enabled: !disabled,
    tokens: disabled ? 0 : op.namesOnly?.(name, c) ? names : full,
    cost: op.namesOnly?.(name, c) ? names : full,
    fullTokens: full,
    estimated: !tools,
    tools: tools?.map((x) => x.name),
    tags: [],
    manageable: op.manageable && !prot,
    reason: prot ? t().reason.connector : op.reason,
    lever: op.lever ? op.lever(name) : { mode: 'json', file: op.file, key: ['mcpServers', name] },
  }
}

/** Servers of a JSON file with "mcpServers" (Claude Code and Cursor). */
export function mcpItemsFromJson(servers: Record<string, McpConfig> | undefined | null, op: McpOptions, measurements: Measurements): ContextItem[] {
  return Object.entries(servers || {})
    .filter(([, c]) => c && typeof c === 'object')
    .map(([name, c]) => mcpItem(name, c, op, measurements))
}

/** A router skill already exists in one of these folders. */
export const routerIn = (folders: readonly string[]) => folders.some((p) => exists(join(p, ROUTER_NAME, 'SKILL.md')))
