// Claude Code: skills, agents and commands in ~/.claude, plugins (installed_plugins.json and enabledPlugins),
// MCP servers in ~/.claude.json (user and local) and .mcp.json (project), and CLAUDE.md.
// CLAUDE_CONFIG_DIR changes the folder, as in Claude Code itself.
import { join } from 'node:path'
import { asText, firstLine, parseFrontmatter } from '../../controller/frontmatter.ts'
import { ROUTER_NAME, SERVER_NAME, routerSkill } from '../../controller/router.ts'
import { listingCost } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { KIND_SEGMENT, type ContextItem, type PluginPart } from '../../controller/types.ts'
import { type Adapter, type Environment, type McpConfig, type Measurements, type ServerEntry, instructionsIn, isProtected, itemId, markdownsIn, mcpItem, mcpItemsFromJson, offInConfig, routerIn, serverCommand, skillsIn } from './adapter.ts'
import { exists, listFiles, listFolders, readJson, readText } from './files.ts'
import { pluginServers } from './plugin-servers.ts'

/** The keys with which Claude Code approves the servers of a project's .mcp.json (settings and the ~/.claude.json project entry). */
interface McpJsonApproval {
  enableAllProjectMcpServers?: boolean
  enabledMcpjsonServers?: string[]
  disabledMcpjsonServers?: string[]
}

interface ClaudeJson {
  mcpServers?: Record<string, McpConfig>
  projects?: Record<string, { mcpServers?: Record<string, McpConfig>; disabledMcpServers?: string[] } & McpJsonApproval>
}

