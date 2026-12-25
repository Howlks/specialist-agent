// Codex: skills in ~/.agents/skills (and ~/.codex/skills, the old place), AGENTS.md (CODEX_HOME and project)
// and MCP servers in the [mcp_servers.<name>] tables of config.toml, which accept enabled = false.
import { dirname, join, relative, resolve } from 'node:path'
import { ROUTER_NAME, SERVER_NAME, routerSkill } from '../../controller/router.ts'
import { listingCost } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { parseToml, type TomlTable } from '../../controller/toml.ts'
import type { ContextItem } from '../../controller/types.ts'
import { type Adapter, type Environment, type McpConfig, type Measurements, type ServerEntry, instructionsIn, mcpItem, offInConfig, routerIn, serverCommand, skillsIn } from './adapter.ts'
import { exists, readText } from './files.ts'

/** Codex stops joining the project's AGENTS.md files at 32 KiB in all (project_doc_max_bytes); the user one has its own 32 KiB. */
const AGENTS_LIMIT = 32 * 1024

export function codexPaths(env: Environment) {
  const dir = env.env.CODEX_HOME || join(env.home, '.codex')
  return { dir, config: join(dir, 'config.toml'), skills: join(env.home, '.agents', 'skills'), legacySkills: join(dir, 'skills') }
}

const tables = (file: string): TomlTable[] => parseToml(readText(file) || '')

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function setIn(o: Obj, parts: readonly string[], v: unknown): void {
  let x = o
  for (const k of parts.slice(0, -1)) x = (isObj(x[k]) ? x[k] : (x[k] = {})) as Obj
  x[parts[parts.length - 1]!] = v
}

/** A server of config.toml. `inline`: written as an inline table or with dotted keys, not as its own [header]. */
export interface CodexServer {
  name: string
  config: McpConfig
  inline?: boolean
}

/**
 * Servers of config.toml: the [mcp_servers.<name>] tables and, read only, the other forms TOML allows: an inline table
 * (`<name> = { ... }` inside [mcp_servers], or `mcp_servers = { ... }`) and dotted keys (`mcp_servers.<name>.command`
 * at the root, `<name>.command` inside [mcp_servers]). A key is changed by its table header, so those stay as they are.
 */
function servers(ts: readonly TomlTable[]): CodexServer[] {
  const out = new Map<string, CodexServer>()
  for (const x of ts) if (!x.isList && x.path.length === 2 && x.path[0] === 'mcp_servers') out.set(x.path[1]!, { name: x.path[1]!, config: x.values as McpConfig })
  const inline = new Map<string, Obj>()
  const add = (key: string, v: unknown) => {
    const [name, ...rest] = key.split('.')
    if (!name || out.has(name)) return
    const c = inline.get(name) || {}
    if (rest.length) setIn(c, rest, v)
    else if (isObj(v)) Object.assign(c, v)
    else return
    inline.set(name, c)
  }
  for (const x of ts) {
    if (x.isList) continue
    if (x.path.length === 1 && x.path[0] === 'mcp_servers') for (const [k, v] of Object.entries(x.values)) add(k, v)
    if (x.path.length === 0)
      for (const [k, v] of Object.entries(x.values)) {
        if (k === 'mcp_servers' && isObj(v)) for (const [n, c] of Object.entries(v)) add(n, c)
        else if (k.startsWith('mcp_servers.')) add(k.slice('mcp_servers.'.length), v)
      }
  }
  for (const [name, config] of inline) out.set(name, { name, config: config as McpConfig, inline: true })
  return [...out.values()]
}

const agentsMd = (dir: string) => {
  const override = join(dir, 'AGENTS.override.md')
  return (readText(override) || '').trim() ? override : join(dir, 'AGENTS.md')
}

/** The folders Codex reads AGENTS.md from: the repository root (nearest folder with .git) down to the open one. */
export function agentsFolders(project: string): string[] {
  const chain: string[] = []
  for (let d = resolve(project); ; ) {
    chain.unshift(d)
    if (exists(join(d, '.git'))) return chain
    const up = dirname(d)
    if (up === d) return [resolve(project)]
    d = up
  }
}

/** A folder as the `[projects."<path>"]` keys compare: absolute, no trailing separator or `\\?\` prefix; any case on Windows. */
function samePath(s: string): string {
  const x = resolve(s.replace(/^\\\\\?\\/, '')).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? x.toLowerCase() : x
}

