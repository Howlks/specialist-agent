// Each AI's adapter against a fake user home: what it finds, what it costs and where the router lives.
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { createClaudeAdapter } from '../../src/core/node/controller/claude.ts'
import { createCodexAdapter } from '../../src/core/node/controller/codex.ts'
import { createCursorAdapter, ruleCost } from '../../src/core/node/controller/cursor.ts'
import { fingerprint, measurementKey, type Measurements } from '../../src/core/node/controller/adapter.ts'
import { UNMEASURED_MCP, estimateTokens, fullMcpCost, listingCost, mcpNamesCost } from '../../src/core/controller/tokens.ts'
import { makeHome, skill, write } from './fake-home.ts'
import { pluginServers } from '../../src/core/node/controller/plugin-servers.ts'
import { mkdirSync, readFileSync } from 'node:fs'

const readJsonFile = (p: string) => JSON.parse(readFileSync(p, 'utf8'))

const byId = <T extends { id: string }>(list: T[]) => Object.fromEntries(list.map((x) => [x.id, x]))
const tools = [
  { name: 'navigate', description: 'Open a page.', inputSchema: { type: 'object', properties: { url: { type: 'string' } } } },
  { name: 'click', description: 'Click.', inputSchema: { type: 'object' } },
]

describe('Claude Code adapter', { timeout: 30000 }, () => {
  const home = makeHome()
  const env = { home: home.home, project: home.project, env: {}, os: 'linux' as const }
  const claude = createClaudeAdapter(env)
  const items = byId(claude.inventory({}))

  it('finds skills, agents, commands, plugins, servers and CLAUDE.md, of the user and of the project', () => {
    expect(claude.present()).toBe(true)
    for (const id of [
      'claude:skill:remotion-video',
      'claude:skill:frontend-ui',
      'claude:agent:game-designer',
      'claude:command:deploy',
      'claude:plugin:vid@mkt',
      'claude:plugin:hooky@mkt',
      'claude:mcp:playwright',
      'claude:mcp:postgres',
      'claude:instructions:CLAUDE.md',
      'claude:project:skill:proj-skill',
      'claude:project:mcp:local1',
      'claude:project:mcp:shared',
    ])
      expect(items[id], id).toBeTruthy()
    expect(items['claude:agent:game-designer']!.kind).toBe('agent')
    expect(items['claude:skill:remotion-video']!.manageable).toBe(true)
    expect(items['claude:project:skill:proj-skill']!.manageable).toBe(false)
    expect(items['claude:instructions:CLAUDE.md']!.manageable).toBe(false)
  })

  it('cost: the skill description, zero for a manual skill, the whole CLAUDE.md', () => {
    const s = items['claude:skill:frontend-ui']!
    expect(s.tokens).toBe(listingCost('frontend-ui', 'Build web pages and UI components with React and Tailwind.'))
    expect(items['claude:skill:manual-only']!.tokens).toBe(0)
    expect(items['claude:instructions:CLAUDE.md']!.tokens).toBe(estimateTokens('# Rules\n\nAnswer in English.\n'))
  })

  it('a plugin adds up its parts and marks hooks; turning it off goes through enabledPlugins', () => {
    const vid = items['claude:plugin:vid@mkt']!
    expect(vid.parts!.map((p) => p.id)).toEqual(['claude:skill:vid:subtitles', 'claude:agent:vid:editor'])
    expect(vid.tokens).toBe(listingCost('vid:subtitles', 'Add subtitles and captions to video files with ffmpeg.') + listingCost('vid:editor', 'Edits video timelines.'))
    expect(vid.hasHooks).toBe(false)
    expect(items['claude:plugin:hooky@mkt']!.hasHooks).toBe(true)
    expect(vid.lever).toEqual({ mode: 'flag', file: join(home.home, '.claude', 'settings.json'), key: ['enabledPlugins', 'vid@mkt'] })
  })

  it('MCP: with tool search (the default) only the names; measured uses the real tools', () => {
    const pw = items['claude:mcp:playwright']!
    expect(pw.estimated).toBe(true)
    expect(pw.tokens).toBe(UNMEASURED_MCP.tools * UNMEASURED_MCP.perName)
    expect(pw.fullTokens).toBe(UNMEASURED_MCP.tools * UNMEASURED_MCP.perTool)
    const measurements: Measurements = { [fingerprint({ command: 'npx', args: ['@playwright/mcp@latest'] })]: { tools, at: '2026-11-09' } }
    const measured = byId(claude.inventory(measurements))['claude:mcp:playwright']!
    expect(measured.estimated).toBe(false)
    expect(measured.tokens).toBe(mcpNamesCost('playwright', tools))
    expect(measured.fullTokens).toBe(fullMcpCost(tools))
    expect(measured.tools).toEqual(['navigate', 'click'])
    const noSearch = byId(createClaudeAdapter({ ...env, env: { ENABLE_TOOL_SEARCH: 'false' } }).inventory(measurements))['claude:mcp:playwright']!
    expect(noSearch.tokens).toBe(fullMcpCost(tools))
  })

  it('skillOverrides and disabledMcpServers count as off', () => {
    const h2 = makeHome()
    write(join(h2.home, '.claude', 'settings.json'), { skillOverrides: { 'frontend-ui': 'off', 'sql-helper': 'name-only' } })
    const json = { mcpServers: { a: { command: 'x' } }, projects: { [h2.project.replace(/\\/g, '/')]: { disabledMcpServers: ['a'] } } }
    write(join(h2.home, '.claude.json'), json)
    const i = byId(createClaudeAdapter({ home: h2.home, project: h2.project, env: {}, os: 'linux' }).inventory({}))
    expect(i['claude:skill:frontend-ui']!.enabled).toBe(false)
    expect(i['claude:skill:frontend-ui']!.tokens).toBe(0)
    expect(i['claude:skill:sql-helper']!.tokens).toBe(estimateTokens('- sql-helper'))
    expect(i['claude:mcp:a']!.enabled).toBe(false)
  })

  it(".mcp.json servers load only once approved (enableAllProjectMcpServers, enabledMcpjsonServers), never if in disabledMcpjsonServers", () => {
    const h = makeHome()
    const full = UNMEASURED_MCP.tools * UNMEASURED_MCP.perTool
    const shared = () => byId(createClaudeAdapter({ home: h.home, project: h.project, env: { ENABLE_TOOL_SEARCH: 'false' }, os: 'linux' }).inventory({}))['claude:project:mcp:shared']!
    // Not approved yet: it does not load, and the reason says so.
    expect(shared()).toMatchObject({ enabled: false, tokens: 0, pendingApproval: true, reason: expect.stringMatching(/approval/) })
    // Approved by name in the project's settings.local.json.
    write(join(h.project, '.claude', 'settings.local.json'), { enabledMcpjsonServers: ['shared'] })
    expect(shared()).toMatchObject({ enabled: true, tokens: full })
    expect(shared().pendingApproval).toBeUndefined()
    // Approved by name in the project entry of ~/.claude.json.
    write(join(h.project, '.claude', 'settings.local.json'), {})
    const claudeJson = join(h.home, '.claude.json')
    const cfg = readJsonFile(claudeJson)
    cfg.projects[h.project.replace(/\\/g, '/')].enabledMcpjsonServers = ['shared']
    write(claudeJson, cfg)
    expect(shared().tokens).toBe(full)
    // All approved in the user settings, but this one turned down: it does not load.
    cfg.projects[h.project.replace(/\\/g, '/')].enabledMcpjsonServers = []
    write(claudeJson, cfg)
    write(join(h.home, '.claude', 'settings.json'), { enableAllProjectMcpServers: true })
    expect(shared().tokens).toBe(full)
    write(join(h.project, '.claude', 'settings.json'), { disabledMcpjsonServers: ['shared'] })
    expect(shared()).toMatchObject({ enabled: false, tokens: 0 })
    expect(shared().pendingApproval).toBeUndefined()
  })

  it('CLAUDE_CONFIG_DIR changes the folder', () => {
    const h3 = makeHome()
    const other = join(h3.root, 'other')
    write(join(other, 'skills', 'only-here', 'SKILL.md'), skill('only-here', 'Only here.'))
    const i = byId(createClaudeAdapter({ home: h3.home, project: null, env: { CLAUDE_CONFIG_DIR: other }, os: 'linux' }).inventory({}))
    expect(i['claude:skill:only-here']).toBeTruthy()
    expect(i['claude:skill:remotion-video']).toBeUndefined()
  })

  it('router: a skill in ~/.claude/skills and the server in ~/.claude.json (cmd /c on Windows)', () => {
    const r = claude.router()
    expect(r.file).toBe(join(home.home, '.claude', 'skills', 'specialist-context-router', 'SKILL.md'))
    expect(r.alreadyVisible).toBe(false)
    expect(r.server!.lever).toEqual({ mode: 'json', file: join(home.home, '.claude.json'), key: ['mcpServers', 'specialist-context'] })
    expect(r.server!.value.args).toContain('--compact')
    expect(createClaudeAdapter({ ...env, os: 'win' }).router().server!.value.command).toBe('cmd')
  })

  it('with the controller plugin on, it does not register the server again', () => {
    const h4 = makeHome()
    write(join(h4.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'specialist-context@specialist-context': [{ scope: 'user', installPath: join(h4.cache, 'sa') }] } })
    expect(createClaudeAdapter({ home: h4.home, project: null, env: {}, os: 'linux' }).router().server).toBeNull()
  })

  it("the controller plugin turned off, or installed in another project, does not cover the connector: it is registered", () => {
    const h = makeHome()
    const id = 'specialist-context@specialist-context'
    const installed = join(h.home, '.claude', 'plugins', 'installed_plugins.json')
    const router = (project: string | null = h.project) => createClaudeAdapter({ home: h.home, project, env: {}, os: 'linux' }).router().server
    // Of another project only.
    write(installed, { plugins: { [id]: [{ scope: 'project', projectPath: join(h.root, 'elsewhere'), installPath: join(h.cache, 'sa') }] } })
    expect(router()).not.toBeNull()
    // Of this project, turned on there: covered.
    write(installed, { plugins: { [id]: [{ scope: 'project', projectPath: h.project, installPath: join(h.cache, 'sa') }] } })
    write(join(h.project, '.claude', 'settings.json'), { enabledPlugins: { [id]: true } })
    expect(router()).toBeNull()
    // A user plugin turned off in this project's settings.
    write(installed, { plugins: { [id]: [{ scope: 'user', installPath: join(h.cache, 'sa') }] } })
    write(join(h.project, '.claude', 'settings.json'), { enabledPlugins: { [id]: false } })
    expect(router()).not.toBeNull()
    // A user plugin turned off in the user settings.
    write(join(h.project, '.claude', 'settings.json'), {})
    write(join(h.home, '.claude', 'settings.json'), { enabledPlugins: { [id]: false } })
    expect(router()).not.toBeNull()
    write(join(h.home, '.claude', 'settings.json'), {})
    expect(router()).toBeNull()
  })
})

