// Server registrations of the person's (register and removeConnector, for the manager), noRouter, the Codex project
// [[skills.config]] and what `--measure` starts: plugin and project servers yes; turned off, remote and the
// controller's own connector no; the instructions text counted in the cost.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createController, REMOVED_FOLDER } from '../../src/core/node/controller/controller.ts'
import { createCodexAdapter } from '../../src/core/node/controller/codex.ts'
import { fingerprint, type McpConfig } from '../../src/core/node/controller/adapter.ts'
import type { MeasureOptions } from '../../src/core/node/controller/measure.ts'
import { measurementsFromDisk, measurementsToDisk } from '../../src/core/node/controller/store-format.ts'
import { estimateTokens, fullMcpCost, mcpNamesCost } from '../../src/core/controller/tokens.ts'
import { makeHome, skill, snapshot, write } from './fake-home.ts'

const NOW = () => new Date(2026, 11, 5, 9, 8, 7)
const read = (p: string) => readFileSync(p, 'utf8')
const json = (p: string) => JSON.parse(read(p))

function fresh({ project = true }: { project?: boolean } = {}) {
  const home = makeHome()
  const ctl = createController({ home: home.home, project: project ? home.project : null, env: {}, os: 'linux', now: NOW })
  const removed = (ai: string) => join(home.home, '.specialist-agent', REMOVED_FOLDER, ai, 'mcp')
  return { home, ctl, removed }
}

describe('register: a server of the person, only its key', { timeout: 30000 }, () => {
  it('Cursor: creates the folder and mcp.json, then never touches an existing key; not recorded in criados', () => {
    const { home, ctl } = fresh()
    rmSync(join(home.home, '.cursor'), { recursive: true, force: true })
    const file = join(home.home, '.cursor', 'mcp.json')
    const config = { command: 'npx', args: ['-y', 'new-mcp'], env: { TOKEN: 'abc' } }
    expect(ctl.register('cursor', 'new', config)).toEqual({ status: 'created', file })
    expect(json(file)).toEqual({ mcpServers: { new: config } })
    const text = read(file)
    expect(ctl.register('cursor', 'new', { command: 'other' })).toEqual({ status: 'exists', file })
    expect(read(file)).toBe(text)
    expect(ctl.library.read().created).toEqual([])
    // A change that empties the library removes what the controller created, never this registration.
    write(join(home.home, '.cursor', 'skills', 'cursor-web', 'SKILL.md'), skill('cursor-web', 'Tailwind landing pages.'))
    ctl.store(['cursor-web'], { ai: 'cursor' })
    expect(json(file).mcpServers['specialist-context']).toBeTruthy()
    ctl.unstore([], { ai: 'cursor', all: true })
    expect(json(file).mcpServers).toEqual({ new: config })
  })

  it('Cursor: the rest of an existing mcp.json stays, with its indentation', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    writeFileSync(file, '{\n    "mcpServers": {\n        "figma": { "url": "https://mcp.figma.com/mcp" }\n    },\n    "other": 1\n}\n')
    ctl.register('cursor', 'remote', { url: 'https://x.io/mcp' })
    expect(read(file)).toBe(JSON.stringify({ mcpServers: { figma: { url: 'https://mcp.figma.com/mcp' }, remote: { url: 'https://x.io/mcp' } }, other: 1 }, null, 4) + '\n')
  })

  it('Codex: appends the table (env as an inline table) and leaves the rest byte by byte; any form of the key counts', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.codex', 'config.toml')
    const before = read(file)
    expect(ctl.register('codex', 'new-one', { command: 'npx', args: ['-y', 'x-mcp'], env: { API_KEY: 'k' } }).status).toBe('created')
    expect(read(file)).toBe(before + '\n[mcp_servers.new-one]\ncommand = "npx"\nargs = ["-y", "x-mcp"]\nenv = { API_KEY = "k" }\n')
    const item = ctl.items('codex').find((i) => i.id === 'codex:mcp:new-one')!
    expect(item.manageable).toBe(true)
    expect(createCodexAdapter({ home: home.home, project: null, env: {}, os: 'linux' }).servers().find((s) => s.name === 'new-one')!.config).toEqual({ command: 'npx', args: ['-y', 'x-mcp'], env: { API_KEY: 'k' } })
    const now = read(file)
    expect(ctl.register('codex', 'blender', { command: 'x' }).status).toBe('exists')
    writeFileSync(file, now + '\n[mcp_servers]\ninline = { command = "npx" }\n')
    expect(ctl.register('codex', 'inline', { command: 'x' }).status).toBe('exists')
    expect(ctl.library.read().created).toEqual([])
  })

  it('Codex: creates config.toml when it is missing', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.codex', 'config.toml')
    rmSync(file)
    expect(ctl.register('codex', 'first', { url: 'https://x.io/mcp' }).status).toBe('created')
    expect(read(file)).toBe('[mcp_servers.first]\nurl = "https://x.io/mcp"\n')
  })

  it('a server with the same name in the library is not registered again; an unreadable file and a bad configuration fail and change nothing', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    ctl.store(['cursor:mcp:figma'], { ai: 'cursor', noRouter: true })
    const stored = read(file)
    expect(ctl.register('cursor', 'figma', { url: 'https://other' }).status).toBe('stored')
    expect(read(file)).toBe(stored)
    const bad = '{ "mcpServers": { }, }'
    writeFileSync(file, bad)
    expect(() => ctl.register('cursor', 'x', { command: 'x' })).toThrow(file)
    expect(read(file)).toBe(bad)
    expect(() => ctl.register('cursor', 'y', {} as McpConfig)).toThrow(/command or a url/)
    expect(() => ctl.register('cursor', '  ', { command: 'x' })).toThrow(/Invalid server name/)
    expect(read(file)).toBe(bad)
  })
})