export function createCodexAdapter(env: Environment): Adapter {
  const p = codexPaths(env)
  const proj = env.project

  const projectConfig = proj ? join(proj, '.codex', 'config.toml') : null

  function inventory(measurements: Measurements): ContextItem[] {
    const ts = tables(p.config)
    const trusted = projectTrusted(ts)
    const projectTables = projectConfig ? tables(projectConfig) : []
    // [[skills.config]] of the user and then of the project names a skill by name or by the SKILL.md path; the last
    // entry that names it decides (enabled = false turns it off, true back on). Codex reads the project's config.toml
    // only in a project it trusts.
    const skillEntries = (list: TomlTable[], base?: string) =>
      list.filter((x) => x.isList && x.path.join('.') === 'skills.config' && typeof x.values.enabled === 'boolean').map((x) => ({ name: x.values.name, path: typeof x.values.path === 'string' ? (base ? resolve(base, x.values.path) : resolve(x.values.path)) : null, enabled: x.values.enabled as boolean }))
    const entries = [...skillEntries(ts), ...(proj && trusted ? skillEntries(projectTables, proj) : [])]
    const disabled = (name: string, file: string) => {
      let off = false
      for (const x of entries) if (x.name === name || (x.path !== null && x.path === resolve(file))) off = !x.enabled
      return off
    }
    const cost = (name: string, description: string, file: string) => listingCost(name, description, { extra: file })
    const skills = (dir: string, scope: 'user' | 'project') => skillsIn(dir, { ai: 'codex', scope, manageable: scope === 'user', reason: scope === 'project' ? t().reason.projectSkill : undefined, cost, disabled })
    const mcps = (file: string, list: TomlTable[], scope: 'user' | 'project') =>
      servers(list).map(({ name, config, inline }) =>
        mcpItem(
          name,
          config,
          {
            ai: 'codex',
            scope,
            file,
            manageable: scope === 'user' && !inline,
            reason: scope === 'project' ? (trusted ? t().reason.projectServer : t().reason.untrustedProject) : inline ? t().reason.inlineServer : undefined,
            lever: (n) => ({ mode: 'toml', file, table: ['mcp_servers', n] }),
            // A project Codex does not trust: its config.toml does not load, so its servers cost nothing.
            ...(scope === 'project' ? { launch: { cwd: proj! }, disabled: () => !trusted } : {}),
          },
          measurements,
        ),
      )
    return [
      ...skills(p.skills, 'user'),
      ...skills(p.legacySkills, 'user'),
      ...mcps(p.config, ts, 'user'),
      ...instructionsIn('codex', agentsMd(p.dir), 'user', AGENTS_LIMIT),
      ...(proj
        ? [
            ...skills(join(proj, '.agents', 'skills'), 'project'),
            ...mcps(projectConfig!, projectTables, 'project'),
            ...projectInstructions(proj),
          ]
        : []),
    ]
  }

  /**
   * The project's AGENTS files, from the repository root down to the open folder, one item per file (the id carries
   * the path from the root). Codex joins them up to 32 KiB in all: the budget is shared, in that order.
   */
  function projectInstructions(project: string): ContextItem[] {
    const folders = agentsFolders(project)
    let left = AGENTS_LIMIT
    return folders.flatMap((dir) => {
      const file = agentsMd(dir)
      const text = readText(file)
      if (text === null || !text.trim()) return []
      const items = instructionsIn('codex', file, 'project', left, relative(folders[0]!, file).replace(/\\/g, '/'))
      left = Math.max(0, left - Buffer.byteLength(text, 'utf8'))
      return items
    })
  }

  const userServers = (ts: readonly TomlTable[]): ServerEntry[] => servers(ts).map(({ name, config }) => ({ name, config, scope: 'user', file: p.config, enabled: !offInConfig(config) }))

  /**
   * Codex loads the project's .codex/config.toml only when the user's config.toml trusts the project:
   * `[projects."<path>"]` with `trust_level = "trusted"`, for the open folder or, failing that, its repository root.
   * The nearest entry decides; no entry: not trusted.
   */
  function projectTrusted(ts: readonly TomlTable[]): boolean {
    if (!proj) return false
    const levels = new Map<string, unknown>()
    for (const x of ts) if (!x.isList && x.path.length === 2 && x.path[0] === 'projects') levels.set(samePath(x.path[1]!), x.values.trust_level)
    for (const dir of [proj, agentsFolders(proj)[0]!]) {
      const level = levels.get(samePath(dir))
      if (level !== undefined) return level === 'trusted'
    }
    return false
  }

  return {
    ai: 'codex',
    name: 'Codex',
    folder: p.dir,
    present: () => exists(p.dir),
    inventory,
    servers: () => userServers(tables(p.config)),
    allServers: (): ServerEntry[] => {
      const ts = tables(p.config)
      if (!projectConfig) return userServers(ts)
      const trusted = projectTrusted(ts)
      const project = servers(tables(projectConfig)).map(({ name, config }) => ({ name, config, scope: 'project' as const, file: projectConfig, launch: { cwd: proj! }, enabled: !offInConfig(config), ...(trusted ? {} : { trusted: false }) }))
      return [...userServers(ts), ...project]
    },
    router() {
      const hasServer = servers(tables(p.config)).some((s) => s.name === SERVER_NAME)
      const registration = { lever: { mode: 'toml' as const, file: p.config, table: ['mcp_servers', SERVER_NAME] }, value: serverCommand(env.os) as McpConfig }
      return {
        file: join(p.skills, ROUTER_NAME, 'SKILL.md'),
        text: routerSkill(),
        alreadyVisible: routerIn([p.skills, p.legacySkills]),
        server: hasServer ? null : registration,
        registration,
      }
    },
  }
}
