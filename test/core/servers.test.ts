// Server registrations of the person's (register and removeConnector, for the manager), noRouter, the Codex project
// [[skills.config]] and what `--measure` starts: plugin and project servers yes; turned off, remote and the
// controller's own connector no; the instructions text counted in the cost.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createController, REMOVED_FOLDER, type Controller } from '../../src/core/node/controller/controller.ts'
import { createCodexAdapter } from '../../src/core/node/controller/codex.ts'
import { fingerprint, measurementKey, type McpConfig } from '../../src/core/node/controller/adapter.ts'
import { context } from '../../src/cli/commands/context.ts'
import type { MeasureOptions } from '../../src/core/node/controller/measure.ts'
import { measurementsFromDisk, measurementsToDisk } from '../../src/core/node/controller/store-format.ts'
import { estimateTokens, fullMcpCost, mcpNamesCost } from '../../src/core/controller/tokens.ts'
import { makeHome, removeRouter, skill, snapshot, write } from './fake-home.ts'

// The real node:fs, with a spy on renameSync: a test makes one write fail to see the undo.
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, renameSync: vi.fn(real.renameSync) }
})
const fsReal = await vi.importActual<typeof import('node:fs')>('node:fs')
afterEach(() => vi.mocked(renameSync).mockImplementation(fsReal.renameSync))

/** The user's config.toml trusts the open project, as Codex writes it. */
const trustProject = (home: { home: string; project: string }) => {
  const file = join(home.home, '.codex', 'config.toml')
  writeFileSync(file, read(file) + `\n[projects.${JSON.stringify(home.project)}]\ntrust_level = "trusted"\n`)
}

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
  it('Cursor: creates mcp.json, then never touches an existing key; not recorded in created', () => {
    const { home, ctl } = fresh()
    rmSync(join(home.home, '.cursor'), { recursive: true, force: true })
    const file = join(home.home, '.cursor', 'mcp.json')
    const config = { command: 'npx', args: ['-y', 'new-mcp'], env: { TOKEN: 'abc' } }
    // Cursor is not on this computer: nothing is created (a ~/.cursor folder would make it count as present).
    expect(() => ctl.register('cursor', 'new', config)).toThrow(/Cursor is not on this computer/)
    expect(existsSync(join(home.home, '.cursor'))).toBe(false)
    mkdirSync(join(home.home, '.cursor'))
    expect(ctl.register('cursor', 'new', config)).toEqual({ status: 'created', file })
    expect(json(file)).toEqual({ mcpServers: { new: config } })
    const text = read(file)
    expect(ctl.register('cursor', 'new', { command: 'other' })).toEqual({ status: 'exists', file })
    expect(read(file)).toBe(text)
    expect(ctl.library.read().created).toEqual([])
    // Taking out what the controller created never takes this registration.
    write(join(home.home, '.cursor', 'skills', 'cursor-web', 'SKILL.md'), skill('cursor-web', 'Tailwind landing pages.'))
    ctl.store(['cursor-web'], { ai: 'cursor' })
    expect(json(file).mcpServers['specialist-context']).toBeTruthy()
    ctl.unstore([], { ai: 'cursor', all: true })
    removeRouter(ctl)
    expect(json(file).mcpServers).toEqual({ new: config })
  })

  it('Cursor: the rest of an existing mcp.json stays byte by byte, comments included', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    writeFileSync(file, '{\n    "mcpServers": {\n        "figma": { "url": "https://mcp.figma.com/mcp" } // design\n    },\n    "other": 1\n}\n')
    ctl.register('cursor', 'remote', { url: 'https://x.io/mcp' })
    expect(read(file)).toBe('{\n    "mcpServers": {\n        "figma": { "url": "https://mcp.figma.com/mcp" }, // design\n        "remote": {\n            "url": "https://x.io/mcp"\n        }\n    },\n    "other": 1\n}\n')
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

  it('Claude Code: only mcpServers.<name> changes in ~/.claude.json; the rest of the file stays', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.claude.json')
    const before = json(file)
    const config = { type: 'stdio', command: 'npx', args: ['-y', 'new-mcp'] }
    expect(ctl.register('claude', 'new', config)).toEqual({ status: 'created', file })
    expect(json(file)).toEqual({ ...before, mcpServers: { ...before.mcpServers, new: config } })
    // A name that only a project entry has is still free for the user: the project entry is not touched.
    expect(ctl.register('claude', 'local1', { command: 'node', args: ['user.js'] }).status).toBe('created')
    expect(json(file).projects).toEqual(before.projects)
    expect(ctl.register('claude', 'playwright', { command: 'x' }).status).toBe('exists')
    expect(json(file).mcpServers.playwright).toEqual(before.mcpServers.playwright)
  })

  it('a server with the same name in the library is not registered again; an unreadable file and a bad configuration fail and change nothing', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    ctl.store(['cursor:mcp:figma'], { ai: 'cursor', noRouter: true })
    const stored = read(file)
    expect(ctl.register('cursor', 'figma', { url: 'https://other' }).status).toBe('stored')
    expect(read(file)).toBe(stored)
    const bad = '{ "mcpServers": { } '
    writeFileSync(file, bad)
    expect(() => ctl.register('cursor', 'x', { command: 'x' })).toThrow(file)
    expect(read(file)).toBe(bad)
    expect(() => ctl.register('cursor', 'y', {} as McpConfig)).toThrow(/command or a url/)
    expect(() => ctl.register('cursor', 'y', { command: '  ' })).toThrow(/command or a url/)
    expect(() => ctl.register('cursor', 'y', { command: '', url: '' })).toThrow(/command or a url/)
    expect(() => ctl.register('cursor', 'specialist-context', { command: 'npx' })).toThrow(/controller's own connector/)
    expect(() => ctl.register('cursor', '  ', { command: 'x' })).toThrow(/Invalid server name/)
    expect(read(file)).toBe(bad)
  })
})

