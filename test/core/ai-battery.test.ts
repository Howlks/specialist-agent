// The common battery: the same cases for every AI of `AIS`, each in a new fake home. A new AI needs its part in
// `AI_PARTS` (fake-home.ts) and passes here before anything else.
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { aiOfClientName, AIS, AI_NAME, KIND_SEGMENT, type Ai } from '../../src/core/controller/types.ts'
import { SERVER_NAME } from '../../src/core/controller/router.ts'
import { parseJsonc } from '../../src/core/controller/json-edit.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { sharedSkillsOwner, triggerCost } from '../../src/core/node/controller/table-adapter.ts'
import type { OS } from '../../src/core/types.ts'
import { AI_PARTS, makeAiHome, removeRouter, skill, snapshot, write } from './fake-home.ts'

const open = (h: { home: string; project: string }, os: OS = 'linux', project = true, env: Record<string, string> = {}) => createController({ home: h.home, project: project ? h.project : null, env, os })
const state = (h: { root: string }) => snapshot(h.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))

describe.each(AIS.flatMap((ai) => (['linux', 'win'] as const).map((os) => [ai, os] as const)))('%s on %s', { timeout: 60000 }, (ai: Ai, os) => {
  it('is not there in an empty home', () => {
    const ctl = open(makeAiHome(null), os, false)
    expect(ctl.adapters[ai].present()).toBe(false)
    expect(ctl.adapters[ai].inventory({})).toEqual([])
    expect(() => ctl.register(ai, 'x', { command: 'npx' })).toThrow(AI_NAME[ai])
  })

  it('lists what it loads, with the ids of the contract', () => {
    expect(AI_PARTS[ai]).toBeTypeOf('function')
    const ctl = open(makeAiHome(ai, os), os)
    expect(ctl.present()).toContain(ai)
    const items = ctl.items(ai)
    const user = items.filter((i) => i.scope === 'user')
    expect(user.some((i) => i.manageable && i.kind === 'skill')).toBe(true)
    expect(user.some((i) => i.manageable && i.kind === 'mcp')).toBe(true)
    expect(items.some((i) => i.scope === 'project')).toBe(true)
    expect(items.some((i) => i.kind === 'instructions')).toBe(true)
    for (const i of items) {
      expect(i.id.startsWith(`${ai}:${i.scope === 'project' ? 'project:' : ''}${KIND_SEGMENT[i.kind]}:`), i.id).toBe(true)
      if (i.scope === 'project' || i.kind === 'instructions' || i.otherAi) expect(i.manageable, i.id).toBe(false)
      if (!i.manageable) expect(i.reason, i.id).toBeTruthy()
      if (i.kind === 'mcp') expect(i.description, i.id).not.toBe('')
    }
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length)
    if (items.some((i) => i.name === 'foreign')) expect(items.find((i) => i.name === 'foreign')).toMatchObject({ manageable: false, enabled: true })
  })

  it('every manageable item goes to the library and comes back to the same bytes, with the router in between', () => {
    const h = makeAiHome(ai, os)
    const ctl = open(h, os)
    const before = state(h)
    const manageable = ctl.items(ai).filter((i) => i.manageable && i.enabled).map((i) => i.id)
    expect(manageable.length).toBeGreaterThan(1)
    for (const id of manageable) {
      const r = ctl.store([id], { ai })[0]!
      expect(r.errors, id).toEqual([])
      expect(r.router.length, id).toBeGreaterThan(0)
      expect(ctl.items(ai).find((i) => i.id === id), id).toMatchObject({ inLibrary: true, enabled: false })
      // The router and the connector are seen by the AI itself.
      expect(ctl.items(ai).filter((i) => ['specialist-context', 'specialist-context-router'].includes(i.name)).map((i) => i.kind).sort(), id).toEqual(['mcp', 'skill'])
      expect(ctl.unstore([id], { ai })[0]!.errors, id).toEqual([])
      removeRouter(ctl)
      expect(state(h), id).toEqual(before)
    }
    const stored = ctl.store([], { ai, all: true })[0]!
    expect(stored.errors).toEqual([])
    expect(ctl.unstore([], { ai, all: true })[0]!.errors).toEqual([])
    removeRouter(ctl)
    // An object emptied on the way no longer says whether its last member had a comma after it.
    const noTrailing = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(/,(\s*[}\]])/g, '$1')]))
    expect(noTrailing(state(h))).toEqual(noTrailing(before))
  })

  it('registers a local and a remote server it then reads, and removing them gives the same bytes back', () => {
    const h = makeAiHome(ai, os)
    const ctl = open(h, os)
    const before = state(h)
    const local = { command: 'npx', args: ['-y', 'new-mcp'], env: { TOKEN: 'abc' } }
    const added = ctl.register(ai, 'new-local', local)
    expect(added.status).toBe('created')
    expect(ctl.register(ai, 'new-remote', { url: 'https://z.io/mcp' }).status).toBe('created')
    expect(ctl.register(ai, 'new-local', local).status).toBe('exists')
    const servers = ctl.adapters[ai].servers()
    expect(servers.find((s) => s.name === 'new-local')).toMatchObject({ config: local, enabled: true, file: added.file })
    expect(servers.find((s) => s.name === 'new-remote')).toMatchObject({ config: { url: 'https://z.io/mcp' }, enabled: true })
    for (const name of ['new-remote', 'new-local']) {
      const { backup } = ctl.removeConnector(ai, name)
      expect(existsSync(backup)).toBe(true)
    }
    expect(state(h)).toEqual(before)
  })

  it('registers into a configuration file that is not there yet', () => {
    const h = makeAiHome(null)
    const ctl = open(h, os, false)
    mkdirSync(ctl.adapters[ai].folder, { recursive: true })
    if (ai === 'gemini-cli') write(join(h.home, '.gemini', 'settings.json'), '{}\n')
    const { status, file } = ctl.register(ai, 'x', { command: 'npx', args: ['x-mcp'] })
    expect(status).toBe('created')
    expect(ctl.adapters[ai].servers()).toHaveLength(1)
    expect(readFileSync(file, 'utf8').endsWith('\n')).toBe(true)
  })
})