describe('Cursor adapter', { timeout: 30000 }, () => {
  const home = makeHome()
  const cursor = createCursorAdapter({ home: home.home, project: home.project, env: {}, os: 'linux' })
  const items = byId(cursor.inventory({}))

  it('reads its own skills and the Claude Code and Codex ones (without touching them)', () => {
    expect(items['cursor:skill:cursor-web']!.manageable).toBe(true)
    expect(items['cursor:skill:remotion-video']!.manageable).toBe(false)
    expect(items['cursor:skill:remotion-video']!.reason).toMatch(/Claude Code/)
    // ~/.agents/skills belongs to Codex when it is on the computer.
    expect(items['cursor:skill:codex-data']!.manageable).toBe(false)
  })

  it('rules: always applied costs the text, applied by the AI costs the description, by file costs nothing', () => {
    expect(items['cursor:project:rule:always']!.tokens).toBeGreaterThan(100)
    expect(items['cursor:project:rule:by-ai']!.tokens).toBe(listingCost('by-ai', 'Database rules'))
    expect(items['cursor:project:rule:by-file']!.tokens).toBe(0)
    expect(ruleCost('x', '', {}, 'body')).toBe(0)
  })

  it('a remote server (figma) stays on the estimate; the project one is not manageable', () => {
    expect(items['cursor:mcp:figma']!.estimated).toBe(true)
    expect(items['cursor:mcp:figma']!.tokens).toBe(UNMEASURED_MCP.tools * UNMEASURED_MCP.perTool)
    expect(items['cursor:instructions:AGENTS.md']).toBeUndefined()
    expect(items['cursor:project:instructions:AGENTS.md']!.tokens).toBeGreaterThan(0)
  })

  it('router: a user skill, or a project .mdc rule with --project', () => {
    const r = cursor.router()
    expect(r.file).toBe(join(home.home, '.cursor', 'skills', 'specialist-context-router', 'SKILL.md'))
    expect(r.server!.lever).toEqual({ mode: 'json', file: join(home.home, '.cursor', 'mcp.json'), key: ['mcpServers', 'specialist-context'] })
    const rule = cursor.router({ project: true })
    expect(rule.file).toBe(join(home.project, '.cursor', 'rules', 'specialist-context-router.mdc'))
    expect(rule.text).toMatch(/alwaysApply: false/)
  })

  it('does not create another router if it already sees the Claude Code one', () => {
    write(join(home.home, '.claude', 'skills', 'specialist-context-router', 'SKILL.md'), skill('specialist-context-router', 'x'))
    expect(cursor.router().alreadyVisible).toBe(true)
  })
})

