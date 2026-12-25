// Antigravity, VS Code (Copilot), Gemini CLI, Windsurf and OpenCode: one adapter, one table row per AI. A row says where
// the AI keeps skills, rules, instructions and MCP servers, and how it writes a server. Every path below comes from the
// official documentation or the source code cited next to it (checked on 2026-12-24).
import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, relative } from 'node:path'
import { ROUTER_NAME, SERVER_NAME, routerSkill } from '../../controller/router.ts'
import { estimateTokens, listingCost } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { AIS, AI_NAME, type Ai, type ContextItem, type ItemKind, type Lever, type Scope } from '../../controller/types.ts'
import { type Adapter, type Environment, type Launch, type McpConfig, type Measurements, type ServerEntry, instructionsIn, markdownsIn, mcpItem, offInConfig, routerIn, serverCommand, skillsIn } from './adapter.ts'
import { agentsFolders } from './codex.ts'
import { exists, readJson } from './files.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** The AIs of the table. Claude Code, Cursor and Codex have their own adapters. */
export type TableAi = Exclude<Ai, 'claude' | 'cursor' | 'codex'>

/** An object with MCP servers inside a JSON file. */
interface ServerPlace {
  file: string
  key: string[]
  /** Which members of the object are servers (default: every object). */
  only?: (name: string, c: Obj) => boolean
}

interface Row {
  /** The configuration folder shown in the lists. */
  folder: string
  present: boolean
  /** Skill folders of this AI. The first one gets the router. */
  skills: string[]
  /** It also reads ~/.agents/skills, the folder several AIs share. */
  shared: boolean
  /** Skill folders of other AIs it also reads. */
  foreign: { dir: string; ai: Ai }[]
  /** Skill folders inside the project. */
  projectSkills: string[]
  /** Where the user's servers are. The first one gets the new ones. */
  servers: ServerPlace[]
  projectServers: (project: string) => ServerPlace[]
  /** Rule folders (.md with `trigger`). */
  rules?: string[]
  projectRules?: string[]
  instructions: string[]
  /** The project's instruction files, from the repository root down (`walk`) or only in the open folder. */
  projectInstructions: { names: string[]; walk: boolean }
  /** Bytes of an instructions file the AI reads. */
  limit?: number
  /** A server as this AI writes it, in the common shape (command and args, or url). */
  read: (c: Obj) => McpConfig
  /** The common shape as this AI writes it. */
  write: (c: McpConfig) => Obj
  /** Turned off outside the server's own entry. */
  serverOff?: () => (name: string) => boolean
  skillOff?: () => (name: string) => boolean
  /** Only the names of the server's tools enter the context. */
  namesOnly?: (c: McpConfig) => boolean
}

/**
 * %APPDATA% on Windows, only when it is inside the home folder: a run on another home folder (tests change USERPROFILE,
 * not APPDATA) never reaches the person's files.
 */
function appData(env: Environment): string {
  const own = env.env.APPDATA
  const r = own ? relative(env.home, own) : '..'
  return own && r && !r.startsWith('..') && !isAbsolute(r) ? own : join(env.home, 'AppData', 'Roaming')
}
const configHome = (env: Environment) => env.env.XDG_CONFIG_HOME || join(env.home, '.config')

const isSse = (c: McpConfig) => c.type === 'sse' || c.transport === 'sse'
const pick = (c: McpConfig, ...keys: string[]): Obj => Object.fromEntries(keys.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]))
const same = (c: Obj) => c as McpConfig
/** The keys that say how the common shape reaches the server; the others (timeouts, tool filters) go as they came. */
const rest = (c: McpConfig): Obj => Object.fromEntries(Object.entries(c).filter(([k]) => !['type', 'transport', 'command', 'args', 'url', 'env', 'headers'].includes(k)))

const geminiHome = (env: Environment) => join(env.home, '.gemini')
const antigravityFolders = (env: Environment) => ['config', 'antigravity', 'antigravity-ide', 'antigravity-cli'].map((d) => join(geminiHome(env), d))