describe('each new AI writes and reads its own shape', { timeout: 60000 }, () => {
  const registered = (ai: Ai, config: Record<string, unknown>) => {
    const ctl = open(makeAiHome(ai))
    const { file } = ctl.register(ai, 'x', config)
    return { file: file.replace(/\\/g, '/').split('/home/')[1], data: parseJsonc(readFileSync(file, 'utf8')) as Record<string, any> }
  }
  const local = { command: 'npx', args: ['x-mcp'], env: { K: 'v' } }
  const remote = { url: 'https://z.io/mcp', headers: { A: 'b' } }

  it('Antigravity: serverUrl, and no SSE', () => {
    const r = registered('antigravity', remote)
    expect(r.file).toBe('.gemini/config/mcp_config.json')
    expect(r.data.mcpServers.x).toEqual({ serverUrl: 'https://z.io/mcp', headers: { A: 'b' } })
    expect(registered('antigravity', local).data.mcpServers.x).toEqual(local)
    expect(() => registered('antigravity', { ...remote, type: 'sse' })).toThrow(/SSE/)
  })
  it('VS Code: type and tools', () => {
    const r = registered('vscode', local)
    expect(r.file).toBe('.copilot/mcp-config.json')
    expect(r.data.mcpServers.x).toEqual({ type: 'local', ...local, tools: ['*'] })
    expect(registered('vscode', { ...remote, type: 'sse' }).data.mcpServers.x).toEqual({ type: 'sse', ...remote, tools: ['*'] })
  })
  it('Gemini CLI: url with type', () => {
    const r = registered('gemini-cli', remote)
    expect(r.file).toBe('.gemini/settings.json')
    expect(r.data.mcpServers.x).toEqual({ type: 'http', ...remote })
    expect(r.data.ui).toEqual({ theme: 'Default' })
  })
  it('Windsurf: transport', () => {
    const r = registered('windsurf', remote)
    expect(r.file).toBe('.config/devin/mcp_config.json')
    expect(r.data.mcpServers.x).toEqual({ transport: 'http', ...remote })
  })
  it('OpenCode: the command as a list and environment, in the mcp.servers the file has', () => {
    const r = registered('opencode', local)
    expect(r.file).toBe('.config/opencode/opencode.jsonc')
    expect(r.data.mcp.servers.x).toEqual({ type: 'local', command: ['npx', 'x-mcp'], environment: { K: 'v' } })
    expect(registered('opencode', remote).data.mcp.servers.x).toEqual({ type: 'remote', ...remote })
  })
  // OpenCode 1.18.0 and older refuse to start with `mcp.servers`.
  it('OpenCode: a new server goes in mcp.<name>, unless the file already has mcp.servers; both are read', () => {
    const x = { type: 'remote', ...remote }
    const own = { type: 'local', command: ['own'] }
    const after = (config: object | null) => {
      const h = makeAiHome('opencode')
      const file = join(h.home, '.config', 'opencode', config ? 'opencode.jsonc' : 'opencode.json')
      if (config) write(file, config)
      else rmSync(join(h.home, '.config', 'opencode', 'opencode.jsonc'))
      const ctl = open(h)
      expect(ctl.register('opencode', 'x', remote)).toEqual({ status: 'created', file })
      expect(ctl.register('opencode', 'x', remote).status).toBe('exists')
      const names = ctl.items('opencode').filter((i) => i.kind === 'mcp' && i.scope === 'user').map((i) => i.name)
      return { mcp: (parseJsonc(readFileSync(file, 'utf8')) as Record<string, any>).mcp, names: names.sort() }
    }
    expect(after(null)).toEqual({ mcp: { x }, names: ['x'] })
    expect(after({})).toEqual({ mcp: { x }, names: ['x'] })
    expect(after({ mcp: { own } })).toEqual({ mcp: { own, x }, names: ['own', 'x'] })
    expect(after({ mcp: { servers: {} } })).toEqual({ mcp: { servers: { x } }, names: ['x'] })
    expect(after({ mcp: { own, servers: { b: own } } })).toEqual({ mcp: { own, servers: { b: own, x } }, names: ['b', 'own', 'x'] })
    // A server called "servers", in the older shape.
    expect(after({ mcp: { servers: own } })).toEqual({ mcp: { servers: own, x }, names: ['servers', 'x'] })
  })
  it('OpenCode: storing and returning in a file without mcp.servers leaves it as it was', () => {
    const h = makeAiHome('opencode')
    const file = join(h.home, '.config', 'opencode', 'opencode.jsonc')
    write(file, { mcp: { own: { type: 'local', command: ['own'] } } })
    const before = readFileSync(file, 'utf8')
    const ctl = open(h)
    expect(ctl.store(['opencode:mcp:own'], { ai: 'opencode' })[0]!.errors).toEqual([])
    const off = (parseJsonc(readFileSync(file, 'utf8')) as Record<string, any>).mcp
    expect(Object.keys(off)).toEqual([SERVER_NAME])
    expect(ctl.unstore(['opencode:mcp:own'], { ai: 'opencode' })[0]!.errors).toEqual([])
    removeRouter(ctl)
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('a name taken in the second file an AI reads is not registered again', () => {
    const h = makeAiHome('windsurf')
    const before = state(h)
    expect(open(h).register('windsurf', 'legacy', local)).toEqual({ status: 'exists', file: join(h.home, '.codeium', 'windsurf', 'mcp_config.json') })
    expect(state(h)).toEqual(before)
  })
})

describe('what turns an item off', { timeout: 60000 }, () => {
  it('Gemini CLI: skills.disabled, mcp.excluded, mcp.allowed and mcp-server-enablement.json', () => {
    const h = makeAiHome('gemini-cli')
    const settings = join(h.home, '.gemini', 'settings.json')
    const servers = { a: { command: 'a' }, B: { command: 'b' }, c: { command: 'c' } }
    const on = () => open(h).items('gemini-cli').filter((i) => i.scope === 'user' && i.kind !== 'instructions' && i.enabled).map((i) => i.name)
    write(settings, { skills: { disabled: ['OWN'] }, mcpServers: servers, mcp: { excluded: ['a'] } })
    expect(on()).toEqual(['common', 'B', 'c'])
    write(settings, { mcpServers: servers, mcp: { allowed: ['a', 'b'] } })
    write(join(h.home, '.gemini', 'mcp-server-enablement.json'), { b: { enabled: false } })
    expect(on()).toEqual(['own', 'common', 'a'])
  })
  it('disabled in the entry (Antigravity) and enabled: false (older OpenCode)', () => {
    expect(open(makeAiHome('antigravity')).items('antigravity').find((i) => i.name === 'off')).toMatchObject({ enabled: false, tokens: 0 })
    const h = makeAiHome('opencode')
    write(join(h.home, '.config', 'opencode', 'opencode.jsonc'), { mcp: { timeout: { startup: 1 }, old: { type: 'local', command: ['x'], enabled: false } } })
    expect(open(h).items('opencode').filter((i) => i.kind === 'mcp' && i.scope === 'user').map((i) => [i.name, i.enabled])).toEqual([['old', false]])
  })
  it('rules by trigger', () => {
    expect(triggerCost('a', 'd', { trigger: 'always_on' }, 'x'.repeat(400))).toBe(100)
    expect(triggerCost('a', 'd', { trigger: 'model_decision' }, 'x'.repeat(4000))).toBeLessThan(100)
    expect(triggerCost('a', 'd', { trigger: 'glob' }, 'x')).toBe(0)
    expect(triggerCost('a', 'd', {}, 'x')).toBe(0)
  })
  it('OpenCode shows only the names of the tools, unless codemode is false', () => {
    const h = makeAiHome('opencode')
    const cost = (extra: object) => {
      write(join(h.home, '.config', 'opencode', 'opencode.jsonc'), { mcp: { servers: { x: { type: 'local', command: ['x'], ...extra } } } })
      return open(h).items('opencode').find((i) => i.name === 'x')!.tokens
    }
    expect(cost({})).toBeLessThan(cost({ codemode: false }))
  })
})

describe('folders several AIs read', { timeout: 60000 }, () => {
  it('~/.agents/skills has one owner: Codex, then Cursor, then the first other AI', () => {
    const h = makeAiHome('gemini-cli')
    const env = { home: h.home, project: null, env: {}, os: 'linux' as const }
    const common = (ai: Ai) => open(h).items(ai).find((i) => i.name === 'common')
    expect(sharedSkillsOwner(env)).toBe('gemini-cli')
    expect(common('gemini-cli')).toMatchObject({ manageable: true })
    AI_PARTS.antigravity({ ...h, os: 'linux' })
    expect(sharedSkillsOwner(env)).toBe('antigravity')
    expect(common('gemini-cli')).toMatchObject({ manageable: false, otherAi: 'antigravity', reason: expect.stringContaining('--ai antigravity') })
    mkdirSync(join(h.home, '.cursor'))
    expect(sharedSkillsOwner(env)).toBe('cursor')
    mkdirSync(join(h.home, '.codex'))
    expect(sharedSkillsOwner(env)).toBe('codex')
  })

  it('Antigravity in ~/.gemini does not make Gemini CLI present', () => {
    const h = makeAiHome('antigravity')
    expect(open(h).present()).toEqual(['antigravity'])
    write(join(h.home, '.gemini', 'settings.json'), {})
    expect(open(h).present()).toEqual(['antigravity', 'gemini-cli'])
  })

  it('a skill linked from ~/.agents/skills counts once', () => {
    const h = makeAiHome('antigravity')
    symlinkSync(join(h.home, '.agents', 'skills', 'common'), join(h.home, '.gemini', 'config', 'skills', 'common'), 'junction')
    const common = open(h).items('antigravity').filter((i) => i.name === 'common')
    expect(common).toHaveLength(1)
    expect(common[0]).toMatchObject({ manageable: true, path: join(h.home, '.agents', 'skills', 'common') })
  })

  it('the variables that move a folder count', () => {
    const h = makeAiHome(null)
    const at = (n: string) => join(h.root, n)
    write(join(at('copilot'), 'skills', 's', 'SKILL.md'), skill('s', 'x'))
    write(join(at('oc'), 'opencode.json'), {})
    write(join(at('g'), '.gemini', 'settings.json'), {})
    const ctl = open(h, 'linux', false, { COPILOT_HOME: at('copilot'), OPENCODE_CONFIG_DIR: at('oc'), GEMINI_CLI_HOME: at('g'), APPDATA: at('real') })
    expect(ctl.present()).toEqual(['vscode', 'gemini-cli', 'opencode'])
    expect(dirname(ctl.register('opencode', 'x', { command: 'x' }).file)).toBe(at('oc'))
    // %APPDATA% of the person never counts for another home folder.
    expect(open(h, 'win', false, { APPDATA: at('real') }).adapters.windsurf.folder).toBe(join(h.home, 'AppData', 'Roaming', 'devin'))
  })
})

describe('aiOfClientName', () => {
  it.each([
    ['claude-code', 'claude'],
    ['cursor-vscode', 'cursor'],
    ['codex-mcp-client', 'codex'],
    ['gemini-cli-mcp-client', 'gemini-cli'],
    ['Visual Studio Code', 'vscode'],
    ['opencode', 'opencode'],
    ['antigravity-client', 'antigravity'],
    ['Devin Desktop', 'windsurf'],
    ['chatgpt', null],
    ['', null],
  ])('%s', (name, ai) => expect(aiOfClientName(name)).toBe(ai))
})