describe('removeConnector: a copy first, then only that key', { timeout: 30000 }, () => {
  it('Cursor: the copy goes to removidos/<ai>/mcp/<name>-<date>.json with mode 600, and only the key leaves mcp.json', () => {
    const { home, ctl, removed } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    write(file, { mcpServers: { figma: { url: 'https://mcp.figma.com/mcp' }, keep: { command: 'npx', args: ['keep'] } }, other: true })
    const others = snapshot(home.root, (rel) => rel === 'home/.cursor/mcp.json' || rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
    const r = ctl.removeConnector('cursor', 'figma')
    expect(r).toEqual({ file, backup: join(removed('cursor'), 'figma-20261205-090807.json') })
    expect(json(r.backup)).toEqual({ url: 'https://mcp.figma.com/mcp' })
    if (process.platform !== 'win32') expect(statSync(r.backup).mode & 0o777).toBe(0o600)
    expect(json(file)).toEqual({ mcpServers: { keep: { command: 'npx', args: ['keep'] } }, other: true })
    expect(snapshot(home.root, (rel) => rel === 'home/.cursor/mcp.json' || rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))).toEqual(others)
    // Another removal of the same name in the same second keeps both copies.
    ctl.register('cursor', 'figma', { url: 'https://again' })
    expect(ctl.removeConnector('cursor', 'figma').backup).toBe(join(removed('cursor'), 'figma-20261205-090807-2.json'))
    // No router, no connector and nothing in the manifest.
    expect(ctl.library.read().created).toEqual([])
    expect(existsSync(join(home.home, '.cursor', 'skills', 'specialist-context-router'))).toBe(false)
  })

  it('Codex: the table and its subtables go, the rest of config.toml stays byte by byte', () => {
    const { home, ctl, removed } = fresh()
    const file = join(home.home, '.codex', 'config.toml')
    const base = 'model = "gpt-5"\n\n[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]\n\n'
    const block = '[mcp_servers.withenv]\ncommand = "npx"\nargs = ["w"]\n\n[mcp_servers.withenv.env]\nTOKEN = "abc"\n\n'
    const after = '[mcp_servers.after]\ncommand = "x"\n'
    writeFileSync(file, base + block + after)
    const r = ctl.removeConnector('codex', 'withenv')
    expect(read(file)).toBe(base + after)
    expect(r.backup).toBe(join(removed('codex'), 'withenv-20261205-090807.json'))
    expect(json(r.backup)).toEqual({ command: 'npx', args: ['w'], env: { TOKEN: 'abc' } })
  })

  it('refuses, changing nothing: missing, in the library, inline, the controller connector, a project server, an unreadable file', () => {
    const { home, ctl, removed } = fresh()
    const snap = () => snapshot(home.root)
    const codexFile = join(home.home, '.codex', 'config.toml')
    write(join(home.home, '.cursor', 'mcp.json'), { mcpServers: { figma: { url: 'https://mcp.figma.com/mcp' }, 'specialist-context': { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] } } })
    writeFileSync(codexFile, read(codexFile) + '\n[mcp_servers]\ninline = { command = "npx" }\n')
    ctl.store(['codex:mcp:blender'], { ai: 'codex', noRouter: true })
    write(join(home.project, '.cursor', 'mcp.json'), { mcpServers: { proj: { command: 'node', args: ['p.js'] } } })
    const before = snap()
    expect(() => ctl.removeConnector('cursor', 'missing')).toThrow(/Could not find the missing server/)
    expect(() => ctl.removeConnector('codex', 'blender')).toThrow(/is in the library: return it first/)
    expect(() => ctl.removeConnector('codex', 'inline')).toThrow(/inline table/)
    expect(() => ctl.removeConnector('cursor', 'specialist-context')).toThrow(/cannot be removed/)
    expect(() => ctl.removeConnector('cursor', 'proj')).toThrow(/Could not find/)
    expect(snap()).toEqual(before)
    const cursorFile = join(home.home, '.cursor', 'mcp.json')
    writeFileSync(cursorFile, '{ "mcpServers": { "figma": {} }, }')
    expect(() => ctl.removeConnector('cursor', 'figma')).toThrow(cursorFile)
    expect(read(cursorFile)).toBe('{ "mcpServers": { "figma": {} }, }')
    expect(existsSync(removed('cursor'))).toBe(false)
  })

  it('a copy that cannot be written stops before the configuration changes', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    const before = read(file)
    // The folder of the copies is taken by a file: the copy cannot be written.
    write(join(home.home, '.specialist-agent', REMOVED_FOLDER), 'not a folder')
    expect(() => ctl.removeConnector('cursor', 'figma')).toThrow()
    expect(read(file)).toBe(before)
  })
})

