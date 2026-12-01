// Codex: skills in ~/.agents/skills (and ~/.codex/skills, the old place), AGENTS.md (CODEX_HOME and project)
// and MCP servers in the [mcp_servers.<name>] tables of config.toml, which accept enabled = false.
import { join, resolve } from 'node:path'
import { ROUTER_NAME, SERVER_NAME, routerSkill } from '../../controller/router.ts'
import { listingCost } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { parseToml, tableByPath, type TomlTable } from '../../controller/toml.ts'
import type { ContextItem } from '../../controller/types.ts'
import { type Adapter, type Environment, type McpConfig, type Measurements, instructionsIn, mcpItem, routerIn, serverCommand, skillsIn } from './adapter.ts'
import { exists, readText } from './files.ts'

/** Codex stops joining AGENTS.md at 32 KiB (project_doc_max_bytes). */
const AGENTS_LIMIT = 32 * 1024

export function codexPaths(env: Environment) {
  const dir = env.env.CODEX_HOME || join(env.home, '.codex')
  return { dir, config: join(dir, 'config.toml'), skills: join(env.home, '.agents', 'skills'), legacySkills: join(dir, 'skills') }
}

const tables = (file: string): TomlTable[] => parseToml(readText(file) || '')

/** Servers of config.toml: [mcp_servers.<name>] tables. */
function servers(ts: readonly TomlTable[]): { name: string; config: McpConfig }[] {
  return ts
    .filter((x) => !x.isList && x.path.length === 2 && x.path[0] === 'mcp_servers')
    .map((x) => ({ name: x.path[1]!, config: x.values as McpConfig }))
}

const agentsMd = (dir: string) => {
  const override = join(dir, 'AGENTS.override.md')
  return (readText(override) || '').trim() ? override : join(dir, 'AGENTS.md')
}

export function createCodexAdapter(env: Environment): Adapter {
  const p = codexPaths(env)
  const proj = env.project

  function inventory(measurements: Measurements): ContextItem[] {
    const ts = tables(p.config)
    // [[skills.config]] with enabled = false turns a skill off by the SKILL.md path or by name.
    const offEntries = ts.filter((x) => x.isList && x.path.join('.') === 'skills.config' && x.values.enabled === false)
    const disabled = (name: string, file: string) => offEntries.some((x) => x.values.name === name || (typeof x.values.path === 'string' && resolve(x.values.path) === resolve(file)))
    const cost = (name: string, description: string, file: string) => listingCost(name, description, { extra: file })
    const skills = (dir: string, scope: 'user' | 'project') => skillsIn(dir, { ai: 'codex', scope, manageable: scope === 'user', reason: scope === 'project' ? t().reason.projectSkill : undefined, cost, disabled })
    const mcps = (file: string, list: TomlTable[], scope: 'user' | 'project') =>
      servers(list).map(({ name, config }) =>
        mcpItem(name, config, { ai: 'codex', scope, file, manageable: scope === 'user', reason: scope === 'project' ? t().reason.projectServer : undefined, lever: (n) => ({ mode: 'toml', file, table: ['mcp_servers', n] }) }, measurements),
      )
    return [
      ...skills(p.skills, 'user'),
      ...skills(p.legacySkills, 'user'),
      ...mcps(p.config, ts, 'user'),
      ...instructionsIn('codex', agentsMd(p.dir), 'user', AGENTS_LIMIT),
      ...(proj
        ? [
            ...skills(join(proj, '.agents', 'skills'), 'project'),
            ...mcps(join(proj, '.codex', 'config.toml'), tables(join(proj, '.codex', 'config.toml')), 'project'),
            ...instructionsIn('codex', agentsMd(proj), 'project', AGENTS_LIMIT),
          ]
        : []),
    ]
  }

  return {
    ai: 'codex',
    name: 'Codex',
    folder: p.dir,
    present: () => exists(p.dir),
    inventory,
    servers: () => servers(tables(p.config)),
    router() {
      const hasServer = !!tableByPath(tables(p.config), ['mcp_servers', SERVER_NAME])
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
