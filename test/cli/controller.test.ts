// The controller in the terminal (context, library, profile) and in the MCP connector (find_skills, load_skill,
// activate_profile, --compact). Everything in a fake user home: the real ~/.claude, ~/.cursor and ~/.codex are not
// touched.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createController } from '../../src/core/node/controller/controller.ts'
import { snapshot, makeHome, removeRouter, write } from '../core/fake-home.ts'
import type { Ai } from '../../src/core/controller/types.ts'
import { checkFlags, parseArgs, UsageError, COMMANDS } from '../../src/cli/args.ts'
import { aiOfClient, parseAi } from '../../src/cli/controller.ts'
import { handleMessage } from '../../src/cli/mcp/server.ts'
import { createTools, prune, toolList, TOOLS } from '../../src/cli/mcp/tools.ts'
import { catalog } from '../core/fake-catalog.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli', 'main.ts')

/** Runs the real terminal with the fake home as the user's home and the fake project as the current folder. */
function run(home: ReturnType<typeof makeHome>, ...args: string[]) {
  const env = { ...process.env, NO_COLOR: '1', HOME: home.home, USERPROFILE: home.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', ENABLE_TOOL_SEARCH: '', SPECIALIST_CATALOG_URL: '', SPECIALIST_LANG: 'en' }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: home.project, timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

/** The router and the connector stay when the library empties: without them, the files are as before. */
const takeRouterOut = (home: ReturnType<typeof makeHome>) => removeRouter(createController({ home: home.home, project: home.project, env: {} }))

describe('arguments', () => {
  it('English commands and options only: the Portuguese names are unknown', () => {
    expect(COMMANDS.context).toBe('context')
    for (const old of ['conector', 'contexto', 'biblioteca', 'perfil', 'perfis', 'sugerir', 'gancho', 'automatico', 'automático', 'ajuda', 'versao', 'versão']) expect(COMMANDS[old], old).toBeUndefined()
    expect(parseArgs(['profile', 'video', '--ai', 'cursor', '--simulate']).flags).toEqual({ ai: 'cursor', simulate: true })
    expect(parseArgs(['x', '--all', '--measure', '--restore', '--compact', '--project', '--hook', '--yes', '--dry-run']).flags).toEqual({ all: true, measure: true, restore: true, compact: true, project: true, hook: true, yes: true, simulate: true })
    for (const old of ['--todos', '--simular', '--ajuda', '--versao', '--versão', '--ia', '--medir', '--restaurar', '--compacto', '--projeto', '--gancho', '--sim']) expect(() => parseArgs(['x', old, 'claude']), old).toThrow(UsageError)
    expect(parseArgs(['mcp', '--compact']).flags).toEqual({ compact: true })
    expect(() => checkFlags('mcp', { compact: true })).not.toThrow()
    expect(() => checkFlags('context', { restore: true })).toThrow(UsageError)
    expect(() => parseArgs(['context', '--ai'])).toThrow(/Missing the value/)
  })

  it('--ai and the MCP client name become the right AI', () => {
    expect(parseAi(undefined)).toBeUndefined()
    expect(parseAi('Claude-Code')).toBe('claude')
    expect(parseAi('all')).toBe('all')
    expect(() => parseAi('todas')).toThrow(/Unknown AI/)
    expect(() => parseAi('chatgpt')).toThrow(/Unknown AI/)
    expect(aiOfClient('claude-code')).toBe('claude')
    expect(aiOfClient('cursor-vscode')).toBe('cursor')
    expect(aiOfClient('codex-mcp-client')).toBe('codex')
    // Without initialize, or with another name, the client is unknown: it never becomes Claude Code by default (R5).
    expect(aiOfClient(undefined)).toBeNull()
    expect(aiOfClient('xyz')).toBeNull()
    expect(aiOfClient('')).toBeNull()
  })
})

describe('MCP connector: compact mode', { timeout: 30000 }, () => {
  it('only the controller tools; a short tools/list: small descriptions and none for the parameters', async () => {
    const tools = createTools({ controller: () => createController({ home: makeHome().home, project: null, env: {}, os: 'linux', catalog }) })
    const normal: any = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, tools, 'v1')
    const short: any = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, tools, 'v1', { compact: true })
    expect(short.result.tools.map((x: any) => x.name)).toEqual(['find_skills', 'load_skill', 'activate_profile'])
    expect(short.result.tools.map((x: any) => x.name)).toEqual(TOOLS.map((x) => x.name))
    expect(Object.keys(tools).sort()).toEqual(['activate_profile', 'find_skills', 'load_skill'])
    const size = (x: unknown) => JSON.stringify(x).length
    expect(size(short.result.tools)).toBeLessThan(size(normal.result.tools) * 0.8)
    expect(JSON.stringify(short.result.tools)).not.toContain('"description":"The task in a few words')
    // The short field is ours only: it does not go to the client.
    expect(normal.result.tools.every((x: any) => Object.keys(x).sort().join() === 'description,inputSchema,name')).toBe(true)
    expect(toolList(true).find((x) => x.name === 'activate_profile')!.description).toMatch(/Never changes anything/)
  })

  it('a short answer: no indentation, no nulls and no empty fields', async () => {
    expect(prune({ a: null, b: '', c: [], d: {}, e: false, f: 0, tip: 'x', g: { h: null, i: 1 } })).toEqual({ e: false, f: 0, g: { i: 1 } })
    const home = makeHome()
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog })
    ctl.store(['remotion-video'], { ai: 'claude' })
    const tools = createTools({ controller: () => ctl, ai: () => 'claude' })
    const call = (compact: boolean) => handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'find_skills', arguments: { task: 'video with captions' } } }, tools, 'v1', { compact }) as Promise<any>
    const normal = (await call(false)).result.content[0].text
    const short = (await call(true)).result.content[0].text
    expect(short).not.toContain('\n')
    expect(short.length).toBeLessThan(normal.length)
    expect(JSON.parse(short).items[0].id).toBe(JSON.parse(normal).items[0].id)
  })
})