describe('noRouter: store and return move only the items', { timeout: 30000 }, () => {
  it('no router or connector is created when storing, and none removed when the library empties', () => {
    const { home, ctl } = fresh()
    const router = join(home.home, '.claude', 'skills', 'specialist-context-router', 'SKILL.md')
    const [r] = ctl.store(['frontend-ui'], { ai: 'claude', noRouter: true })
    expect(r!.router).toEqual([])
    expect(existsSync(router)).toBe(false)
    expect(json(join(home.home, '.claude.json')).mcpServers['specialist-context']).toBeUndefined()
    expect(ctl.library.read().created).toEqual([])
    // A router created by an earlier change stays when the window empties the library.
    ctl.store(['sql-helper'], { ai: 'claude' })
    expect(existsSync(router)).toBe(true)
    const [d] = ctl.unstore([], { ai: 'claude', all: true, noRouter: true })
    expect(d!.router).toEqual([])
    expect(ctl.library.read().stored).toEqual([])
    expect(existsSync(router)).toBe(true)
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })
})

describe('Codex [[skills.config]] of the project', { timeout: 30000 }, () => {
  it('turns off a user skill by name or by a path relative to the project, and the last entry wins', () => {
    const { home } = fresh()
    const codex = (project: string | null) => Object.fromEntries(createCodexAdapter({ home: home.home, project, env: {}, os: 'linux' }).inventory({}).map((i) => [i.id, i]))
    write(join(home.home, '.agents', 'skills', 'by-path', 'SKILL.md'), skill('by-path', 'Turned off by path.'))
    write(join(home.project, '.agents', 'skills', 'proj', 'SKILL.md'), skill('proj', 'A project skill.'))
    write(
      join(home.project, '.codex', 'config.toml'),
      ['[[skills.config]]', 'name = "codex-data"', 'enabled = false', '', '[[skills.config]]', 'name = "skill-off"', 'enabled = true', '', '[[skills.config]]', 'name = "proj"', 'enabled = false', ''].join('\n'),
    )
    const items = codex(home.project)
    expect(items['codex:skill:codex-data']).toMatchObject({ enabled: false, tokens: 0 })
    // The user turned skill-off off; the project turns it back on.
    expect(items['codex:skill:skill-off']!.enabled).toBe(true)
    expect(items['codex:projeto:skill:proj']!.enabled).toBe(false)
    // Without the open project, only the user's entries count.
    expect(codex(null)['codex:skill:codex-data']!.enabled).toBe(true)
    expect(codex(null)['codex:skill:skill-off']!.enabled).toBe(false)
    const rel = join('..', 'home', '.agents', 'skills', 'by-path', 'SKILL.md').replace(/\\/g, '/')
    write(join(home.project, '.codex', 'config.toml'), `[[skills.config]]\npath = "${rel}"\nenabled = false\n`)
    expect(codex(home.project)['codex:skill:by-path']!.enabled).toBe(false)
  })
})