const ROWS: Record<TableAi, (env: Environment) => Row> = {
  // Skills: https://antigravity.google/docs/skills. Servers: https://antigravity.google/docs/mcp (`serverUrl`; the old
  // SSE transport is not supported). Rules, `trigger` and the 24,000 bytes: https://antigravity.google/docs/rules.
  antigravity(env) {
    const g = geminiHome(env)
    const folder = join(g, 'config')
    return {
      folder,
      present: antigravityFolders(env).some(exists),
      skills: [join(folder, 'skills'), join(g, 'antigravity', 'skills'), join(g, 'antigravity-cli', 'skills')],
      shared: true,
      foreign: [{ dir: join(g, 'skills'), ai: 'gemini-cli' }],
      projectSkills: ['.agents/skills', '.agent/skills'],
      servers: [{ file: join(folder, 'mcp_config.json'), key: ['mcpServers'] }],
      projectServers: (p) => [{ file: join(p, '.agents', 'mcp_config.json'), key: ['mcpServers'] }],
      rules: [join(folder, 'rules')],
      projectRules: ['.agents/rules'],
      instructions: [join(g, 'AGENTS.md'), join(g, 'GEMINI.md'), join(folder, 'AGENTS.md'), join(folder, 'GEMINI.md')],
      projectInstructions: { names: ['AGENTS.md', 'GEMINI.md'], walk: true },
      limit: 24_000,
      read: (c) => ({ ...c, ...(typeof c.serverUrl === 'string' ? { url: c.serverUrl } : {}) }),
      write(c) {
        if (isSse(c)) throw Object.assign(new Error(t().err.noSse(AI_NAME.antigravity)), { userInput: true })
        return c.command ? { ...pick(c, 'command', 'args', 'env'), ...rest(c) } : { serverUrl: c.url, ...pick(c, 'headers'), ...rest(c) }
      },
    }
  },

  // The Copilot harness of VS Code reads Copilot's own folders:
  // https://code.visualstudio.com/docs/agents/reference/agent-skills-reference and
  // https://code.visualstudio.com/docs/agents/reference/mcp-configuration. The user profile's mcp.json (key `servers`)
  // is the older place, still read. COPILOT_HOME, `type` and `tools`:
  // https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers. The profile folder:
  // https://code.visualstudio.com/docs/configure/settings.
  vscode(env) {
    const folder = env.env.COPILOT_HOME || join(env.home, '.copilot')
    const profile = env.os === 'win' ? join(appData(env), 'Code', 'User') : env.os === 'mac' ? join(env.home, 'Library', 'Application Support', 'Code', 'User') : join(env.home, '.config', 'Code', 'User')
    return {
      folder,
      present: exists(folder) || exists(profile),
      skills: [join(folder, 'skills')],
      shared: true,
      foreign: [],
      projectSkills: ['.github/skills', '.agents/skills', '.claude/skills'],
      servers: [
        { file: join(folder, 'mcp-config.json'), key: ['mcpServers'] },
        { file: join(profile, 'mcp.json'), key: ['servers'] },
      ],
      projectServers: (p) => [
        { file: join(p, '.mcp.json'), key: ['mcpServers'] },
        { file: join(p, '.github', 'mcp.json'), key: ['mcpServers'] },
        { file: join(p, '.vscode', 'mcp.json'), key: ['servers'] },
      ],
      instructions: [join(folder, 'copilot-instructions.md')],
      projectInstructions: { names: ['.github/copilot-instructions.md', 'AGENTS.md'], walk: false },
      read: same,
      write: (c) => ({ type: c.command ? 'local' : isSse(c) ? 'sse' : 'http', ...pick(c, 'command', 'args', 'url', 'env', 'headers'), tools: ['*'], ...rest(c) }),
    }
  },

  // Skills: https://geminicli.com/docs/cli/skills/. settings.json: https://geminicli.com/docs/reference/configuration/.
  // GEMINI_CLI_HOME stands for the home folder of both .gemini and .agents (packages/core/src/utils/paths.ts). `url` with
  // `type` replaces `httpUrl` (packages/core/src/tools/mcp-client.ts). A server is also turned off by mcp.excluded,
  // mcp.allowed and mcp-server-enablement.json (packages/cli/src/config/mcp/mcpServerEnablement.ts).
  'gemini-cli'(env) {
    const home = env.env.GEMINI_CLI_HOME || env.home
    const folder = join(home, '.gemini')
    const settingsFile = join(folder, 'settings.json')
    const settings = () => {
      const s = readJson<unknown>(settingsFile, {})
      return isObj(s) ? s : {}
    }
    const section = (key: string): Obj => {
      const v = settings()[key]
      return isObj(v) ? v : {}
    }
    const fileName = section('context').fileName
    const names = typeof fileName === 'string' ? [fileName] : texts(fileName)
    if (!names.length) names.push('GEMINI.md')
    return {
      folder,
      // Antigravity keeps its files in ~/.gemini too: that folder alone does not say Gemini CLI is here.
      present: exists(settingsFile) || exists(join(folder, 'oauth_creds.json')) || (exists(folder) && !antigravityFolders(env).some(exists)),
      skills: [join(folder, 'skills')],
      shared: true,
      foreign: [],
      projectSkills: ['.gemini/skills', '.agents/skills'],
      servers: [{ file: settingsFile, key: ['mcpServers'] }],
      projectServers: (p) => [{ file: join(p, '.gemini', 'settings.json'), key: ['mcpServers'] }],
      instructions: names.map((n) => join(folder, n)),
      projectInstructions: { names, walk: true },
      read: (c) => ({ ...c, ...(typeof c.httpUrl === 'string' ? { url: c.httpUrl } : {}) }),
      write: (c) => (c.command ? { ...pick(c, 'command', 'args', 'env'), ...rest(c) } : { url: c.url, type: isSse(c) ? 'sse' : 'http', ...pick(c, 'headers'), ...rest(c) }),
      serverOff: () => {
        const norm = (s: string) => s.toLowerCase().trim()
        const mcp = section('mcp')
        const excluded = texts(mcp.excluded).map(norm)
        const allowed = Array.isArray(mcp.allowed) ? texts(mcp.allowed).map(norm) : null
        const enablement = readJson<unknown>(join(folder, 'mcp-server-enablement.json'), {})
        return (name) => {
          const n = norm(name)
          const e = isObj(enablement) ? enablement[n] : undefined
          return excluded.includes(n) || (!!allowed && !allowed.includes(n)) || (isObj(e) && e.enabled === false)
        }
      },
      skillOff: () => {
        const off = texts(section('skills').disabled).map((s) => s.toLowerCase())
        return (name) => off.includes(name.toLowerCase())
      },
    }
  },

  // Windsurf is called Devin Desktop since June 2026 (https://docs.devin.ai/desktop/devin-desktop-faq.md) and still
  // reads its old folder. Skills: https://docs.devin.ai/cli/extensibility/skills/overview.md and
  // https://docs.devin.ai/desktop/cascade/skills. Servers: https://docs.devin.ai/cli/extensibility/mcp/configuration.md.
  // Skills and servers of other AIs: https://docs.devin.ai/cli/reference/configuration/read-config-from.md. Rules:
  // https://docs.devin.ai/desktop/cascade/memories.
  windsurf(env) {
    const folder = env.os === 'win' ? join(appData(env), 'devin') : join(env.home, '.config', 'devin')
    const legacy = ['windsurf', 'windsurf-next', 'windsurf-insiders'].map((d) => join(env.home, '.codeium', d))
    return {
      folder,
      present: exists(folder) || legacy.some(exists),
      skills: [join(folder, 'skills'), ...legacy.map((d) => join(d, 'skills'))],
      shared: true,
      foreign: [
        { dir: join(env.home, '.claude', 'skills'), ai: 'claude' },
        { dir: join(env.home, '.codex', 'skills'), ai: 'codex' },
        { dir: join(env.home, '.copilot', 'skills'), ai: 'vscode' },
      ],
      projectSkills: ['.devin/skills', '.agents/skills', '.windsurf/skills', '.claude/skills', '.github/skills', '.codex/skills'],
      servers: [
        { file: join(folder, 'mcp_config.json'), key: ['mcpServers'] },
        { file: join(legacy[0]!, 'mcp_config.json'), key: ['mcpServers'] },
      ],
      projectServers: (p) => ['mcp_config.json', 'mcp_config.local.json'].map((f) => ({ file: join(p, '.devin', f), key: ['mcpServers'] })),
      rules: [join(env.home, '.devin', 'rules')],
      projectRules: ['.devin/rules', '.windsurf/rules'],
      instructions: [join(env.home, '.devin', 'global_rules.md')],
      projectInstructions: { names: ['AGENTS.md', '.devin/global_rules.md', '.windsurfrules'], walk: false },
      read: (c) => ({ ...c, ...(typeof c.serverUrl === 'string' && !c.url ? { url: c.serverUrl } : {}) }),
      write: (c) => (c.command ? { ...pick(c, 'command', 'args', 'env'), ...rest(c) } : { url: c.url, transport: isSse(c) ? 'sse' : 'http', ...pick(c, 'headers'), ...rest(c) }),
    }
  },

  // Skills: https://opencode.ai/docs/skills/. Servers: https://opencode.ai/docs/mcp-servers/ (`mcp.servers.<name>`).
  // A new one goes in `mcp.<name>`: OpenCode 1.18.0 and older refuse to start with `mcp.servers` ("Configuration is
  // invalid"), and 1.0.224 to 1.19.6 read `mcp.<name>`. A file that already has `mcp.servers` keeps it. Files and folder:
  // https://opencode.ai/docs/config/ and packages/core/src/config/discovery.ts. AGENTS.md: https://opencode.ai/docs/rules/.
  opencode(env) {
    const folder = env.env.OPENCODE_CONFIG_DIR || join(configHome(env), 'opencode')
    const placesIn = (dir: string): ServerPlace[] => {
      const files = ['opencode.jsonc', 'opencode.json'].map((f) => join(dir, f))
      const there = files.filter(exists)
      return (there.length ? there : [files[1]!]).flatMap((file) => {
        const grouped: ServerPlace = { file, key: ['mcp', 'servers'] }
        const direct: ServerPlace = { file, key: ['mcp'], only: (name, c) => (name !== 'servers' && name !== 'timeout') || typeof c.type === 'string' }
        const config = readJson<unknown>(file, {})
        const mcp = isObj(config) && isObj(config.mcp) ? config.mcp : {}
        // With a `type`, `servers` is a server of that name.
        return isObj(mcp.servers) && typeof mcp.servers.type !== 'string' ? [grouped, direct] : [direct]
      })
    }
    const agents = join(folder, 'AGENTS.md')
    return {
      folder,
      present: exists(folder),
      skills: [join(folder, 'skills'), join(folder, 'skill')],
      shared: true,
      foreign: [{ dir: join(env.home, '.claude', 'skills'), ai: 'claude' }],
      projectSkills: ['.opencode/skills', '.opencode/skill', '.agents/skills', '.claude/skills'],
      servers: placesIn(folder),
      projectServers: (p) => [...placesIn(p), ...placesIn(join(p, '.opencode'))],
      instructions: [exists(agents) ? agents : join(env.home, '.claude', 'CLAUDE.md')],
      projectInstructions: { names: ['AGENTS.md'], walk: true },
      read: (c) => {
        const [command, ...args] = Array.isArray(c.command) ? c.command.map(String) : []
        return { ...c, ...(command !== undefined ? { command, args } : {}), ...(isObj(c.environment) ? { env: c.environment as Record<string, string> } : {}) } as McpConfig
      },
      write: (c) =>
        c.command
          ? { type: 'local', command: [c.command, ...(c.args || [])], ...(c.env ? { environment: c.env } : {}), ...rest(c) }
          : { type: 'remote', url: c.url, ...pick(c, 'headers'), ...rest(c) },
      // Code Mode, on by default: the tools are named, not described, in the context.
      namesOnly: (c) => c.codemode !== false,
    }
  },
}