describe('MCP connector: find, load and activate a profile', { timeout: 30000 }, () => {
  it('the AI comes from initialize; find_skills finds in the library and load_skill returns the instructions', async () => {
    const home = makeHome()
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog })
    ctl.store(['remotion-video', 'vid@mkt'], { ai: 'claude' })
    ctl.store(['cursor-web'], { ai: 'cursor' })
    let ai: Ai | null = null
    const tools = createTools({ controller: () => ctl, ai: () => ai })
    const options = { compact: true, client: (n: string | undefined) => (ai = aiOfClient(n)) }
    const call = async (name: string, args: Record<string, unknown>) => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }, tools, 'v1', options)) as any).result.content[0].text)

    // Before initialize the client is unknown: nothing changes and the answer lists the served clients.
    const snap = () => snapshot(home.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
    const before = snap()
    const noInit = { activate: await call('activate_profile', { name: 'video' }), find: await call('find_skills', { task: 'video with captions' }), load: await call('load_skill', { id: 'claude:skill:remotion-video' }) }
    expect(noInit.activate.error).toMatch(/claude-code.*cursor.*codex/)
    // In compact mode the empty list is pruned; without it, items: [] and the notice come out.
    expect(await tools.find_skills!({ task: 'video with captions' })).toMatchObject({ items: [], notice: expect.stringMatching(/claude-code.*cursor.*codex/) })
    expect(noInit.find.notice).toMatch(/claude-code.*cursor.*codex/)
    expect(noInit.load.error).toMatch(/claude-code.*cursor.*codex/)
    expect(snap()).toEqual(before)
    await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'xyz' } } }, tools, 'v1', options)
    expect((await call('activate_profile', { name: 'video' })).error).toMatch(/claude-code/)
    expect((await call('find_skills', { task: 'video' })).notice).toMatch(/cursor/)
    expect(snap()).toEqual(before)

    const init: any = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } } }, tools, 'v1', options)
    expect(init.result.serverInfo.name).toBe('specialist-context')
    const found = await call('find_skills', { task: 'video with captions' })
    expect(found.items.map((i: any) => i.id)).toEqual(expect.arrayContaining(['claude:skill:remotion-video', 'claude:skill:vid:subtitles']))
    expect(found.items[0]).toHaveProperty('kind')
    expect(found.profile).toBe('video')
    const skill = await call('load_skill', { id: 'claude:skill:remotion-video' })
    expect(skill.instructions).toMatch(/Instructions of remotion-video/)
    expect(skill.files).toEqual(['rules/timing.md'])
    expect((await call('load_skill', {})).error).toBeTruthy()
    expect((await call('find_skills', { task: '' })).error).toBeTruthy()

    // Cursor asks: it sees its own library.
    await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'cursor-vscode' } } }, tools, 'v1', options)
    expect((await call('find_skills', { task: 'tailwind landing page' })).items[0].id).toBe('cursor:skill:cursor-web')

    await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } }, tools, 'v1', options)
    // The connector never changes the disk: it returns what the profile would turn on and store, and the command the person runs (R4).
    const beforeProfile = snap()
    const profile = await call('activate_profile', { name: 'video' })
    expect(profile.profile).toBe('video')
    expect(profile.enabled).toContain('claude:skill:remotion-video')
    expect(profile.stored).toBeGreaterThan(0)
    expect(profile.savings).toBeDefined()
    expect(profile.command).toBe('specialist-context profile video --ai claude')
    expect(profile.confirmed).toBeUndefined()
    // "confirmed: true" does not exist: the AI does not confirm for the person.
    const tried = await call('activate_profile', { name: 'video', confirmed: true })
    expect(tried.command).toBe('specialist-context profile video --ai claude')
    // The command carries the AI that asked: a Cursor preview is applied to Cursor.
    await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'cursor-vscode' } } }, tools, 'v1', options)
    expect((await call('activate_profile', { name: 'web' })).command).toBe('specialist-context profile web --ai cursor')
    await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } }, tools, 'v1', options)
    expect(snap()).toEqual(beforeProfile)
    expect(existsSync(join(home.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'))).toBe(false)
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(ctl.library.read().profiles).toEqual({})
    expect((await call('activate_profile', { name: 'missing' })).error).toMatch(/Unknown profile/)
  })
})

