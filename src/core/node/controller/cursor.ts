// Cursor: skills in ~/.cursor/skills and ~/.agents/skills (and the Claude Code and Codex ones, which it also reads),
// .mdc rules in .cursor/rules, AGENTS.md and MCP servers in ~/.cursor/mcp.json and .cursor/mcp.json.
// User rules live in Cursor's settings, not in a file: they cannot be read or changed.
import { join } from 'node:path'
import { ROUTER_NAME, SERVER_NAME, routerRule, routerSkill } from '../../controller/router.ts'
import { estimateTokens, listingCost } from '../../controller/tokens.ts'
import { t } from '../../texts.ts'
import { AI_NAME, type Ai, type ContextItem } from '../../controller/types.ts'
import { type Adapter, type Environment, type McpConfig, type Measurements, type ServerEntry, instructionsIn, markdownsIn, mcpItemsFromJson, offInConfig, routerIn, serverCommand, skillsIn } from './adapter.ts'
import { exists, readJson } from './files.ts'

export function cursorPaths(env: Environment) {
  const dir = join(env.home, '.cursor')
  return {
    dir,
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    agents: join(env.home, '.agents', 'skills'),
    claude: join(env.home, '.claude', 'skills'),
    codex: join(env.home, '.codex', 'skills'),
  }
}

/** Cost of a rule: always applied = the whole text; applied by the AI = the description; by file or manual = 0. */
export function ruleCost(name: string, description: string, fields: Record<string, unknown>, body: string): number {
  if (fields.alwaysApply === true) return estimateTokens(body) + estimateTokens(description)
  if (description && !fields.globs) return listingCost(name, description)
  return 0
}

export function createCursorAdapter(env: Environment): Adapter {
  const p = cursorPaths(env)
  const proj = env.project
  const codexPresent = () => exists(env.env.CODEX_HOME || join(env.home, '.codex'))

  function inventory(measurements: Measurements): ContextItem[] {
    const skills = (dir: string, manageable: boolean, reason?: string, scope: 'user' | 'project' = 'user', otherAi?: Ai) => skillsIn(dir, { ai: 'cursor', scope, manageable, reason }).map((i) => (otherAi ? { ...i, otherAi } : i))
    const agentsAreCursors = !codexPresent()
    return [
      ...skills(p.skills, true),
      ...skills(p.agents, agentsAreCursors, agentsAreCursors ? undefined : t().reason.sharedWith(AI_NAME.codex, 'codex'), 'user', agentsAreCursors ? undefined : 'codex'),
      ...skills(p.claude, false, t().reason.folderOf(AI_NAME.claude, 'claude'), 'user', 'claude'),
      ...skills(p.codex, false, t().reason.folderOf(AI_NAME.codex, 'codex'), 'user', 'codex'),
      ...mcpItemsFromJson(readJson<{ mcpServers?: Record<string, McpConfig> }>(p.mcp, {}).mcpServers, { ai: 'cursor', scope: 'user', file: p.mcp, manageable: true }, measurements),
      ...(proj
        ? [
            ...['.cursor', '.agents', '.claude', '.codex'].flatMap((d) => skills(join(proj, d, 'skills'), false, t().reason.projectSkill, 'project')),
            ...markdownsIn(join(proj, '.cursor', 'rules'), { ai: 'cursor', kind: 'rule', scope: 'project', ext: '.mdc', manageable: false, reason: t().reason.projectRule, cost: ruleCost }),
            ...mcpItemsFromJson(readJson<{ mcpServers?: Record<string, McpConfig> }>(join(proj, '.cursor', 'mcp.json'), {}).mcpServers, { ai: 'cursor', scope: 'project', file: join(proj, '.cursor', 'mcp.json'), manageable: false, reason: t().reason.projectServer, launch: { cwd: proj } }, measurements),
            ...instructionsIn('cursor', join(proj, 'AGENTS.md'), 'project'),
          ]
        : []),
    ]
  }

  const serversIn = (file: string, scope: 'user' | 'project'): ServerEntry[] =>
    Object.entries(readJson<{ mcpServers?: Record<string, McpConfig> }>(file, {}).mcpServers || {})
      .filter(([, c]) => c && typeof c === 'object')
      .map(([name, config]) => ({ name, config, scope, file, enabled: !offInConfig(config), ...(scope === 'project' ? { launch: { cwd: proj! }, trusted: false } : {}) }))

  return {
    ai: 'cursor',
    name: 'Cursor',
    folder: p.dir,
    present: () => exists(p.dir),
    inventory,
    servers: () => serversIn(p.mcp, 'user'),
    // The project's .cursor/mcp.json comes with the repository: nothing here says the person approved it.
    allServers: () => [...serversIn(p.mcp, 'user'), ...(proj ? serversIn(join(proj, '.cursor', 'mcp.json'), 'project') : [])],
    router({ project = false } = {}) {
      const hasServer = !!readJson<{ mcpServers?: Record<string, McpConfig> }>(p.mcp, {}).mcpServers?.[SERVER_NAME]
      const registration = { lever: { mode: 'json' as const, file: p.mcp, key: ['mcpServers', SERVER_NAME] }, value: serverCommand(env.os) as McpConfig }
      const server = hasServer ? null : registration
      // With --project, it becomes a project rule (.cursor/rules); without it, a user skill (valid in every project).
      if (project && proj) {
        const file = join(proj, '.cursor', 'rules', `${ROUTER_NAME}.mdc`)
        return { file, text: routerRule(), alreadyVisible: exists(file), server, registration }
      }
      return { file: join(p.skills, ROUTER_NAME, 'SKILL.md'), text: routerSkill(), alreadyVisible: routerIn([p.skills, p.agents, p.claude, p.codex]), server, registration }
    },
  }
}