describe('Codex adapter', { timeout: 30000 }, () => {
  const home = makeHome()
  const codex = createCodexAdapter({ home: home.home, project: home.project, env: {}, os: 'linux' })
  const items = byId(codex.inventory({}))

  it('skills of ~/.agents/skills with the path in the cost; skills.config turns off', () => {
    const s = items['codex:skill:codex-data']!
    expect(s.manageable).toBe(true)
    expect(s.tokens).toBe(listingCost('codex-data', 'Pandas and CSV data analysis.', { extra: join(home.home, '.agents', 'skills', 'codex-data', 'SKILL.md') }))
    expect(items['codex:skill:skill-off']!.enabled).toBe(false)
    expect(items['codex:skill:skill-off']!.tokens).toBe(0)
  })

  it('config.toml servers, with enabled = false and a toml lever', () => {
    expect(items['codex:mcp:blender']!.enabled).toBe(true)
    expect(items['codex:mcp:blender']!.lever).toEqual({ mode: 'toml', file: join(home.home, '.codex', 'config.toml'), table: ['mcp_servers', 'blender'] })
    expect(items['codex:mcp:idle']!.enabled).toBe(false)
    expect(items['codex:mcp:idle']!.tokens).toBe(0)
    expect(codex.servers().map((c) => c.name)).toEqual(['blender', 'idle'])
  })

  it('AGENTS.md of CODEX_HOME (the override wins) and of the project', () => {
    expect(items['codex:instructions:AGENTS.md']!.tokens).toBe(estimateTokens('# Codex\n\nAlways run the tests.\n'))
    expect(items['codex:project:instructions:AGENTS.md']).toBeTruthy()
    write(join(home.home, '.codex', 'AGENTS.override.md'), 'override')
    expect(byId(codex.inventory({}))['codex:instructions:AGENTS.override.md']!.tokens).toBe(estimateTokens('override'))
  })

  it('the AGENTS files from the repository root down to the open folder share 32,768 bytes; the user one has its own', () => {
    const h = makeHome()
    const sub = join(h.project, 'packages', 'app')
    mkdirSync(join(h.project, '.git'), { recursive: true })
    const rootText = '# Root\n\nRun the tests.\n'
    // Two bytes per letter: over the limit in bytes, under it in characters.
    const accents = 'ç'.repeat(20000)
    write(join(sub, 'AGENTS.md'), accents)
    write(join(h.project, 'packages', 'AGENTS.override.md'), '   ')
    write(join(h.project, 'packages', 'AGENTS.md'), 'Packages.\n')
    write(join(h.home, '.codex', 'AGENTS.md'), accents)
    write(join(h.project, 'AGENTS.md'), rootText)
    const nested = byId(createCodexAdapter({ home: h.home, project: sub, env: {}, os: 'linux' }).inventory({}))
    // Root, then packages (an empty override does not count), then the open folder with what is left of the budget.
    expect(Object.keys(nested).filter((id) => id.startsWith('codex:project:instructions'))).toEqual(['codex:project:instructions:AGENTS.md', 'codex:project:instructions:packages:AGENTS.md', 'codex:project:instructions:packages:app:AGENTS.md'])
    expect(nested['codex:project:instructions:AGENTS.md']!.tokens).toBe(estimateTokens(rootText))
    expect(nested['codex:project:instructions:packages:AGENTS.md']!.tokens).toBe(estimateTokens('Packages.\n'))
    const left = 32768 - Buffer.byteLength(rootText) - Buffer.byteLength('Packages.\n')
    expect(nested['codex:project:instructions:packages:app:AGENTS.md']!.tokens).toBe(estimateTokens('ç'.repeat(Math.floor(left / 2))))
    expect(nested['codex:project:instructions:packages:app:AGENTS.md']!.name).toBe('packages/app/AGENTS.md')
    // The user file (CODEX_HOME) has its own 32 KiB.
    expect(nested['codex:instructions:AGENTS.md']!.tokens).toBe(estimateTokens('ç'.repeat(16384)))
  })

  it('CODEX_HOME changes the folder; the router in ~/.agents/skills and a table in config.toml', () => {
    const other = join(home.root, 'codex-home')
    write(join(other, 'config.toml'), '[mcp_servers.only-here]\ncommand = "x"\n')
    const c2 = createCodexAdapter({ home: home.home, project: null, env: { CODEX_HOME: other }, os: 'linux' })
    expect(c2.servers().map((c) => c.name)).toEqual(['only-here'])
    const r = codex.router()
    expect(r.file).toBe(join(home.home, '.agents', 'skills', 'specialist-context-router', 'SKILL.md'))
    expect(r.server!.lever).toEqual({ mode: 'toml', file: join(home.home, '.codex', 'config.toml'), table: ['mcp_servers', 'specialist-context'] })
  })

  it('servers as an inline table or with dotted keys are listed, not manageable; the router sees its own in any form', () => {
    const h = makeHome()
    const file = join(h.home, '.codex', 'config.toml')
    write(
      file,
      [
        'mcp_servers.dotted.command = "uvx"',
        'mcp_servers.dotted.args = ["dotted-mcp"]',
        '',
        '[mcp_servers]',
        'inline = { command = "npx", args = ["inline-mcp"] }',
        'specialist-context = { command = "npx", args = ["-y", "specialist-context", "mcp", "--compact"] }',
        '',
        '[mcp_servers.blender]',
        'command = "uvx"',
        'args = ["blender-mcp"]',
        '',
      ].join('\n'),
    )
    const c = createCodexAdapter({ home: h.home, project: null, env: {}, os: 'linux' })
    const items = byId(c.inventory({}))
    expect(c.servers().map((s) => s.name).sort()).toEqual(['blender', 'dotted', 'inline', 'specialist-context'])
    expect(c.servers().find((s) => s.name === 'dotted')!.config).toEqual({ command: 'uvx', args: ['dotted-mcp'] })
    expect(items['codex:mcp:inline']).toMatchObject({ manageable: false, description: 'npx inline-mcp', reason: expect.stringMatching(/by hand/) })
    expect(items['codex:mcp:dotted']!.manageable).toBe(false)
    expect(items['codex:mcp:blender']!.manageable).toBe(true)
    expect(c.router().server).toBeNull()
  })

  it('without the AI folder, it is not present', () => {
    const empty = makeHome()
    const env = { home: join(empty.root, 'nobody'), project: null, env: {}, os: 'linux' as const }
    expect(createCodexAdapter(env).present()).toBe(false)
    expect(createCursorAdapter(env).present()).toBe(false)
    expect(createClaudeAdapter(env).present()).toBe(false)
    expect(createClaudeAdapter(env).inventory({})).toEqual([])
  })
})