describe('load_skill of a plugin or server that is off', { timeout: 30000 }, () => {
  it('turned off outside the library: enabled false, its parts and where the person turns it on; stored: the library command', async () => {
    const home = makeHome()
    const settings = join(home.home, '.claude', 'settings.json')
    write(settings, { ...JSON.parse(readFileSync(settings, 'utf8')), enabledPlugins: { 'vid@mkt': false, 'hooky@mkt': true } })
    const toml = join(home.home, '.codex', 'config.toml')
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog })
    ctl.store(['playwright'], { ai: 'claude' })
    let ai: 'claude' | 'codex' = 'claude'
    const tools = createTools({ controller: () => ctl, ai: () => ai })
    // Compact mode drops nulls: a missing howToEnable would vanish from the answer.
    const load = async (id: string) => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'load_skill', arguments: { id } } }, tools, 'v1', { compact: true })) as any).result.content[0].text)
    const plugin = await load('claude:plugin:vid@mkt')
    expect(plugin.enabled).toBe(false)
    expect(plugin.parts.map((p: any) => p.id)).toEqual(['claude:skill:vid:subtitles', 'claude:agent:vid:editor'])
    expect(plugin.howToEnable).toContain('claude plugin enable vid@mkt')
    expect((await load('claude:mcp:playwright')).howToEnable).toMatch(/specialist-context library return claude:mcp:playwright/)
    expect((await load('claude:project:mcp:shared')).howToEnable).toMatch(/\/mcp/)
    // On: nothing to turn on.
    expect((await load('claude:plugin:hooky@mkt')).howToEnable).toBeUndefined()
    ai = 'codex'
    expect((await load('codex:mcp:idle')).howToEnable).toContain(`enabled = true in [mcp_servers.idle] of ${toml}`)
  })
})