interface Settings extends McpJsonApproval {
  enabledPlugins?: Record<string, boolean>
  skillOverrides?: Record<string, string>
  env?: Record<string, string>
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/**
 * Claude Code loads a server of the project's .mcp.json only once approved: enableAllProjectMcpServers, or its name in
 * enabledMcpjsonServers, and not in disabledMcpjsonServers (any of the settings files or the project entry of
 * ~/.claude.json). Not approved yet: 'pending'.
 */
function mcpJsonState(sources: readonly McpJsonApproval[]): (name: string) => 'on' | 'off' | 'pending' {
  const all = sources.some((s) => s.enableAllProjectMcpServers === true)
  const on = new Set(sources.flatMap((s) => names(s.enabledMcpjsonServers)))
  const off = new Set(sources.flatMap((s) => names(s.disabledMcpjsonServers)))
  return (name) => (off.has(name) ? 'off' : all || on.has(name) ? 'on' : 'pending')
}

interface PluginRecord {
  scope?: string
  installPath?: string
  version?: string
  projectPath?: string
  /** The commit Claude Code installed the plugin from. */
  gitCommitSha?: string
}

/** A full commit, lowercased; anything else is undefined. */
const fullCommit = (v: unknown): string | undefined => (typeof v === 'string' && /^[0-9a-f]{40}$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined)

export function claudePaths(env: Environment) {
  const custom = env.env.CLAUDE_CONFIG_DIR
  const dir = custom || join(env.home, '.claude')
  return {
    dir,
    json: custom ? join(custom, '.claude.json') : join(env.home, '.claude.json'),
    settings: join(dir, 'settings.json'),
    skills: join(dir, 'skills'),
    agents: join(dir, 'agents'),
    commands: join(dir, 'commands'),
    plugins: join(dir, 'plugins', 'installed_plugins.json'),
    marketplaces: join(dir, 'plugins', 'known_marketplaces.json'),
  }
}

// On Windows the project shows up in ~/.claude.json with forward slashes.
const projectKey = (p: string) => p.replace(/\\/g, '/')

const projectSettingsOf = (proj: string | null): Settings[] =>
  proj ? [readJson<Settings>(join(proj, '.claude', 'settings.json'), {}), readJson<Settings>(join(proj, '.claude', 'settings.local.json'), {})] : []

/** An installed Claude Code plugin as Claude Code sees it in the environment's project. */
export interface ClaudePluginRecord {
  id: string
  /** The plugin folder. */
  root: string
  /** Of the user (or of the open project). */
  user: boolean
  enabled: boolean
  /** The commit it was installed from, when known. */
  commit?: string
}

/**
 * The installed plugins Claude Code sees here: the user ones and the project ones of the open project (another
 * project's are left out). A user plugin is on unless `false` in enabledPlugins (user or project settings); a project
 * plugin only with `true`.
 */
export function claudePluginRecords(env: Environment): ClaudePluginRecord[] {
  const p = claudePaths(env)
  const proj = env.project
  const installed = readJson<{ plugins?: Record<string, PluginRecord | PluginRecord[]> }>(p.plugins, {}).plugins || {}
  const enabledPlugins = readJson<Settings>(p.settings, {}).enabledPlugins || {}
  const inProject = Object.assign({}, ...projectSettingsOf(proj).map((s) => s.enabledPlugins || {})) as Record<string, boolean>
  const out: ClaudePluginRecord[] = []
  for (const [id, records] of Object.entries(installed)) {
    for (const r of Array.isArray(records) ? records : [records]) {
      if (!r || !r.installPath) continue
      const user = (r.scope || 'user') === 'user'
      if (!user && (!proj || projectKey(r.projectPath || '') !== projectKey(proj))) continue
      const enabled = user ? enabledPlugins[id] !== false && inProject[id] !== false : inProject[id] === true || enabledPlugins[id] === true
      const commit = fullCommit(r.gitCommitSha)
      out.push({ id, root: r.installPath, user, enabled, ...(commit ? { commit } : {}) })
    }
  }
  return out
}

export function createClaudeAdapter(env: Environment): Adapter {
  const p = claudePaths(env)
  const proj = env.project
  const projectSettings = (): Settings[] => projectSettingsOf(proj)

  function overrides(): Record<string, string> {
    return Object.assign({}, readJson<Settings>(p.settings, {}).skillOverrides, ...projectSettings().map((s) => s.skillOverrides || {}))
  }

  /** Tool search on (the default): only the MCP tool names enter the context. */
  function toolSearch(): boolean {
    const v = env.env.ENABLE_TOOL_SEARCH ?? readJson<Settings>(p.settings, {}).env?.ENABLE_TOOL_SEARCH
    // "auto" loads everything while it fits in 10% of the context: it counts as loaded in full.
    return v === undefined || v === '' || v === 'true' || v === '1'
  }

  function pluginParts(pluginName: string, root: string): PluginPart[] {
    const short = pluginName.split('@')[0]!
    const out: PluginPart[] = []
    for (const s of listFolders(join(root, 'skills'))) {
      const file = join(root, 'skills', s, 'SKILL.md')
      const text = readText(file)
      if (text === null) continue
      const { fields, body } = parseFrontmatter(text)
      if (fields['disable-model-invocation'] === true) continue
      out.push({ id: `claude:skill:${short}:${s}`, kind: 'skill', name: `${short}:${asText(fields.name) || s}`, description: asText(fields.description) || firstLine(body), file })
    }
    for (const [sub, kind] of [['agents', 'agent'], ['commands', 'command']] as const) {
      for (const file of listFiles(join(root, sub), '.md')) {
        const { fields, body } = parseFrontmatter(readText(file) || '')
        if (fields['disable-model-invocation'] === true) continue
        const name = (asText(fields.name) || file.slice(join(root, sub).length + 1).replace(/\\/g, '/').replace(/\.md$/, '')).replace(/\//g, ':')
        out.push({ id: `claude:${KIND_SEGMENT[kind]}:${short}:${name}`, kind, name: `${short}:${name}`, description: asText(fields.description) || firstLine(body), file })
      }
    }
    return out
  }

  /**
   * The plugin's entry in its marketplace (`<name>@<marketplace>`: known_marketplaces.json gives the folder, and its
   * .claude-plugin/marketplace.json lists the plugins). It can declare mcpServers of its own (strict: false). Null if
   * any of it is missing.
   */
  function marketplaceEntry(id: string, known: Record<string, { installLocation?: unknown }>): Record<string, unknown> | null {
    const at = id.lastIndexOf('@')
    if (at <= 0) return null
    const folder = known[id.slice(at + 1)]?.installLocation
    if (typeof folder !== 'string' || !folder) return null
    const list = readJson<{ plugins?: unknown }>(join(folder, '.claude-plugin', 'marketplace.json'), {}).plugins
    const entry = Array.isArray(list) ? list.find((e) => !!e && typeof e === 'object' && (e as { name?: unknown }).name === id.slice(0, at)) : null
    return (entry as Record<string, unknown>) || null
  }

  const pluginRecords = () => claudePluginRecords(env)

  const pluginManifest = (root: string) => readJson<{ description?: string; mcpServers?: unknown; hooks?: unknown }>(join(root, '.claude-plugin', 'plugin.json'), {})
  const knownMarketplaces = () => readJson<Record<string, { installLocation?: unknown }>>(p.marketplaces, {})

  /** plugin.json and the marketplace entry both declare servers; paths in either resolve against the plugin folder. */
  const serversOfPlugin = (id: string, root: string, manifest: { mcpServers?: unknown }, known: Record<string, { installLocation?: unknown }>) =>
    pluginServers(root, [manifest.mcpServers, marketplaceEntry(id, known)?.mcpServers].flat())

  function plugins(measurements: Measurements, namesOnly: boolean): ContextItem[] {
    const known = knownMarketplaces()
    return pluginRecords().map(({ id, root, user, enabled, commit }): ContextItem => {
      const manifest = pluginManifest(root)
      const parts = pluginParts(id, root)
      const mcp = serversOfPlugin(id, root, manifest, known)
      const servers = Object.entries(mcp || {}).map(([n, c]) => mcpItem(n, c, { ai: 'claude', scope: 'user', file: root, manageable: false, namesOnly: () => namesOnly && c.alwaysLoad !== true, launch: { pluginRoot: root } }, measurements))
      const mcpCost = servers.reduce((s, x) => s + x.tokens, 0)
      const cost = parts.reduce((s, x) => s + listingCost(x.name, x.description), 0) + mcpCost
      const hasHooks = exists(join(root, 'hooks', 'hooks.json')) || !!manifest.hooks
      const prot = isProtected('plugin', id)
      const scope = user ? 'user' : 'project'
      return {
        id: itemId('claude', 'plugin', id, scope),
        ai: 'claude',
        kind: 'plugin',
        name: id,
        description: manifest.description || '',
        scope,
        path: root,
        enabled,
        tokens: enabled ? cost : 0,
        cost,
        // A connector of the plugin not measured yet: its part of the cost is the estimate.
        ...(servers.some((x) => x.estimated) ? { estimated: true } : {}),
        tags: [],
        manageable: user && !prot,
        reason: prot ? t().reason.connector : user ? (hasHooks ? t().reason.hasHooks : undefined) : t().reason.projectPlugin,
        lever: { mode: 'flag', file: p.settings, key: ['enabledPlugins', id] },
        parts,
        hasHooks,
        ...(commit ? { commit } : {}),
      }
    })
  }

  /** ~/.claude.json, the open project's entry in it and the servers turned off there (disabledMcpServers). */
  function claudeJson() {
    const json = readJson<ClaudeJson>(p.json, {})
    const local = proj ? json.projects?.[projectKey(proj)] || json.projects?.[proj] : undefined
    return { json, local, disabledServers: new Set(names(local?.disabledMcpServers)) }
  }

  /** The approval state of each server of the project's .mcp.json. */
  const mcpJsonApproval = (local: McpJsonApproval | undefined) => mcpJsonState([readJson<Settings>(p.settings, {}), ...projectSettings(), local || {}])

  /**
   * The servers Claude Code sees. `all`: also the open project's (its entry in ~/.claude.json and the .mcp.json servers,
   * which only an approval turns on) and the plugins'. A server of .mcp.json is never `trusted: false`: Claude Code's
   * own approval already gates it (not approved, it is off).
   */
  function servers(all: boolean): ServerEntry[] {
    const { json, local, disabledServers } = claudeJson()
    const on = (n: string, c: McpConfig) => !disabledServers.has(n) && !offInConfig(c)
    const list = (servers: Record<string, McpConfig> | undefined, scope: 'user' | 'project', file: string, more: (n: string) => boolean = () => true): ServerEntry[] =>
      Object.entries(servers || {})
        .filter(([, c]) => c && typeof c === 'object')
        .map(([name, config]) => ({ name, config, scope, file, enabled: on(name, config) && more(name), ...(scope === 'project' ? { launch: { cwd: proj! } } : {}) }))
    const out = list(json.mcpServers, 'user', p.json)
    if (!all) return out
    if (proj) {
      const state = mcpJsonApproval(local)
      const mcpJson = join(proj, '.mcp.json')
      out.push(...list(local?.mcpServers, 'project', p.json), ...list(readJson<{ mcpServers?: Record<string, McpConfig> }>(mcpJson, {}).mcpServers, 'project', mcpJson, (n) => state(n) === 'on'))
    }
    const known = knownMarketplaces()
    for (const r of pluginRecords()) {
      for (const [name, config] of Object.entries(serversOfPlugin(r.id, r.root, pluginManifest(r.root), known))) {
        out.push({ name, config, scope: r.user ? 'user' : 'project', file: r.root, plugin: { id: r.id, root: r.root }, launch: { pluginRoot: r.root }, enabled: r.enabled && !offInConfig(config) })
      }
    }
    return out
  }

  function inventory(measurements: Measurements): ContextItem[] {
    const ov = overrides()
    const namesOnly = toolSearch()
    const { json, local, disabledServers } = claudeJson()
    const mcpOp = { namesOnly: (_: string, c: McpConfig) => namesOnly && c.alwaysLoad !== true, disabled: (n: string) => disabledServers.has(n) }
    const projectLaunch = proj ? { launch: { cwd: proj } } : {}
    const skills = (dir: string, scope: 'user' | 'project') =>
      skillsIn(dir, {
        ai: 'claude',
        scope,
        manageable: scope === 'user',
        reason: scope === 'project' ? t().reason.projectSkill : undefined,
        disabled: (name) => ov[name] === 'off' || ov[name] === 'user-invocable-only',
        nameOnly: (name) => ov[name] === 'name-only',
      })
    const md = (dir: string, kind: 'agent' | 'command', scope: 'user' | 'project') => markdownsIn(dir, { ai: 'claude', kind, scope, manageable: scope === 'user', reason: scope === 'project' ? t().reason.fromProject : undefined })
    const mcpJson = (): ContextItem[] => {
      const file = join(proj!, '.mcp.json')
      const state = mcpJsonApproval(local)
      return mcpItemsFromJson(readJson<{ mcpServers?: Record<string, McpConfig> }>(file, {}).mcpServers, { ai: 'claude', scope: 'project', file, manageable: false, reason: t().reason.mcpJsonServer, ...mcpOp, ...projectLaunch, disabled: (n) => disabledServers.has(n) || state(n) !== 'on' }, measurements).map((i) =>
        state(i.name) === 'pending' ? { ...i, reason: t().reason.mcpJsonPending, pendingApproval: true } : i,
      )
    }
    return [
      ...skills(p.skills, 'user'),
      ...md(p.agents, 'agent', 'user'),
      ...md(p.commands, 'command', 'user'),
      ...plugins(measurements, namesOnly),
      ...mcpItemsFromJson(json.mcpServers, { ai: 'claude', scope: 'user', file: p.json, manageable: true, ...mcpOp }, measurements),
      ...instructionsIn('claude', join(p.dir, 'CLAUDE.md'), 'user'),
      ...(proj
        ? [
            ...skills(join(proj, '.claude', 'skills'), 'project'),
            ...md(join(proj, '.claude', 'agents'), 'agent', 'project'),
            ...md(join(proj, '.claude', 'commands'), 'command', 'project'),
            ...mcpItemsFromJson(local?.mcpServers, { ai: 'claude', scope: 'project', file: p.json, manageable: false, reason: t().reason.localServer, ...mcpOp, ...projectLaunch }, measurements),
            ...mcpJson(),
            ...instructionsIn('claude', join(proj, 'CLAUDE.md'), 'project'),
            ...instructionsIn('claude', join(proj, '.claude', 'CLAUDE.md'), 'project'),
            ...instructionsIn('claude', join(proj, 'CLAUDE.local.md'), 'project'),
          ]
        : []),
    ]
  }

  return {
    ai: 'claude',
    name: 'Claude Code',
    folder: p.dir,
    present: () => exists(p.dir) || exists(p.json),
    inventory,
    servers: () => servers(false),
    allServers: () => servers(true),
    namesOnly: (c) => toolSearch() && c.alwaysLoad !== true,
    router() {
      const json = readJson<ClaudeJson>(p.json, {})
      // The controller's plugin covers the connector only where Claude Code loads it: on, and of the user or of this project.
      const hasServer = !!json.mcpServers?.[SERVER_NAME] || pluginRecords().some((r) => r.enabled && r.id.split('@')[0] === SERVER_NAME)
      // On Windows, Claude Code needs cmd /c to run npx.
      const value: McpConfig = { type: 'stdio', ...serverCommand(env.os) }
      const lever = { mode: 'json' as const, file: p.json, key: ['mcpServers', SERVER_NAME] }
      return {
        file: join(p.skills, ROUTER_NAME, 'SKILL.md'),
        text: routerSkill(),
        alreadyVisible: routerIn([p.skills]),
        server: hasServer ? null : { lever, value },
        registration: { lever, value },
      }
    },
  }
}