describe('removeConnector: a copy first, then only that key', { timeout: 30000 }, () => {
  it('Cursor: the copy goes to removed/<ai>/mcp/<name>-<date>.json with mode 600, and only the key leaves mcp.json', () => {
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

  it('Claude Code: the copy first, then only the key leaves ~/.claude.json; a project entry server is refused', () => {
    const { home, ctl, removed } = fresh()
    const file = join(home.home, '.claude.json')
    const before = json(file)
    const r = ctl.removeConnector('claude', 'playwright')
    expect(r).toEqual({ file, backup: join(removed('claude'), 'playwright-20261205-090807.json') })
    expect(json(r.backup)).toEqual(before.mcpServers.playwright)
    const { playwright: _, ...rest } = before.mcpServers
    expect(json(file)).toEqual({ ...before, mcpServers: rest })
    const now = read(file)
    expect(() => ctl.removeConnector('claude', 'local1')).toThrow(/Could not find the local1 server/)
    expect(read(file)).toBe(now)
  })

  it('Codex: comments above the next table stay; dotted keys nest in the copy; [[...]] lists under the server are refused', () => {
    const { home, ctl, removed } = fresh()
    const file = join(home.home, '.codex', 'config.toml')
    const head = 'model = "gpt-5"\n\n'
    const tail = '# blender for 3D\n[mcp_servers.blender]\ncommand = "uvx"\n'
    writeFileSync(file, head + '[mcp_servers.dotted]\ncommand = "npx"\nenv.TOKEN = "abc"\n\n' + tail)
    const r = ctl.removeConnector('codex', 'dotted')
    expect(read(file)).toBe(head + tail)
    expect(json(r.backup)).toEqual({ command: 'npx', env: { TOKEN: 'abc' } })
    const withList = head + '[mcp_servers.listed]\ncommand = "npx"\n\n[[mcp_servers.listed.extra]]\nx = 1\n\n' + tail
    writeFileSync(file, withList)
    expect(() => ctl.removeConnector('codex', 'listed')).toThrow(/lists under it/)
    expect(read(file)).toBe(withList)
    expect(readdirSync(removed('codex'))).toEqual([r.backup.split(/[\\/]/).pop()])
  })

  it('a configuration that cannot be written after the copy: the copy goes and the configuration stays', () => {
    const { home, ctl, removed } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    const before = read(file)
    vi.mocked(renameSync).mockImplementation((from, to) => {
      if (String(to) === file) throw Object.assign(new Error('EPERM: the file is locked'), { code: 'EPERM' })
      return fsReal.renameSync(from, to)
    })
    expect(() => ctl.removeConnector('cursor', 'figma')).toThrow(/EPERM/)
    expect(read(file)).toBe(before)
    expect(existsSync(removed('cursor')) ? readdirSync(removed('cursor')) : []).toEqual([])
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
    writeFileSync(cursorFile, '{ "mcpServers": { "figma": {} } ')
    expect(() => ctl.removeConnector('cursor', 'figma')).toThrow(cursorFile)
    expect(read(cursorFile)).toBe('{ "mcpServers": { "figma": {} } ')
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
    trustProject(home)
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
    expect(items['codex:project:skill:proj']!.enabled).toBe(false)
    // Without the open project, only the user's entries count.
    expect(codex(null)['codex:skill:codex-data']!.enabled).toBe(true)
    expect(codex(null)['codex:skill:skill-off']!.enabled).toBe(false)
    const rel = join('..', 'home', '.agents', 'skills', 'by-path', 'SKILL.md').replace(/\\/g, '/')
    write(join(home.project, '.codex', 'config.toml'), `[[skills.config]]\npath = "${rel}"\nenabled = false\n`)
    expect(codex(home.project)['codex:skill:by-path']!.enabled).toBe(false)
  })

  it('a project Codex does not trust: its config.toml is not read (skills.config and servers)', () => {
    const { home } = fresh()
    const codex = () => Object.fromEntries(createCodexAdapter({ home: home.home, project: home.project, env: {}, os: 'linux' }).inventory({}).map((i) => [i.id, i]))
    write(join(home.project, '.codex', 'config.toml'), '[[skills.config]]\nname = "codex-data"\nenabled = false\n\n[mcp_servers.projcodex]\ncommand = "node"\nargs = ["c.js"]\n')
    expect(codex()['codex:skill:codex-data']!.enabled).toBe(true)
    expect(codex()['codex:project:mcp:projcodex']).toMatchObject({ enabled: false, tokens: 0 })
    // trust_level = "untrusted" is not trusted either.
    const file = join(home.home, '.codex', 'config.toml')
    const base = read(file)
    writeFileSync(file, base + `\n[projects.${JSON.stringify(home.project)}]\ntrust_level = "untrusted"\n`)
    expect(codex()['codex:skill:codex-data']!.enabled).toBe(true)
    writeFileSync(file, base)
    trustProject(home)
    expect(codex()['codex:skill:codex-data']!.enabled).toBe(false)
    expect(codex()['codex:project:mcp:projcodex']!.enabled).toBe(true)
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

  it('starts user, project and plugin servers that are on; skips the turned off, the remote, the unapproved project ones and its own connector', async () => {
    const { home, ctl, calls, measure } = scenario()
    const cursor = json(join(home.home, '.cursor', 'mcp.json'))
    write(join(home.home, '.cursor', 'mcp.json'), { mcpServers: { ...cursor.mcpServers, broken: {}, 'specialist-agent': { command: 'npx', args: ['-y', 'specialist-agent', 'mcp'] } } })
    const results = await ctl.measure(['claude', 'cursor', 'codex'], { measure, listSkipped: true })
    const label = (r: { name: string; plugin?: string }) => (r.plugin ? `${r.plugin}/${r.name}` : r.name)
    const started = results.filter((r) => !r.skipped && !r.sameAs && !r.error).map(label)
    expect(started.sort()).toEqual(['blender2', 'local1', 'playwright', 'srv@mkt/srv-server'].sort())
    expect(results.filter((r) => r.skipped === 'off').map((r) => r.name).sort()).toEqual(['idle', 'offc', 'offp-server', 'postgres', 'shared'])
    expect(results.filter((r) => r.skipped === 'remote').map((r) => r.name)).toEqual(['figma'])
    // Cursor's .cursor/mcp.json and the config.toml of a project Codex does not trust come with the repository.
    expect(results.filter((r) => r.skipped === 'untrusted').map((r) => r.name).sort()).toEqual(['projcodex', 'projcur'])
    expect(calls.some((c) => ['p.js', 'c.js'].includes(c.config.args?.[0] ?? ''))).toBe(false)
    // Neither command nor url: an error, never "remote".
    expect(results.find((r) => r.name === 'broken')).toEqual({ name: 'broken', error: 'The configuration of broken needs a command or a url.' })
    // Its own connector and the manager's are never started nor listed.
    expect(results.some((r) => r.name === 'specialist-context' || r.name === 'specialist-agent')).toBe(false)
    // The plugin server runs with its folder; a project server runs from the project folder; a user one as is.
    expect(calls.find((c) => c.config.args?.[0] === '${CLAUDE_PLUGIN_ROOT}/server.js')!.options).toEqual({ pluginRoot: join(home.cache, 'srv') })
    expect(calls.find((c) => c.config.args?.[0] === 'x.js')!.options).toEqual({ cwd: home.project })
    expect(calls.find((c) => c.config.args?.[0] === '@playwright/mcp@latest')!.options).toEqual({})
    // The same configuration in two AIs (Codex blender, Cursor blender2) starts once; the other comes back with its answer.
    expect(calls.filter((c) => c.config.command === 'uvx')).toHaveLength(1)
    expect(results.find((r) => r.name === 'blender')).toEqual({ name: 'blender', tools: 1, sameAs: 'blender2' })
    // Without listSkipped, only what was measured (or failed) comes back.
    expect((await ctl.measure(['claude', 'cursor', 'codex'], { measure })).some((r) => r.skipped)).toBe(false)
  })

  it('the project servers start from the project folder once Codex trusts the project, or with trustProject', async () => {
    const { home, ctl, calls, measure } = scenario()
    trustProject(home)
    const results = await ctl.measure(['cursor', 'codex'], { measure, listSkipped: true })
    expect(results.filter((r) => r.skipped === 'untrusted').map((r) => r.name)).toEqual(['projcur'])
    expect(calls.find((c) => c.config.args?.[0] === 'c.js')!.options).toEqual({ cwd: home.project })
    calls.length = 0
    await ctl.measure(['cursor'], { measure, trustProject: true })
    expect(calls.find((c) => c.config.args?.[0] === 'p.js')!.options).toEqual({ cwd: home.project })
  })

  it('two plugins with the same configuration as written are started and costed apart', async () => {
    const { home, ctl } = fresh({ project: false })
    write(join(home.home, '.claude.json'), {})
    const installed: Record<string, unknown> = {}
    for (const name of ['one', 'two']) {
      const root = join(home.cache, name)
      write(join(root, '.claude-plugin', 'plugin.json'), { name })
      write(join(root, '.mcp.json'), { mcpServers: { server: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/dist/index.js'] } } })
      installed[`${name}@mkt`] = [{ scope: 'user', installPath: root }]
    }
    write(join(home.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: installed })
    // Each plugin answers with as many tools as letters in its folder name.
    const measure = async (_: McpConfig, options: MeasureOptions) => ({ tools: [...options.pluginRoot!.split(/[\\/]/).pop()!].map((x, i) => ({ name: `${x}${i}` })) })
    const results = await ctl.measure(['claude'], { measure })
    expect(results.map((r) => [r.plugin, r.tools, r.sameAs])).toEqual([
      ['one@mkt', 3, undefined],
      ['two@mkt', 3, undefined],
    ])
    const saved = json(join(home.home, '.specialist-agent', 'mcp-measurements.json'))
    const config = { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/dist/index.js'] }
    expect(saved[measurementKey(config, { pluginRoot: join(home.cache, 'one') })].tools.map((x: { name: string }) => x.name)).toEqual(['o0', 'n1', 'e2'])
    expect(saved[measurementKey(config, { pluginRoot: join(home.cache, 'two') })].tools.map((x: { name: string }) => x.name)).toEqual(['t0', 'w1', 'o2'])
    const plugin = (id: string) => ctl.items('claude').find((i) => i.id === `claude:plugin:${id}`)!
    expect(plugin('one@mkt').estimated).toBeFalsy()
    expect(plugin('two@mkt').estimated).toBeFalsy()
    expect(plugin('one@mkt').tokens).toBe(mcpNamesCost('server', [{ name: 'o0' }, { name: 'n1' }, { name: 'e2' }]))
    expect(plugin('two@mkt').tokens).toBe(mcpNamesCost('server', [{ name: 't0' }, { name: 'w1' }, { name: 'o2' }]))
  })

  it('starts at most 4 servers at the same time', async () => {
    const { home, ctl } = fresh({ project: false })
    write(join(home.home, '.claude.json'), { mcpServers: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, { command: 'node', args: [`s${i}.js`] }])) })
    let running = 0
    let most = 0
    const measure = async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 10))
      running--
      return { tools: [] }
    }
    expect(await ctl.measure(['claude'], { measure })).toHaveLength(9)
    expect(most).toBe(4)
  })
  it('an approved .mcp.json server is measured; the instructions text enters the cost, with and without tool search', async () => {
    const { home, ctl, measure } = scenario()
    write(join(home.project, '.claude', 'settings.json'), { enabledMcpjsonServers: ['shared'] })
    const results = await ctl.measure(['claude', 'codex'], { measure })
    expect(results.find((r) => r.name === 'shared')).toEqual({ name: 'shared', tools: 1 })
    const saved = json(join(home.home, '.specialist-agent', 'mcp-measurements.json'))
    expect(saved[fingerprint({ command: 'uvx', args: ['blender-mcp'] })]).toMatchObject({ tools: [{ name: 't' }], instructions: INSTRUCTIONS })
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
    const saved = Object.values(json(join(home.home, '.specialist-agent', 'mcp-measurements.json')))[0] as { tools: { name: string }[]; instructions: string }
    expect(saved.tools.map((x) => x.name)).toEqual(['rooted'])
    expect(saved.instructions).toBe('Call rooted first.')
    // The configuration (with the plugin path) is never written.
    expect(read(join(home.home, '.specialist-agent', 'mcp-measurements.json'))).not.toContain('server.mjs')
    const plugin = ctl.items('claude').find((i) => i.id === 'claude:plugin:live@mkt')!
    expect(plugin.estimated).toBeFalsy()
    expect(plugin.tokens).toBe(mcpNamesCost('live', [{ name: 'rooted' }]) + estimateTokens('Call rooted first.'))
  })

  it('mcp-measurements.json keeps instructions only when there is a text, and reads the files written before it', () => {
    const m = measurementsFromDisk({ a: { tools: [{ name: 'x' }], at: 'd' }, b: { tools: [], at: 'd', instructions: 'Hi' }, c: { tools: [], instructions: '' } })
    expect(m).toEqual({ a: { tools: [{ name: 'x' }], at: 'd' }, b: { tools: [], at: 'd', instructions: 'Hi' }, c: { tools: [], at: '' } })
    expect(measurementsToDisk(m)).toEqual({ a: { tools: [{ name: 'x' }], at: 'd' }, b: { tools: [], at: 'd', instructions: 'Hi' }, c: { tools: [], at: '' } })
  })
})

describe('context --measure in the terminal', { timeout: 30000 }, () => {
  /** The terminal lines of `context --measure` with a controller whose measure() answers these results. */
  async function lines(lang: 'en' | 'pt') {
    const { ctl } = fresh()
    const results = [
      { name: 'playwright', tools: 21 },
      { name: 'srv-server', plugin: 'srv@mkt', tools: 3 },
      { name: 'blender', tools: 4, sameAs: 'blender2' },
      { name: 'broken', error: 'the server did not answer in time' },
      { name: 'postgres', skipped: 'off' as const },
      { name: 'offp-server', plugin: 'offp@mkt', skipped: 'off' as const },
      { name: 'figma', skipped: 'remote' as const },
      { name: 'figma', skipped: 'remote' as const },
      { name: 'projcur', skipped: 'untrusted' as const },
    ]
    let asked: unknown
    const stub = { ...ctl, measure: async (_: unknown, options: unknown) => ((asked = options), results) } as unknown as Controller
    const out: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((l?: unknown) => void out.push(String(l ?? '').replace(/\x1b\[\d+m/g, '')))
    const before = process.env.SPECIALIST_LANG
    process.env.SPECIALIST_LANG = lang
    try {
      await context(stub, { measure: true, ai: 'claude' })
    } finally {
      if (before === undefined) delete process.env.SPECIALIST_LANG
      else process.env.SPECIALIST_LANG = before
      log.mockRestore()
    }
    expect(asked).toEqual({ listSkipped: true })
    return out.map((l) => l.trim())
  }

  it('lists what was measured, with the plugin, and one line per reason for the rest (each name once)', async () => {
    const out = await lines('en')
    expect(out).toContain('playwright: 21 tools')
    expect(out).toContain('srv@mkt › srv-server: 3 tools')
    expect(out).toContain('blender: 4 tools')
    expect(out).toContain('broken: the server did not answer in time')
    expect(out).toContain('Turned off, not started: postgres, offp@mkt › offp-server')
    expect(out).toContain('Remote, they stay on the estimate: figma')
    expect(out).toContain("From the project's own files, not started (you never approved them): projcur")
    expect(out.some((l) => l.startsWith('postgres:') || l.startsWith('figma:') || l.startsWith('projcur:'))).toBe(false)
  })

  it('in Portuguese', async () => {
    const out = await lines('pt')
    expect(out).toContain('playwright: 21 ferramentas')
    expect(out).toContain('Desligados, não liguei: postgres, offp@mkt › offp-server')
    expect(out).toContain('Remotos, ficam na estimativa: figma')
    expect(out).toContain('Vêm dos arquivos do projeto e você nunca aprovou, não liguei: projcur')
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