describe('terminal: context, library and profile', { timeout: 120000 }, () => {
  it('context shows a table per AI, the total and where to save', () => {
    const home = makeHome()
    const r = run(home, 'context')
    expect(r.code).toBe(0)
    for (const x of ['Claude Code', 'Cursor', 'Codex', 'Always loaded', 'remotion-video', 'To spend less', 'library store cursor:mcp:figma']) expect(r.out).toContain(x)
    const only = run(home, 'context', '--ai', 'codex')
    expect(only.out).toContain('Codex')
    expect(only.out).not.toContain('Cursor  ')
    expect(run(home, 'context', 'x').code).toBe(1)
  })

  it('a plugin with a connector not measured yet shows its cost with ~', () => {
    const home = makeHome()
    const root = join(home.cache, 'srv')
    write(join(root, '.claude-plugin', 'plugin.json'), { name: 'srv', description: 'Server plugin' })
    write(join(root, '.mcp.json'), { mcpServers: { srv: { command: 'npx', args: ['srv-mcp'] } } })
    const installed = join(home.home, '.claude', 'plugins', 'installed_plugins.json')
    const data = JSON.parse(readFileSync(installed, 'utf8'))
    data.plugins['srv@mkt'] = [{ scope: 'user', installPath: root }]
    write(installed, data)
    const line = run(home, 'context', '--ai', 'claude', '--all').out.split('\n').find((l) => l.includes('srv@mkt'))
    expect(line).toMatch(/~\d/)
  })

  it('profile turns on and off, and --restore leaves everything as before', () => {
    const home = makeHome()
    const snap = () => snapshot(home.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
    const before = snap()
    const sim = run(home, 'profile', 'video', '--simulate')
    expect(sim.out).toMatch(/dry run/)
    expect(snap()).toEqual(before)
    const p = run(home, 'profile', 'video')
    expect(p.code).toBe(0)
    expect(p.out).toMatch(/Stores \(\d+\)/)
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui'))).toBe(false)
    expect(existsSync(join(home.home, '.claude', 'skills', 'specialist-context-router', 'SKILL.md'))).toBe(true)
    expect(run(home, 'library').out).toContain('claude:skill:frontend-ui')
    expect(run(home, 'context', '--ai', 'claude').out).toContain('profile: video')
    expect(run(home, 'profile').out).toMatch(/active Claude Code: video/)
    const back = run(home, 'profile', '--restore')
    expect(back.out).toContain('Back to how it was before profiles')
    takeRouterOut(home)
    expect(snap()).toEqual(before)
    expect(run(home, 'profile', 'xyz').code).toBe(1)
  })

  it('library without --ai checks the targets: missing or ambiguous exits with 1 and nothing changes (R13)', () => {
    const home = makeHome()
    const snap = () => snapshot(home.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
    const before = snap()
    const missing = run(home, 'library', 'store', 'frontend-ui', 'missing')
    expect(missing.code).toBe(1)
    expect(missing.out + missing.err).toContain('Could not find "missing"')
    expect(snap()).toEqual(before)
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(run(home, 'library', 'return', 'frontend-ui').code).toBe(1)
    writeFileSync(join(home.home, '.claude', 'commands', 'frontend-ui.md'), '---\ndescription: Opens the UI\n---\n\nOpen.\n')
    const ambiguous = run(home, 'library', 'store', 'remotion-video', 'frontend-ui')
    expect(ambiguous.code).toBe(1)
    expect(ambiguous.out + ambiguous.err).toContain('claude:command:frontend-ui, claude:skill:frontend-ui')
    expect(existsSync(join(home.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'))).toBe(true)
    // A target that exists in one AI only counts there.
    expect(run(home, 'library', 'add', 'cursor-web', 'blender').code).toBe(0)
    expect(existsSync(join(home.home, '.cursor', 'skills', 'cursor-web'))).toBe(false)
  })

  it('an unreadable profiles.json stops pin and unpin with the path, and the file stays the same', () => {
    const home = makeHome()
    const file = join(home.home, '.specialist-agent', 'profiles.json')
    write(file, '{ bad')
    for (const args of [['profile', 'pin', 'caveman'], ['profile', 'unpin', 'caveman']]) {
      const r = run(home, ...args)
      expect(r.code).toBe(1)
      expect(r.out + r.err).toContain(file)
      expect(readFileSync(file, 'utf8')).toBe('{ bad')
    }
  })

  it('library router --simulate lists what it would create and changes nothing', () => {
    const home = makeHome()
    const before = snapshot(home.root)
    const r = run(home, 'library', 'router', '--simulate', '--ai', 'cursor')
    expect(r.code).toBe(0)
    expect(r.out).toContain('specialist-context-router')
    expect(r.out).toContain('specialist-context (MCP)')
    expect(r.out).toMatch(/dry run/)
    // Not even the controller's own folder is touched.
    expect(snapshot(home.root)).toEqual(before)
    expect(run(home, 'library', 'router', '--dry-run', '--ai', 'cursor').out).toContain('specialist-context-router')
    expect(existsSync(join(home.home, '.cursor', 'skills', 'specialist-context-router'))).toBe(false)
  })

  it('library router says when profiles.json turns it off, and creates nothing', () => {
    const home = makeHome()
    const file = join(home.home, '.specialist-agent', 'profiles.json')
    write(file, { version: 1, router: false })
    const before = snapshot(home.root)
    for (const more of [[], ['--simulate']]) {
      const r = run(home, 'library', 'router', ...more)
      expect(r.code).toBe(0)
      expect(r.out).toContain('the router is off')
      expect(r.out).toContain('profiles.json has "router": false')
    }
    expect(snapshot(home.root)).toEqual(before)
  })

  it('library stores and returns by name, and pin holds for profiles', () => {
    const home = makeHome()
    const toml = readFileSync(join(home.home, '.codex', 'config.toml'), 'utf8')
    expect(run(home, 'library', 'store', 'blender', '--ai', 'codex').code).toBe(0)
    expect(readFileSync(join(home.home, '.codex', 'config.toml'), 'utf8')).toMatch(/\[mcp_servers\.blender\]\nenabled = false/)
    expect(run(home, 'library', 'return', 'blender', '--ai', 'codex').code).toBe(0)
    takeRouterOut(home)
    expect(readFileSync(join(home.home, '.codex', 'config.toml'), 'utf8')).toBe(toml)
    expect(run(home, 'library', 'store').code).toBe(1)
    expect(run(home, 'library', 'play').code).toBe(1)
    // --project only works with library router: anywhere else it would be dropped without a word.
    const project = run(home, 'library', 'store', 'blender', '--project')
    expect(project.code).toBe(1)
    expect(project.err).toContain('--project only works with specialist-context library router')
    expect(run(home, 'profile', 'pin', 'caveman').out).toContain('caveman')
    run(home, 'profile', 'data')
    expect(existsSync(join(home.home, '.claude', 'skills', 'caveman', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home.home, '.claude', 'skills', 'sql-helper', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home.home, '.claude', 'skills', 'remotion-video'))).toBe(false)
    expect(run(home, 'profile', 'unpin', 'caveman').out).toContain('Pinned: none')
    // A pin that matches nothing warns, stays on the list and is not an error.
    const unknown = run(home, 'profile', 'pin', 'nothing-like-it')
    expect(unknown.code).toBe(0)
    expect(unknown.out).toContain('Could not find nothing-like-it in any AI; it stays on the list.')
    expect(unknown.out).toContain('Pinned: nothing-like-it')
  })
})