export const TABLE_AIS = Object.keys(ROWS) as TableAi[]

/** A rule by its `trigger`: always on = the whole text; chosen by the model = the description; by file or by hand = 0. */
export function triggerCost(name: string, description: string, fields: Record<string, unknown>, body: string): number {
  if (fields.trigger === 'always_on') return estimateTokens(body)
  return fields.trigger === 'model_decision' ? listingCost(name, description) : 0
}

/**
 * The AI that manages ~/.agents/skills, which several read: Codex, then Cursor, then the first other one on this
 * computer, in the order of `AIS`. One owner, so that a skill goes to the library once.
 */
export function sharedSkillsOwner(env: Environment): Ai | null {
  if (exists(env.env.CODEX_HOME || join(env.home, '.codex'))) return 'codex'
  if (exists(join(env.home, '.cursor'))) return 'cursor'
  return TABLE_AIS.slice().sort((a, b) => AIS.indexOf(a) - AIS.indexOf(b)).find((ai) => ROWS[ai](env).present) ?? null
}

const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}
const realPath = (p: string) => {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

/** A skill linked from one folder to another (as `npx skills add` does) counts once: the one that can be managed, the folder itself before the link. */
function withoutLinkedTwice(items: ContextItem[]): ContextItem[] {
  const rank = (i: ContextItem) => (i.manageable ? 0 : 2) + (isLink(i.path) ? 1 : 0)
  const best = new Map<string, ContextItem>()
  for (const i of items) {
    const key = realPath(i.path)
    const other = best.get(key)
    if (!other || rank(i) < rank(other)) best.set(key, i)
  }
  const kept = new Set(best.values())
  return items.filter((i) => kept.has(i))
}

export function createTableAdapter(ai: TableAi, env: Environment): Adapter {
  const row = () => ROWS[ai](env)
  const proj = env.project
  const sharedSkills = join((ai === 'gemini-cli' && env.env.GEMINI_CLI_HOME) || env.home, '.agents', 'skills')
  /** A path in the home folder as a name (`.gemini/AGENTS.md`); one outside it, only the file name. */
  const homeName = (file: string) => {
    const r = relative(env.home, file)
    return r.startsWith('..') || isAbsolute(r) ? basename(file) : r.replace(/\\/g, '/')
  }
  const lever = (place: ServerPlace, name: string): Lever => ({ mode: 'json', file: place.file, key: [...place.key, name] })

  function entriesOf(r: Row, place: ServerPlace): { name: string; config: McpConfig }[] {
    let at: unknown = readJson<unknown>(place.file, {})
    for (const k of place.key) at = isObj(at) && Object.hasOwn(at, k) ? at[k] : undefined
    if (!isObj(at)) return []
    return Object.entries(at).flatMap(([name, c]) => (isObj(c) && (!place.only || place.only(name, c)) ? [{ name, config: r.read(c) }] : []))
  }

  /** The folder a server runs in: its own `cwd`, or the project's. */
  function launchOf(config: McpConfig, scope: Scope): Launch | undefined {
    const cwd = typeof config.cwd === 'string' && isAbsolute(config.cwd) ? config.cwd : scope === 'project' ? proj! : undefined
    return cwd ? { cwd } : undefined
  }

  function serversIn(r: Row, scope: Scope): ServerEntry[] {
    const off = r.serverOff?.()
    return (scope === 'user' ? r.servers : r.projectServers(proj!)).flatMap((place) =>
      entriesOf(r, place).map(({ name, config }) => {
        const launch = launchOf(config, scope)
        // A project's servers come with the repository: nothing here says the person approved them.
        return { name, config, scope, file: place.file, enabled: !offInConfig(config) && !off?.(name), ...(launch ? { launch } : {}), ...(scope === 'project' ? { trusted: false } : {}) }
      }),
    )
  }

  function inventory(measurements: Measurements): ContextItem[] {
    const r = row()
    if (!r.present && !proj) return []
    const skillOff = r.skillOff?.()
    const serverOff = r.serverOff?.()
    const skills = (dir: string, scope: Scope, manageable: boolean, reason?: string, otherAi?: Ai) =>
      skillsIn(dir, { ai, scope, manageable, reason, ...(skillOff ? { disabled: skillOff } : {}) }).map((i) => (otherAi ? { ...i, otherAi } : i))
    const mcps = (places: ServerPlace[], scope: Scope) =>
      places.flatMap((place) =>
        entriesOf(r, place).map(({ name, config }) => {
          const launch = launchOf(config, scope)
          return mcpItem(
            name,
            config,
            {
              ai,
              scope,
              file: place.file,
              manageable: scope === 'user',
              reason: scope === 'project' ? t().reason.projectServer : undefined,
              lever: (n) => lever(place, n),
              disabled: (n) => !!serverOff?.(n),
              ...(r.namesOnly ? { namesOnly: (_: string, c: McpConfig) => r.namesOnly!(c) } : {}),
              ...(launch ? { launch } : {}),
            },
            measurements,
          )
        }),
      )
    const rules = (dir: string, scope: Scope) => markdownsIn(dir, { ai, kind: 'rule', scope, manageable: scope === 'user', reason: scope === 'project' ? t().reason.projectRule : undefined, cost: triggerCost })
    const owner = sharedSkillsOwner(env)
    const mine = !owner || owner === ai

    const user = r.present
      ? [
          ...withoutLinkedTwice([
            ...r.skills.flatMap((d) => skills(d, 'user', true)),
            ...(r.shared ? skills(sharedSkills, 'user', mine, mine ? undefined : t().reason.sharedWith(AI_NAME[owner!], owner!), mine ? undefined : owner!) : []),
            ...r.foreign.flatMap((f) => skills(f.dir, 'user', false, t().reason.folderOf(AI_NAME[f.ai], f.ai), f.ai)),
          ]),
          ...mcps(r.servers, 'user'),
          ...(r.rules || []).flatMap((d) => rules(d, 'user')),
          ...r.instructions.flatMap((f) => instructionsIn(ai, f, 'user', r.limit, homeName(f))),
        ]
      : []
    if (!proj) return user
    const { names, walk } = r.projectInstructions
    const folders = walk ? agentsFolders(proj) : [proj]
    return [
      ...user,
      ...withoutLinkedTwice(r.projectSkills.flatMap((d) => skills(join(proj, d), 'project', false, t().reason.projectSkill))),
      ...mcps(r.projectServers(proj), 'project'),
      ...(r.projectRules || []).flatMap((d) => rules(join(proj, d), 'project')),
      ...folders.flatMap((dir) => names.flatMap((n) => instructionsIn(ai, join(dir, n), 'project', r.limit, relative(folders[0]!, join(dir, n)).replace(/\\/g, '/')))),
    ]
  }

  return {
    ai,
    name: AI_NAME[ai],
    folder: row().folder,
    present: () => row().present,
    inventory,
    servers: () => serversIn(row(), 'user'),
    allServers() {
      const r = row()
      return [...serversIn(r, 'user'), ...(proj ? serversIn(r, 'project') : [])]
    },
    serverLever: (name) => lever(row().servers[0]!, name),
    serverLevers: (name) => row().servers.map((place) => lever(place, name)),
    serverValue: (config) => row().write(config),
    serverConfig: (value) => row().read(value),
    itemFolders(kind: ItemKind, scope: Scope = 'user') {
      const r = row()
      if (scope === 'project') return proj ? ((kind === 'skill' ? r.projectSkills : kind === 'rule' ? r.projectRules : undefined) || []).map((d) => join(proj, d)) : []
      return kind === 'skill' ? [...r.skills, sharedSkills] : kind === 'rule' ? r.rules || [] : []
    },
    router() {
      const r = row()
      const registration = { lever: lever(r.servers[0]!, SERVER_NAME), value: r.write(serverCommand(env.os)) as McpConfig }
      const hasServer = r.servers.some((p) => entriesOf(r, p).some((s) => s.name === SERVER_NAME))
      return {
        file: join(r.skills[0]!, ROUTER_NAME, 'SKILL.md'),
        text: routerSkill(),
        alreadyVisible: routerIn([...r.skills, sharedSkills, ...r.foreign.map((f) => f.dir)]),
        server: hasServer ? null : registration,
        registration,
      }
    },
  }
}