describe('the controller server on Windows: cmd /c npx (R14)', () => {
  const ARGS = ['-y', 'specialist-context', 'mcp', '--compact']

  it('Cursor and Codex with os: win register cmd /c npx, like Claude Code; outside Windows it stays npx', () => {
    const home = makeHome()
    const env = (os: 'win' | 'linux' | 'mac') => ({ home: home.home, project: home.project, env: {}, os })
    for (const create of [createClaudeAdapter, createCursorAdapter, createCodexAdapter]) {
      expect(create(env('win')).router().server!.value, create.name).toEqual({ ...(create === createClaudeAdapter ? { type: 'stdio' } : {}), command: 'cmd', args: ['/c', 'npx', ...ARGS] })
      for (const os of ['linux', 'mac'] as const) expect(create(env(os)).router().server!.value.command, `${create.name} ${os}`).toBe('npx')
    }
    expect(createCursorAdapter(env('linux')).router().server!.value).toEqual({ command: 'npx', args: ARGS })
  })
})

describe('MCP servers a Claude Code plugin declares', { timeout: 30000 }, () => {
  it('.mcp.json with or without mcpServers, and the manifest mcpServers as an object, a path or a list; never outside the plugin', () => {
    const home = makeHome()
    const root = join(home.cache, 'servers')
    write(join(root, '.mcp.json'), { flat: { command: 'npx', args: ['flat'] }, notAServer: { foo: 1 } })
    write(join(root, 'more.json'), { mcpServers: { fromPath: { url: 'https://x.io/mcp' } } })
    write(join(home.root, 'outside.json'), { mcpServers: { outside: { command: 'x' } } })
    write(join(root, '.claude-plugin', 'plugin.json'), { name: 'servers', mcpServers: ['${CLAUDE_PLUGIN_ROOT}/more.json', { inline: { command: 'uvx', args: ['inline'] } }, '../../outside.json'] })
    expect(Object.keys(pluginServers(root, readJsonFile(join(root, '.claude-plugin', 'plugin.json')).mcpServers)).sort()).toEqual(['flat', 'fromPath', 'inline'])
    write(join(home.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'servers@mkt': [{ scope: 'user', installPath: root }] } })
    const plugin = byId(createClaudeAdapter({ home: home.home, project: null, env: { ENABLE_TOOL_SEARCH: 'false' }, os: 'linux' }).inventory({}))['claude:plugin:servers@mkt']!
    // Three unmeasured servers, each counted at the full estimate, and the plugin says its cost is an estimate.
    expect(plugin.tokens).toBe(3 * UNMEASURED_MCP.tools * UNMEASURED_MCP.perTool)
    expect(plugin.estimated).toBe(true)
  })

  it('connectors declared only in the marketplace entry (strict: false) count too, with paths inside the plugin', () => {
    const home = makeHome()
    const root = join(home.cache, 'fromentry')
    const market = join(home.home, '.claude', 'plugins', 'marketplaces', 'mkt')
    write(join(root, '.claude-plugin', 'plugin.json'), { name: 'fromentry' })
    write(join(root, 'servers.json'), { mcpServers: { byPath: { command: 'npx', args: ['by-path'] } } })
    write(join(market, '.claude-plugin', 'marketplace.json'), {
      name: 'mkt',
      plugins: [
        { name: 'other', source: './other', mcpServers: { wrong: { command: 'x' } } },
        { name: 'fromentry', source: './fromentry', strict: false, mcpServers: [{ entry: { command: 'uvx', args: ['entry'] } }, './servers.json'] },
      ],
    })
    write(join(home.home, '.claude', 'plugins', 'known_marketplaces.json'), { mkt: { source: { source: 'github', repo: 'x/mkt' }, installLocation: market } })
    write(join(home.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'fromentry@mkt': [{ scope: 'user', installPath: root }] } })
    const plugin = byId(createClaudeAdapter({ home: home.home, project: null, env: { ENABLE_TOOL_SEARCH: 'false' }, os: 'linux' }).inventory({}))['claude:plugin:fromentry@mkt']!
    expect(plugin.tokens).toBe(2 * UNMEASURED_MCP.tools * UNMEASURED_MCP.perTool)
    // Without the marketplace list, only plugin.json counts (nothing here).
    write(join(home.home, '.claude', 'plugins', 'known_marketplaces.json'), {})
    expect(byId(createClaudeAdapter({ home: home.home, project: null, env: {}, os: 'linux' }).inventory({}))['claude:plugin:fromentry@mkt']!.tokens).toBe(0)
  })

  it('a plugin whose connectors are all measured, or that has none, is not an estimate', () => {
    const home = makeHome()
    const root = join(home.cache, 'measured')
    const config = { command: 'npx', args: ['measured-mcp'] }
    write(join(root, '.mcp.json'), { mcpServers: { m: config } })
    write(join(root, '.claude-plugin', 'plugin.json'), { name: 'measured' })
    write(join(home.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'measured@mkt': [{ scope: 'user', installPath: root }], 'vid@mkt': [{ scope: 'user', installPath: join(home.cache, 'vid') }] } })
    const items = byId(createClaudeAdapter({ home: home.home, project: null, env: {}, os: 'linux' }).inventory({ [measurementKey(config, { pluginRoot: root })]: { tools, at: '2026-11-09' } }))
    expect(items['claude:plugin:measured@mkt']!.estimated).toBeFalsy()
    expect(items['claude:plugin:vid@mkt']!.estimated).toBeFalsy()
  })
})