describe('--measure: what is started', { timeout: 30000 }, () => {
  const TOOLS = [{ name: 't', description: 'Does t.', inputSchema: { type: 'object' } }]
  const INSTRUCTIONS = 'Use t before anything else.'

  function scenario() {
    const s = fresh()
    const { home } = s
    // Claude Code: postgres turned off in this project; the project's .mcp.json server not approved yet.
    const cj = json(join(home.home, '.claude.json'))
    cj.projects[home.project.replace(/\\/g, '/')].disabledMcpServers = ['postgres']
    write(join(home.home, '.claude.json'), cj)
    // A plugin that is on (its server uses ${CLAUDE_PLUGIN_ROOT}) and one that is off.
    for (const [name, on] of [['srv', true], ['offp', false]] as const) {
      const root = join(home.cache, name)
      write(join(root, '.claude-plugin', 'plugin.json'), { name })
      write(join(root, '.mcp.json'), { mcpServers: { [`${name}-server`]: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.js'] } } })
      const installed = json(join(home.home, '.claude', 'plugins', 'installed_plugins.json'))
      installed.plugins[`${name}@mkt`] = [{ scope: 'user', installPath: root }]
      write(join(home.home, '.claude', 'plugins', 'installed_plugins.json'), installed)
      const settings = json(join(home.home, '.claude', 'settings.json'))
      settings.enabledPlugins[`${name}@mkt`] = on
      write(join(home.home, '.claude', 'settings.json'), settings)
    }
    // Cursor: a remote server (figma), the controller's connector, the same configuration as Codex's blender, a project server.
    write(join(home.home, '.cursor', 'mcp.json'), { mcpServers: { figma: { url: 'https://mcp.figma.com/mcp' }, 'specialist-context': { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] }, blender2: { command: 'uvx', args: ['blender-mcp'] }, offc: { command: 'x', disabled: true } } })
    write(join(home.project, '.cursor', 'mcp.json'), { mcpServers: { projcur: { command: 'node', args: ['p.js'] } } })
    // Codex: blender on, idle off (enabled = false), and a project server.
    write(join(home.project, '.codex', 'config.toml'), '[mcp_servers.projcodex]\ncommand = "node"\nargs = ["c.js"]\n')
    const calls: { config: McpConfig; options: MeasureOptions }[] = []
    const measure = async (config: McpConfig, options: MeasureOptions) => {
      calls.push({ config, options })
      return { tools: TOOLS, instructions: INSTRUCTIONS }
    }
    return { ...s, calls, measure }
  }

  it('starts user, project and plugin servers that are on; skips the turned off, the remote and its own connector', async () => {
    const { home, ctl, calls, measure } = scenario()
    const results = await ctl.measure(['claude', 'cursor', 'codex'], { measure })
    const started = results.filter((r) => !r.skipped).map((r) => (r.plugin ? `${r.plugin}/${r.name}` : r.name))
    expect(started.sort()).toEqual(['blender2', 'local1', 'playwright', 'projcodex', 'projcur', 'srv@mkt/srv-server'].sort())
    expect(results.filter((r) => r.skipped === 'off').map((r) => r.name).sort()).toEqual(['idle', 'offc', 'offp-server', 'postgres', 'shared'])
    expect(results.filter((r) => r.skipped === 'remote').map((r) => r.name)).toEqual(['figma'])
    expect(results.some((r) => r.name === 'specialist-context')).toBe(false)
    // The plugin server runs with its folder; a project server runs from the project folder; a user one as is.
    expect(calls.find((c) => c.config.args?.[0] === '${CLAUDE_PLUGIN_ROOT}/server.js')!.options).toEqual({ pluginRoot: join(home.cache, 'srv') })
    expect(calls.find((c) => c.config.args?.[0] === 'p.js')!.options).toEqual({ cwd: home.project })
    expect(calls.find((c) => c.config.args?.[0] === '@playwright/mcp@latest')!.options).toEqual({})
    // The same configuration in two AIs (Codex blender, Cursor blender2) starts once.
    expect(calls.filter((c) => c.config.command === 'uvx')).toHaveLength(1)
  })

  it('an approved .mcp.json server is measured; the instructions text enters the cost, with and without tool search', async () => {
    const { home, ctl, measure } = scenario()
    write(join(home.project, '.claude', 'settings.json'), { enabledMcpjsonServers: ['shared'] })
    const results = await ctl.measure(['claude', 'codex'], { measure })
    expect(results.find((r) => r.name === 'shared')).toEqual({ name: 'shared', tools: 1 })
    const saved = json(join(home.home, '.specialist-agent', 'mcp-medidas.json'))
    expect(saved[fingerprint({ command: 'uvx', args: ['blender-mcp'] })]).toMatchObject({ ferramentas: [{ name: 't' }], instrucoes: INSTRUCTIONS })
    const codexBlender = ctl.items('codex').find((i) => i.id === 'codex:mcp:blender')!
    expect(codexBlender.tokens).toBe(fullMcpCost(TOOLS) + estimateTokens(INSTRUCTIONS))
    const playwright = ctl.items('claude').find((i) => i.id === 'claude:mcp:playwright')!
    expect(playwright.tokens).toBe(mcpNamesCost('playwright', TOOLS) + estimateTokens(INSTRUCTIONS))
    // The plugin's connector is measured now: the plugin is no longer an estimate.
    expect(ctl.items('claude').find((i) => i.id === 'claude:plugin:srv@mkt')!.estimated).toBeFalsy()
  })

  it('a real server: ${CLAUDE_PLUGIN_ROOT} becomes the plugin folder and the instructions of initialize are kept', async () => {
    const { home, ctl } = fresh({ project: false })
    write(join(home.home, '.claude.json'), {})
    const root = join(home.cache, 'live')
    write(join(root, 'server.mjs'), LIVE_SERVER)
    write(join(root, '.claude-plugin', 'plugin.json'), { name: 'live' })
    write(join(root, '.mcp.json'), { mcpServers: { live: { command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'] } } })
    write(join(home.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'live@mkt': [{ scope: 'user', installPath: root }] } })
    expect(await ctl.measure(['claude'])).toEqual([{ name: 'live', plugin: 'live@mkt', tools: 1 }])
    const saved = Object.values(json(join(home.home, '.specialist-agent', 'mcp-medidas.json')))[0] as { ferramentas: { name: string }[]; instrucoes: string }
    expect(saved.ferramentas.map((x) => x.name)).toEqual(['rooted'])
    expect(saved.instrucoes).toBe('Call rooted first.')
    // The configuration (with the plugin path) is never written.
    expect(read(join(home.home, '.specialist-agent', 'mcp-medidas.json'))).not.toContain('server.mjs')
    const plugin = ctl.items('claude').find((i) => i.id === 'claude:plugin:live@mkt')!
    expect(plugin.estimated).toBeFalsy()
    expect(plugin.tokens).toBe(mcpNamesCost('live', [{ name: 'rooted' }]) + estimateTokens('Call rooted first.'))
  })

  it('mcp-medidas.json keeps instrucoes only when there is a text, and reads the files written before it', () => {
    const m = measurementsFromDisk({ a: { ferramentas: [{ name: 'x' }], em: 'd' }, b: { ferramentas: [], em: 'd', instrucoes: 'Hi' }, c: { ferramentas: [], instrucoes: '' } })
    expect(m).toEqual({ a: { tools: [{ name: 'x' }], at: 'd' }, b: { tools: [], at: 'd', instructions: 'Hi' }, c: { tools: [], at: '' } })
    expect(measurementsToDisk(m)).toEqual({ a: { ferramentas: [{ name: 'x' }], em: 'd' }, b: { ferramentas: [], em: 'd', instrucoes: 'Hi' }, c: { ferramentas: [], em: '' } })
  })
})

// Answers with its instructions, and names its tool after CLAUDE_PLUGIN_ROOT and the script path it was started with.
const LIVE_SERVER = `
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
const rl = createInterface({ input: process.stdin })
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
const rooted = !!process.env.CLAUDE_PLUGIN_ROOT && existsSync(process.env.CLAUDE_PLUGIN_ROOT + '/server.mjs') && !process.argv[1].includes('CLAUDE_PLUGIN_ROOT')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'live', version: '1' }, instructions: 'Call rooted first.' } })
  if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: rooted ? 'rooted' : 'not-rooted', inputSchema: { type: 'object' } }] } })
})
`
