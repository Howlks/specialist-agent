// Library and profiles: store and return each kind of item, a profile turns on and off, restoring brings everything
// back, nothing is deleted, the router comes and goes, find and load on demand, the server measurement, and the
// format of the shared home-folder files.
import { describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appendTable, parseToml, tableByPath } from '../../src/core/controller/toml.ts'
import { commandDescription, descriptionWithoutSecrets } from '../../src/core/controller/mcp-description.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { measureServer } from '../../src/core/node/controller/measure.ts'
import { makeHome, removeRouter, skill, snapshot, write } from './fake-home.ts'

import { catalog } from './fake-catalog.ts'
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const NOW = () => new Date('2026-11-09T12:00:00Z')

function fresh() {
  const home = makeHome()
  const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog, now: NOW })
  // The snapshot ignores what belongs to the controller itself (library, manifest, profiles).
  const snap = () => snapshot(home.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
  return { home, ctl, snap }
}

const ids = (list: { id: string }[]) => list.map((x) => x.id).sort()

describe('library: store and return', { timeout: 30000 }, () => {
  it('a skill (folder), agent and command (file) go to the library and come back the same', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    const [r] = ctl.store(['remotion-video', 'claude:agent:game-designer', 'deploy'], { ai: 'claude' })
    expect(ids(r!.store)).toEqual(['claude:agent:game-designer', 'claude:command:deploy', 'claude:skill:remotion-video'])
    expect(r!.errors).toEqual([])
    expect(existsSync(join(home.home, '.claude', 'skills', 'remotion-video'))).toBe(false)
    const lib = join(home.home, '.specialist-agent', 'library', 'claude')
    expect(readFileSync(join(lib, 'skill', 'remotion-video', 'rules', 'timing.md'), 'utf8')).toBe('Use frames, not seconds.')
    expect(existsSync(join(lib, 'agent', 'game-designer.md'))).toBe(true)
    // It leaves the context, shows up as stored and the cost drops.
    const summary = ctl.context(['claude'])[0]!
    expect(summary.items.find((i) => i.id === 'claude:skill:remotion-video')!.inLibrary).toBe(true)
    expect(summary.library.items).toBe(3)
    expect(r!.savings).toBeGreaterThan(0)
    // The router came in with the server.
    expect(existsSync(join(home.home, '.claude', 'skills', 'specialist-context-router', 'SKILL.md'))).toBe(true)
    expect(json(join(home.home, '.claude.json')).mcpServers['specialist-context'].args).toContain('--compact')
    const [d] = ctl.unstore([], { ai: 'claude', all: true })
    expect(ids(d!.enable)).toEqual(['claude:agent:game-designer', 'claude:command:deploy', 'claude:skill:remotion-video'])
    // Without the router and the server, which stay, everything is as before, byte by byte.
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('MCP server (json): the entry leaves ~/.claude.json and comes back with everything it had', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    ctl.store(['playwright'], { ai: 'claude' })
    const cfg = json(join(home.home, '.claude.json'))
    expect(cfg.mcpServers.playwright).toBeUndefined()
    expect(cfg.numStartups).toBe(3)
    expect(json(join(home.home, '.specialist-agent', 'library', 'claude', 'mcp', 'playwright.json'))).toEqual({ type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] })
    ctl.unstore(['claude:mcp:playwright'])
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('plugin (flag): enabledPlugins = false and back to the previous value', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    ctl.store(['vid@mkt'], { ai: 'claude' })
    expect(json(join(home.home, '.claude', 'settings.json')).enabledPlugins['vid@mkt']).toBe(false)
    const plugin = ctl.items('claude').find((i) => i.id === 'claude:plugin:vid@mkt')!
    expect(plugin.inLibrary).toBe(true)
    expect(plugin.tokens).toBe(0)
    ctl.unstore(['vid@mkt'], { ai: 'claude' })
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('Codex (toml): enabled = false in the table, and the line goes on the way back', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    ctl.store(['codex:mcp:blender'])
    const toml = readFileSync(join(home.home, '.codex', 'config.toml'), 'utf8')
    expect(tableByPath(parseToml(toml), ['mcp_servers', 'blender'])!.values.enabled).toBe(false)
    expect(toml).toContain('# servers')
    // The Codex router: a skill in ~/.agents/skills and the server table.
    expect(tableByPath(parseToml(toml), ['mcp_servers', 'specialist-context'])!.values.args).toContain('--compact')
    expect(existsSync(join(home.home, '.agents', 'skills', 'specialist-context-router', 'SKILL.md'))).toBe(true)
    ctl.unstore(['codex:mcp:blender'])
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('Cursor (mcp.json and its own skill)', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    ctl.store(['figma', 'cursor-web'], { ai: 'cursor' })
    expect(json(join(home.home, '.cursor', 'mcp.json')).mcpServers.figma).toBeUndefined()
    expect(json(join(home.home, '.cursor', 'mcp.json')).mcpServers['specialist-context']).toBeTruthy()
    ctl.unstore([], { ai: 'cursor', all: true })
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('once created, the router and the connector stay when the library empties, and restore leaves them too', () => {
    for (const ai of ['claude', 'cursor', 'codex'] as const) {
      const { ctl, snap } = fresh()
      ctl.store([], { ai, all: true })
      const [r] = ctl.unstore([], { ai, all: true })
      expect(r!.router).toEqual([])
      const created = ctl.library.read().created
      expect(created.map((c) => c.ai)).toEqual([ai, ai])
      const on = snap()
      expect(ctl.items(ai).filter((i) => /^specialist-context/.test(i.name)).map((i) => i.kind).sort()).toEqual(['mcp', 'skill'])
      ctl.applyProfile('video', ai)
      expect(ctl.restore(ai)!.router).toEqual([])
      expect(snap()).toEqual(on)
      expect(ctl.library.read().created).toEqual(created)
      // Taken out by hand, it does not come back with a change that leaves nothing in use.
      removeRouter(ctl)
      const without = snap()
      const item = ctl.items(ai).find((i) => i.manageable && i.enabled && i.kind === 'skill')!
      ctl.store([item.id], { noRouter: true })
      expect(ctl.unstore([item.id])[0]!.router).toEqual([])
      expect(snap()).toEqual(without)
    }
  })

  it('`router: false` in profiles.json: none is created, one created before leaves at the next change, and a changed one stays and is listed', () => {
    const { home, ctl, snap } = fresh()
    const file = join(home.home, '.specialist-agent', 'profiles.json')
    const off = () => write(file, { version: 1, router: false })
    const before = snap()
    ctl.store(['frontend-ui'], { ai: 'claude' })
    expect(ctl.profilesConfig().router).toBe(true)
    off()
    expect(ctl.profilesConfig().router).toBe(false)
    expect(ctl.ensureRouter('cursor')).toEqual([])
    expect(ctl.ensureRouter('cursor', { simulate: true })).toEqual([])
    // noRouter touches nothing, also with the router off.
    expect(ctl.store(['deploy'], { ai: 'claude', noRouter: true })[0]!.router).toEqual([])
    expect(ctl.library.read().created).toHaveLength(2)
    // It leaves with something still stored.
    const router = join(home.home, '.claude', 'skills', 'specialist-context-router', 'SKILL.md')
    const [r] = ctl.store(['sql-helper'], { ai: 'claude' })
    expect(r!.router).toHaveLength(2)
    expect(r!.router).toContain(`- ${router}`)
    expect(existsSync(router)).toBe(false)
    expect(ctl.applyProfile('video', 'claude').router).toEqual([])
    ctl.restore('claude')
    ctl.unstore([], { ai: 'claude', all: true })
    expect(snap()).toEqual(before)

    write(file, { version: 1 })
    ctl.store(['frontend-ui'], { ai: 'claude' })
    writeFileSync(router, readFileSync(router, 'utf8') + 'mine')
    off()
    expect(ctl.unstore(['frontend-ui'], { ai: 'claude' })[0]!.router).toContain(`= ${router}`)
    expect(readFileSync(router, 'utf8')).toMatch(/mine$/)
    expect(ctl.library.read().created).toEqual([])
  })

  it('only the boolean false turns the router off, and every write of profiles.json keeps the key', () => {
    const { home, ctl } = fresh()
    const file = join(home.home, '.specialist-agent', 'profiles.json')
    for (const router of ['false', 0, null, true]) {
      write(file, { version: 1, router })
      expect(ctl.profilesConfig().router).toBe(true)
      ctl.pin(['caveman'])
      expect(json(file).router).toBe(router)
    }
    write(file, { version: 1, router: false })
    const mine = { ...ctl.profiles()[0]!, id: 'mine' }
    for (const change of [() => ctl.pin(['caveman']), () => ctl.unpin(['caveman']), () => ctl.setBudget('claude', 500), () => ctl.saveProfile(mine), () => ctl.deleteProfile('mine')]) {
      change()
      expect(json(file).router).toBe(false)
    }
  })

  it('a JSON file on a single line stays on a single line, and the way back leaves it byte by byte', () => {
    const { home, ctl, snap } = fresh()
    const file = join(home.home, '.cursor', 'mcp.json')
    writeFileSync(file, '{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"},"other":{"command":"x"}}}\n')
    const before = snap()
    ctl.store(['figma'], { ai: 'cursor' })
    const stored = readFileSync(file, 'utf8')
    expect(stored.trimEnd()).not.toContain('\n')
    expect(JSON.parse(stored).mcpServers.figma).toBeUndefined()
    ctl.unstore(['figma'], { ai: 'cursor' })
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('does not touch what is not manageable and does not overwrite whoever took the place', () => {
    const { home, ctl } = fresh()
    expect(() => ctl.store(['claude:project:skill:proj-skill'], { ai: 'claude' })).toThrow(/Could not find/)
    expect(() => ctl.store(['specialist-context-router'], { ai: 'claude' })).toThrow(/Could not find/)
    ctl.store(['frontend-ui'], { ai: 'claude' })
    write(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'), 'another version')
    const [r] = ctl.unstore(['frontend-ui'], { ai: 'claude' })
    expect(r!.errors[0]!.error).toMatch(/another one already exists/)
    expect(readFileSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'), 'utf8')).toBe('another version')
    expect(ctl.items('claude').filter((i) => i.inLibrary).map((i) => i.name)).toContain('frontend-ui')
  })

  it('if moving fails, the manifest note goes away and the error shows', () => {
    const { home, ctl } = fresh()
    const item = ctl.items('claude').find((i) => i.id === 'claude:skill:sql-helper')!
    rmSync(join(home.home, '.claude', 'skills', 'sql-helper'), { recursive: true })
    expect(() => ctl.library.store(item)).toThrow()
    expect(ctl.library.read().stored).toEqual([])
  })

  it('--simulate changes nothing', () => {
    const { ctl, snap } = fresh()
    const before = snap()
    const [r] = ctl.store([], { ai: 'claude', all: true, simulate: true })
    expect(r!.simulated).toBe(true)
    expect(r!.store.length).toBeGreaterThan(5)
    expect(snap()).toEqual(before)
  })
})

describe('the shared home-folder files keep the format the manager reads', { timeout: 30000 }, () => {
  it('manifest.json, profiles.json and controller.json use the contract keys and values', () => {
    const { home, ctl } = fresh()
    ctl.store(['remotion-video', 'playwright', 'vid@mkt', 'game-designer'], { ai: 'claude' })
    ctl.store(['codex:mcp:blender'])
    ctl.applyProfile('video', 'cursor')
    ctl.pin(['caveman'])
    ctl.enableAuto()
    const root = join(home.home, '.specialist-agent')
    const m = json(join(root, 'library', 'manifest.json'))
    expect(Object.keys(m)).toEqual(['version', 'stored', 'created', 'profiles', 'keyOrders'])
    expect(m.version).toBe(1)
    const byName = (n: string) => m.stored.find((g: { name: string }) => g.name === n)
    expect(byName('remotion-video')).toMatchObject({ id: 'claude:skill:remotion-video', ai: 'claude', kind: 'skill', lever: { mode: 'file' }, at: '2026-11-09T12:00:00.000Z' })
    expect(byName('remotion-video').storedPath).toBe(join(root, 'library', 'claude', 'skill', 'remotion-video'))
    expect(byName('remotion-video').instructionsFile).toBe(join(root, 'library', 'claude', 'skill', 'remotion-video', 'SKILL.md'))
    expect(byName('game-designer')).toMatchObject({ kind: 'agent', lever: { mode: 'file' } })
    expect(byName('playwright')).toMatchObject({ kind: 'mcp', fullTokens: 1500, lever: { mode: 'json', file: join(home.home, '.claude.json'), key: ['mcpServers', 'playwright'] } })
    expect(byName('vid@mkt')).toMatchObject({ kind: 'plugin', previous: true, lever: { mode: 'flag', key: ['enabledPlugins', 'vid@mkt'] } })
    expect(byName('blender')).toMatchObject({ ai: 'codex', previous: null, lever: { mode: 'toml', table: ['mcp_servers', 'blender'] } })
    expect(m.created.some((c: { lever: { mode: string } }) => c.lever.mode === 'file')).toBe(true)
    expect(m.created.find((c: { lever: { mode: string }; newlyCreated?: object }) => c.lever.mode === 'json' && c.newlyCreated)).toBeTruthy()
    expect(m.profiles.cursor).toMatchObject({ active: 'video', before: [], at: '2026-11-09T12:00:00.000Z' })
    expect(Object.keys(m.keyOrders)[0]).toBe(`${join(home.home, '.claude.json')}#mcpServers`)
    expect(json(join(root, 'profiles.json'))).toEqual({ version: 1, pinned: ['caveman'] })
    expect(json(join(root, 'controller.json'))).toEqual({ enabled: true, since: '2026-11-09T12:00:00.000Z' })
  })

  it('reads what the manager wrote: its own profiles and fields it does not know', () => {
    const { home, ctl } = fresh()
    const root = join(home.home, '.specialist-agent')
    write(join(root, 'profiles.json'), { version: 1, pinned: ['sql-helper'], profiles: { podcast: { name: 'Podcast', description: 'Shows', keywords: ['podcast'], include: ['caveman'] }, other: { extra: 1 } }, extra: true })
    const podcast = ctl.profiles().find((p) => p.id === 'podcast')!
    expect(podcast).toMatchObject({ name: 'Podcast', description: 'Shows', keywords: ['podcast'], include: ['caveman'] })
    expect(ctl.profilesConfig().pinned).toEqual(['sql-helper'])
    // Pinning keeps whatever else the file had.
    ctl.pin(['caveman'])
    expect(json(join(root, 'profiles.json'))).toMatchObject({ extra: true, pinned: ['sql-helper', 'caveman'], profiles: { podcast: { name: 'Podcast' } } })
    // A manifest written by hand in the manager's format is read and its items come back.
    const original = join(home.home, '.claude', 'skills', 'frontend-ui')
    const kept = join(root, 'library', 'claude', 'skill', 'frontend-ui')
    mkdirSync(join(kept, '..'), { recursive: true })
    renameSync(original, kept)
    write(join(root, 'library', 'manifest.json'), {
      version: 1,
      stored: [{ id: 'claude:skill:frontend-ui', ai: 'claude', kind: 'skill', name: 'frontend-ui', description: 'Web', tags: [], tokens: 20, lever: { mode: 'file', path: original }, storedPath: kept, instructionsFile: join(kept, 'SKILL.md'), at: '2026-11-01T00:00:00.000Z', newField: 1 }],
      created: [],
      profiles: { claude: { active: 'web', before: [], at: '2026-11-01T00:00:00.000Z' } },
    })
    expect(ctl.library.read().stored[0]).toMatchObject({ id: 'claude:skill:frontend-ui', kind: 'skill', lever: { mode: 'file', path: original }, storedPath: kept, instructionsFile: join(kept, 'SKILL.md') })
    expect(ctl.context(['claude'])[0]!.profile).toBe('web')
    const [r] = ctl.unstore(['frontend-ui'], { ai: 'claude' })
    expect(r!.errors).toEqual([])
    expect(existsSync(join(original, 'SKILL.md'))).toBe(true)
    expect(json(join(root, 'library', 'manifest.json'))).toMatchObject({ version: 1, stored: [], profiles: { claude: { active: 'web' } } })
  })

  it('entries it cannot decode (a lever it does not know) are not used, and every rewrite keeps them unchanged', () => {
    const { home, ctl } = fresh()
    const root = join(home.home, '.specialist-agent')
    const manifestFile = join(root, 'library', 'manifest.json')
    const copy = join(root, 'library', 'claude', 'skill', 'future-skill')
    write(join(copy, 'SKILL.md'), '---\nname: future-skill\ndescription: Stored by a later manager\n---\n')
    const unknownStored = { id: 'claude:skill:future-skill', ai: 'claude', kind: 'skill', name: 'future-skill', description: 'Later', tags: [], tokens: 9, lever: { mode: 'cloud', target: 'x' }, storedPath: copy, at: '2026-11-01T00:00:00.000Z' }
    const unknownCreated = { ai: 'cursor', lever: { mode: 'cloud', target: 'y' }, value: 1 }
    write(manifestFile, { version: 1, stored: [unknownStored], created: [unknownCreated], profiles: {} })
    // Not used: the item is not in the library listing and no lever runs for it.
    expect(ctl.library.read().stored).toEqual([])
    expect(ctl.library.read().created).toEqual([])
    // Storing, returning and a profile state rewrite the manifest: the entries stay, as they were.
    ctl.store(['frontend-ui'], { ai: 'claude' })
    let m = json(manifestFile)
    expect(m.stored).toContainEqual(unknownStored)
    expect(m.created).toContainEqual(unknownCreated)
    expect(m.stored.some((g: { name: string }) => g.name === 'frontend-ui')).toBe(true)
    ctl.unstore(['frontend-ui'], { ai: 'claude' })
    removeRouter(ctl)
    ctl.library.setProfile('claude', { active: 'web', before: [], at: '2026-11-09T12:00:00.000Z' })
    m = json(manifestFile)
    expect(m.stored).toEqual([unknownStored])
    expect(m.created).toEqual([unknownCreated])
    expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  })
})

describe('profiles: turn on, turn off and restore', { timeout: 30000 }, () => {
  it('the video profile keeps on only what is about video (and the pinned ones), and restoring brings everything back', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    ctl.pin(['caveman'])
    const r = ctl.applyProfile('video', 'claude')
    expect(r.profile).toBe('video')
    expect(r.errors).toEqual([])
    const stored = ids(r.store)
    for (const id of ['claude:skill:frontend-ui', 'claude:skill:sql-helper', 'claude:agent:game-designer', 'claude:command:deploy', 'claude:mcp:playwright', 'claude:mcp:postgres']) expect(stored).toContain(id)
    // Stay: the video skill, the video plugin, the plugin with hooks, the pinned one and what is not manageable.
    for (const id of ['claude:skill:remotion-video', 'claude:plugin:vid@mkt', 'claude:plugin:hooky@mkt', 'claude:skill:caveman', 'claude:skill:manual-only']) expect(stored).not.toContain(id)
    expect(existsSync(join(home.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home.project, '.claude', 'skills', 'proj-skill', 'SKILL.md'))).toBe(true)
    expect(r.restartNeeded).toBe(true)
    expect(r.savings).toBeGreaterThan(0)
    expect(ctl.context(['claude'])[0]!.profile).toBe('video')

    // Switching profiles: the video one goes, the web one comes.
    const web = ctl.applyProfile('web', 'claude')
    expect(ids(web.enable)).toContain('claude:skill:frontend-ui')
    expect(ids(web.store)).toContain('claude:skill:remotion-video')

    const back = ctl.restore('claude')!
    expect(back.errors).toEqual([])
    expect(ctl.context(['claude'])[0]!.profile).toBeNull()
    removeRouter(ctl)
    expect(snap()).toEqual(before)
    expect(ctl.restore('claude')).toBeNull()
  })

  it('the savings of the profile and of the way back cancel out', () => {
    const { ctl } = fresh()
    const there = ctl.applyProfile('video', 'claude')
    const back = ctl.restore('claude')!
    expect(there.savings).toBeGreaterThan(0)
    expect(back.savings).toBe(-there.savings)
    expect(ctl.context(['claude'])[0]!.library).toEqual({ items: 0, tokens: 0 })
  })

  it('restoring respects what was stored before the profile and what the person stored afterwards', () => {
    const { ctl } = fresh()
    ctl.store(['postgres'], { ai: 'claude' })
    ctl.applyProfile('data', 'claude')
    // The data profile brings postgres back; the person stores sql-helper by hand.
    expect(ctl.items('claude').find((i) => i.id === 'claude:mcp:postgres')!.inLibrary).toBeFalsy()
    ctl.store(['sql-helper'], { ai: 'claude' })
    ctl.restore('claude')
    const inLib = ctl.items('claude').filter((i) => i.inLibrary).map((i) => i.id).sort()
    expect(inLib).toEqual(['claude:mcp:postgres', 'claude:skill:sql-helper'])
  })

  it('a repeated item (id with #2) stored by hand while a profile is active stays stored on restore', () => {
    const { home, ctl } = fresh()
    // The same skill in ~/.agents/skills and in the old ~/.codex/skills: the second one is codex:skill:dup-video#2.
    for (const dir of [join(home.home, '.agents', 'skills'), join(home.home, '.codex', 'skills')]) write(join(dir, 'dup-video', 'SKILL.md'), skill('dup-video', 'Render video clips with ffmpeg.'))
    expect(ctl.items('codex').filter((i) => i.name === 'dup-video').map((i) => i.id)).toEqual(['codex:skill:dup-video', 'codex:skill:dup-video#2'])
    ctl.applyProfile('video', 'codex')
    ctl.store(['codex:skill:dup-video#2'], { ai: 'codex' })
    ctl.restore('codex')
    expect(ctl.items('codex').filter((i) => i.name === 'dup-video').map((i) => [i.id, !!i.inLibrary])).toEqual([
      ['codex:skill:dup-video', false],
      ['codex:skill:dup-video#2', true],
    ])
  })

  it('a pin matches like a target: a plugin by its name before the @, an item by the end of its id', () => {
    const { home, ctl } = fresh()
    const root = join(home.cache, 'caveman-plugin')
    write(join(root, '.claude-plugin', 'plugin.json'), { name: 'caveman', description: 'Terse answers' })
    write(join(root, 'skills', 'talk', 'SKILL.md'), '---\nname: talk\ndescription: Talk with fewer words.\n---\n\nTalk.\n')
    const installed = join(home.home, '.claude', 'plugins', 'installed_plugins.json')
    const data = json(installed)
    data.plugins['caveman@other-mkt'] = [{ scope: 'user', installPath: root }]
    write(installed, data)
    ctl.pin(['caveman', 'agent:game-designer'])
    const r = ctl.applyProfile('video', 'claude')
    expect(ids(r.store)).not.toContain('claude:plugin:caveman@other-mkt')
    expect(ids(r.store)).not.toContain('claude:agent:game-designer')
    expect(ids(r.pinned)).toEqual(expect.arrayContaining(['claude:plugin:caveman@other-mkt', 'claude:skill:caveman', 'claude:agent:game-designer']))
    expect(ctl.unmatchedPins(['caveman', 'nothing-like-it'])).toEqual(['nothing-like-it'])
  })

  it('a profile in Codex uses enabled = false and comes back', () => {
    const { ctl, snap } = fresh()
    const before = snap()
    const r = ctl.applyProfile('games', 'codex')
    expect(r.profile).toBe('games')
    expect(ids(r.store)).toEqual(['codex:skill:codex-data'])
    // blender is about games (3D): it stays on.
    expect(ids(r.store)).not.toContain('codex:mcp:blender')
    ctl.restore('codex')
    removeRouter(ctl)
    expect(snap()).toEqual(before)
  })

  it('simulate shows the plan without changing; an unknown profile is an error', () => {
    const { ctl, snap } = fresh()
    const before = snap()
    const r = ctl.applyProfile('video', 'claude', { simulate: true })
    expect(r.store.length).toBeGreaterThan(0)
    expect(snap()).toEqual(before)
    expect(ctl.context(['claude'])[0]!.profile).toBeNull()
    expect(() => ctl.applyProfile('missing', 'claude')).toThrow(/Unknown profile/)
  })
})

describe('router on demand: find and load', { timeout: 30000 }, () => {
  it('finds in the library, with the suggested profile, and loads the instructions', () => {
    const { ctl } = fresh()
    ctl.applyProfile('web', 'claude')
    const r = ctl.find('fazer um vídeo com legenda', { ai: 'claude' })
    expect(r.profile!.id).toBe('video')
    expect(r.items.map((i) => i.id)).toContain('claude:skill:remotion-video')
    expect(r.items.every((i) => !i.enabled)).toBe(true)
    // What is already on does not come back (the AI already sees it); with all, it does.
    expect(ctl.find('react tailwind', { ai: 'claude' }).items.map((i) => i.id)).not.toContain('claude:skill:frontend-ui')
    expect(ctl.find('react tailwind', { ai: 'claude', all: true }).items[0]!.id).toBe('claude:skill:frontend-ui')

    const s = ctl.load('claude:skill:remotion-video', { ai: 'claude' })
    expect(s.instructions).toBe('# remotion-video\n\nInstructions of remotion-video.')
    expect(s.files).toEqual(['rules/timing.md'])
    expect(String(s.folder)).toMatch(/library/)
    const mcp = ctl.load('claude:mcp:postgres', { ai: 'claude' })
    expect(mcp.howToEnable).toMatch(/library return/)
    // activate_profile only previews with automatic mode off: it is offered only with it on.
    expect(mcp.howToEnable).not.toMatch(/activate_profile/)
    ctl.enableAuto()
    expect(ctl.load('claude:mcp:postgres', { ai: 'claude' }).howToEnable).toMatch(/library return .*activate_profile/)
    ctl.disableAuto()
    expect(ctl.load('nothing', { ai: 'claude' })).toEqual({ error: 'Could not find "nothing". Call find_skills first.' })
  })

  it('a .mcp.json server waiting for approval in Claude Code is not offered; one turned off in /mcp is', () => {
    const { home, ctl } = fresh()
    const found = () => ctl.find('shared server', { ai: 'claude' }).items.map((i) => i.id)
    expect(found()).not.toContain('claude:project:mcp:shared')
    write(join(home.project, '.claude', 'settings.local.json'), { enabledMcpjsonServers: ['shared'] })
    const cfg = json(join(home.home, '.claude.json'))
    cfg.projects[home.project.replace(/\\/g, '/')].disabledMcpServers = ['shared']
    write(join(home.home, '.claude.json'), cfg)
    expect(found()).toContain('claude:project:mcp:shared')
  })

  it('finds and loads a skill from inside a turned-off plugin', () => {
    const { ctl } = fresh()
    ctl.store(['vid@mkt'], { ai: 'claude' })
    const r = ctl.find('subtitles for a video', { ai: 'claude' })
    expect(r.items[0]!.id).toBe('claude:skill:vid:subtitles')
    const s = ctl.load('claude:skill:vid:subtitles', { ai: 'claude' })
    expect(s.instructions).toMatch(/Instructions of subtitles/)
    const a = ctl.load('claude:agent:vid:editor', { ai: 'claude' })
    expect(a.note).toMatch(/subagent/i)
    expect(a.note).not.toMatch(/activate_profile/)
    ctl.enableAuto()
    expect(ctl.load('claude:agent:vid:editor', { ai: 'claude' }).note).toMatch(/activate_profile/)
  })
})

describe('context and recommendations', { timeout: 30000 }, () => {
  it('total per AI, heavy servers outside the profile and the real measurement', async () => {
    const { home, ctl } = fresh()
    const [claude] = ctl.context(['claude'])
    expect(claude!.total).toBe(claude!.items.reduce((s, i) => s + (i.enabled ? i.tokens : 0), 0))
    expect(ctl.present()).toEqual(['claude', 'cursor', 'codex'])
    // Without measuring, the Cursor server (full schemas) shows up as heavy.
    const rec = ctl.recommendations(ctl.context(['cursor']))
    expect(rec[0]!.command).toBe('library store cursor:mcp:figma')
    // Measures with a fake server: the cost becomes the real one.
    const server = join(home.root, 'server.mjs')
    write(server, FAKE_SERVER)
    write(join(home.home, '.claude.json'), { mcpServers: { fake: { command: process.execPath, args: [server] } } })
    const measurements = await ctl.measure(['claude'], { listSkipped: true })
    // The project's .mcp.json server is not approved yet: it is not started.
    expect(measurements).toEqual([{ name: 'fake', tools: 2 }, { name: 'shared', skipped: 'off' }])
    // Without listSkipped, only what was measured comes back (as before).
    expect(await ctl.measure(['claude'])).toEqual([{ name: 'fake', tools: 2 }])
    const fake = ctl.items('claude').find((i) => i.id === 'claude:mcp:fake')!
    expect(fake.estimated).toBe(false)
    expect(fake.tools).toEqual(['one', 'two'])
    // The measurement keeps only the tools, never the configuration, in the shared format.
    const saved = readFileSync(join(home.home, '.specialist-agent', 'mcp-measurements.json'), 'utf8')
    expect(saved).not.toContain('server.mjs')
    expect(Object.values(JSON.parse(saved))[0]).toMatchObject({ tools: [{ name: 'one' }, { name: 'two' }], at: '2026-11-09T12:00:00.000Z' })
  })

  it('ENABLE_TOOL_SEARCH turned off in settings.json (not in the environment) also gives the recommendation', () => {
    const { home, ctl } = fresh()
    const toolSearch = () => ctl.recommendations(ctl.context(['claude'])).filter((r) => /ENABLE_TOOL_SEARCH/.test(r.text))
    expect(toolSearch()).toEqual([])
    const settings = join(home.home, '.claude', 'settings.json')
    write(settings, { ...json(settings), env: { ENABLE_TOOL_SEARCH: 'false' } })
    expect(toolSearch().map((r) => r.text)).toEqual([expect.stringContaining('ENABLE_TOOL_SEARCH=false')])
    // The environment wins over settings.json, as in the cost.
    const env = createController({ home: home.home, project: home.project, env: { ENABLE_TOOL_SEARCH: 'true' }, os: 'linux', catalog, now: NOW })
    expect(env.recommendations(env.context(['claude'])).filter((r) => /ENABLE_TOOL_SEARCH/.test(r.text))).toEqual([])
  })

  it('the meter refuses a remote server and says when the server does not answer', async () => {
    await expect(measureServer({ url: 'https://x' })).rejects.toThrow(/remote/)
    await expect(measureServer({ command: process.execPath, args: ['-e', 'setTimeout(()=>{},5000)'] }, { timeout: 300 })).rejects.toThrow(/in time/)
  })

  it('a server that dies before reading what is sent fails the measurement, not the process (EPIPE)', async () => {
    const { home } = fresh()
    // Answers initialize with stdin already closed and exits: the next message finds the pipe closed (on Mac and Linux
    // the write fails with EPIPE; on Windows the shell in between keeps the pipe open, so only the exit shows).
    const server = join(home.root, 'dies.mjs')
    write(server, "process.stdin.destroy()\nprocess.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }) + '\\n', () => process.exit(0))\n")
    for (let n = 0; n < 5; n++) await expect(measureServer({ command: process.execPath, args: [server] }, { timeout: 5000 })).rejects.toThrow(/closed|EPIPE|EOF/)
    await expect(measureServer({ command: process.execPath, args: ['-e', ''] }, { timeout: 5000 })).rejects.toThrow(/closed/)
  })
})

const FAKE_SERVER = `
import { createInterface } from 'node:readline'
const rl = createInterface({ input: process.stdin })
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } })
  if (m.method === 'tools/list' && !m.params?.cursor) out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'one', description: 'First', inputSchema: { type: 'object' } }], nextCursor: 'p2' } })
  if (m.method === 'tools/list' && m.params?.cursor === 'p2') out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'two', description: 'Second', inputSchema: { type: 'object' } }] } })
})
`

describe('configuration: never lose it and always have a way back (R1, R2)', { timeout: 30000 }, () => {
  const read = (p: string) => readFileSync(p, 'utf8')
  const item = (ctl: ReturnType<typeof fresh>['ctl'], id: string) => ctl.items('claude').find((i) => i.id === id)!

  it('store (flag) stops with the path in the error and leaves settings.json the same byte by byte', () => {
    const { home, ctl } = fresh()
    const it = item(ctl, 'claude:plugin:vid@mkt')
    const target = join(home.home, '.claude', 'settings.json')
    for (const bad of ['{\n  // comment\n  "theme": dark\n}', '{"theme":"dark",,}', '[1, 2]', '"text"', '']) {
      writeFileSync(target, bad)
      expect(() => ctl.library.store(it), bad).toThrow(target)
      expect(read(target)).toBe(bad)
      expect(ctl.library.read().stored).toEqual([])
    }
  })

  it('store (json) with an unreadable ~/.claude.json touches nothing and the item does not go to the library', () => {
    const { home, ctl } = fresh()
    const it = item(ctl, 'claude:mcp:playwright')
    const target = join(home.home, '.claude.json')
    const bad = '{ "mcpServers": { "playwright": {}, \n}'
    writeFileSync(target, bad)
    expect(() => ctl.library.store(it)).toThrow(target)
    expect(read(target)).toBe(bad)
    expect(existsSync(join(home.home, '.specialist-agent', 'library', 'claude', 'mcp', 'playwright.json'))).toBe(false)
    expect(ctl.library.read().stored).toEqual([])
  })

  it('a read error that is not a missing file stops too (a folder in place of the file)', () => {
    const { home, ctl } = fresh()
    const it = item(ctl, 'claude:plugin:vid@mkt')
    const target = join(home.home, '.claude', 'settings.json')
    rmSync(target)
    mkdirSync(target)
    expect(() => ctl.library.store(it)).toThrow(target)
    expect(existsSync(target)).toBe(true)
  })

  it('return (json and flag) with the file unreadable stops and the item stays stored', () => {
    const { home, ctl } = fresh()
    ctl.store(['playwright', 'vid@mkt'], { ai: 'claude' })
    const claudeJson = join(home.home, '.claude.json')
    const settings = join(home.home, '.claude', 'settings.json')
    const list = ctl.library.read().stored
    for (const [file, id] of [[claudeJson, 'claude:mcp:playwright'], [settings, 'claude:plugin:vid@mkt']] as const) {
      const bad = '{ // x }'
      writeFileSync(file, bad)
      expect(() => ctl.library.unstore(list.find((g) => g.id === id)!), id).toThrow(file)
      expect(read(file)).toBe(bad)
    }
    expect(ctl.library.read().stored).toHaveLength(2)
    expect(existsSync(join(home.home, '.specialist-agent', 'library', 'claude', 'mcp', 'playwright.json'))).toBe(true)
  })

  it('create (json and toml) with the file unreadable does not write the router and notes nothing', () => {
    const { home, ctl } = fresh()
    const mcp = join(home.home, '.cursor', 'mcp.json')
    writeFileSync(mcp, '{ "mcpServers": // x }')
    expect(() => ctl.library.create({ ai: 'cursor', lever: { mode: 'json', file: mcp, key: ['mcpServers', 'specialist-context'] }, value: { command: 'npx' } })).toThrow(mcp)
    expect(read(mcp)).toBe('{ "mcpServers": // x }')
    const toml = join(home.home, '.codex', 'config.toml')
    rmSync(toml)
    mkdirSync(toml)
    expect(() => ctl.library.create({ ai: 'codex', lever: { mode: 'toml', file: toml, table: ['mcp_servers', 'specialist-context'] }, value: { command: 'npx' } })).toThrow(toml)
    expect(ctl.library.read().created).toEqual([])
  })

  it('an unreadable manifest, or one of another version: nothing changes, not even the item that was going to the library', () => {
    const { home, ctl } = fresh()
    const manifest = ctl.library.file
    for (const bad of ['{"version":2,"stored":[]}', '{"version":1,}', '[]']) {
      mkdirSync(join(manifest, '..'), { recursive: true })
      writeFileSync(manifest, bad)
      expect(() => ctl.store(['frontend-ui'], { ai: 'claude' }), bad).toThrow(manifest)
      expect(read(manifest)).toBe(bad)
      expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
      expect(() => ctl.applyProfile('video', 'claude')).toThrow(manifest)
      expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    }
  })

  it('JSON with a BOM is read and rewritten', () => {
    const { home, ctl } = fresh()
    const target = join(home.home, '.claude', 'settings.json')
    writeFileSync(target, String.fromCharCode(0xfeff) + read(target))
    ctl.store(['vid@mkt'], { ai: 'claude' })
    // The rest of the file stays byte for byte, the BOM included.
    expect(read(target).charCodeAt(0)).toBe(0xfeff)
    const data = JSON.parse(read(target).slice(1))
    expect(data.enabledPlugins['vid@mkt']).toBe(false)
    expect(data.theme).toBe('dark')
  })

  it('.sa-bak keeps the previous content, one per operation, and the next operation replaces the copy', () => {
    const { home, ctl } = fresh()
    const target = join(home.home, '.claude.json')
    const bak = target + '.sa-bak'
    const original = read(target)
    // A profile writes ~/.claude.json several times (several servers and the router's server): the copy is the one before everything.
    ctl.applyProfile('video', 'claude')
    expect(read(bak)).toBe(original)
    const middle = read(target)
    expect(middle).not.toBe(original)
    ctl.restore('claude')
    expect(read(bak)).toBe(middle)
  })

  it('a file that did not exist has no copy; the Codex toml has one', () => {
    const { home, ctl } = fresh()
    rmSync(join(home.home, '.cursor', 'mcp.json'))
    ctl.ensureRouter('cursor')
    expect(existsSync(join(home.home, '.cursor', 'mcp.json'))).toBe(true)
    expect(existsSync(join(home.home, '.cursor', 'mcp.json.sa-bak'))).toBe(false)
    const toml = join(home.home, '.codex', 'config.toml')
    const before = read(toml)
    const settings = join(home.home, '.claude', 'settings.json')
    const settingsBefore = read(settings)
    ctl.store(['codex:mcp:blender', 'vid@mkt'])
    expect(read(toml + '.sa-bak')).toBe(before)
    expect(read(settings + '.sa-bak')).toBe(settingsBefore)
  })

  it.skipIf(process.platform === 'win32')('the rewritten file and its copy keep the previous mode; the stored server is born 600', () => {
    const { home, ctl } = fresh()
    const target = join(home.home, '.claude.json')
    chmodSync(target, 0o640)
    ctl.store(['playwright'], { ai: 'claude' })
    expect(statSync(target).mode & 0o777).toBe(0o640)
    expect(statSync(target + '.sa-bak').mode & 0o777).toBe(0o640)
    expect(statSync(join(home.home, '.specialist-agent', 'library', 'claude', 'mcp', 'playwright.json')).mode & 0o777).toBe(0o600)
  })
})

describe('store and return without --ai check the targets as with a single AI (R13)', { timeout: 30000 }, () => {
  it('a target that exists in no present AI: error, and not even the other targets change', () => {
    const { home, ctl, snap } = fresh()
    const before = snap()
    for (const asked of [undefined, 'all' as const]) {
      expect(() => ctl.store(['frontend-ui', 'missing'], { ai: asked }), String(asked)).toThrow('Could not find "missing"')
      expect(() => ctl.store(['missing'], { ai: asked })).toThrow(/Could not find/)
      expect(snap()).toEqual(before)
    }
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(ctl.library.read().stored).toEqual([])
    // An id of an AI that is not present is not found either.
    expect(() => ctl.store(['windsurf:skill:x'])).toThrow(/Could not find/)
  })

  it('an ambiguous target inside one AI lists the ids, and nothing changes', () => {
    const { home, ctl, snap } = fresh()
    write(join(home.home, '.claude', 'commands', 'frontend-ui.md'), '---\ndescription: Opens the UI\n---\n\nOpen.\n')
    const before = snap()
    expect(() => ctl.store(['remotion-video', 'frontend-ui'])).toThrow(/ambiguous: claude:command:frontend-ui, claude:skill:frontend-ui/)
    expect(snap()).toEqual(before)
    expect(ctl.library.read().stored).toEqual([])
    // The whole id resolves.
    const [r] = ctl.store(['claude:skill:frontend-ui'])
    expect(ids(r!.store)).toEqual(['claude:skill:frontend-ui'])
  })

  it('a target that exists in one AI and not in the other counts only where it exists', () => {
    const { ctl } = fresh()
    const r = ctl.store(['cursor-web', 'blender', 'remotion-video'])
    expect(r.map((x) => [x.ai, ids(x.store)])).toEqual([
      ['claude', ['claude:skill:remotion-video']],
      ['cursor', ['cursor:skill:cursor-web']],
      ['codex', ['codex:mcp:blender']],
    ])
  })

  it('return checks the same way', () => {
    const { ctl, snap } = fresh()
    ctl.store(['remotion-video', 'cursor-web', 'blender'])
    const before = snap()
    expect(() => ctl.unstore(['remotion-video', 'missing'])).toThrow('Could not find "missing"')
    expect(() => ctl.unstore(['frontend-ui'])).toThrow(/Could not find/)
    expect(snap()).toEqual(before)
    expect(ctl.library.read().stored).toHaveLength(3)
    const r = ctl.unstore(['remotion-video', 'cursor-web', 'blender'])
    expect(r.flatMap((x) => ids(x.enable))).toEqual(['claude:skill:remotion-video', 'cursor:skill:cursor-web', 'codex:mcp:blender'])
  })
})

describe('the npx server registration on Windows (R14) and the secret out of the description (R16)', { timeout: 30000 }, () => {
  const read = (p: string) => readFileSync(p, 'utf8')
  const withOs = (home: ReturnType<typeof fresh>['home'], os: 'win' | 'linux') => createController({ home: home.home, project: home.project, env: {}, os, catalog, now: NOW })
  const WIN_ARGS = ['/c', 'npx', '-y', 'specialist-context', 'mcp', '--compact']

  it('the npx registration the controller created becomes cmd /c npx; the manifest follows and removal still finds it', () => {
    const { home } = fresh()
    const linux = withOs(home, 'linux')
    linux.ensureRouter('cursor')
    linux.ensureRouter('codex')
    const cursorMcp = join(home.home, '.cursor', 'mcp.json')
    const toml = join(home.home, '.codex', 'config.toml')
    expect(json(cursorMcp).mcpServers['specialist-context'].command).toBe('npx')
    const win = withOs(home, 'win')
    win.ensureRouter('cursor')
    win.ensureRouter('codex')
    expect(json(cursorMcp).mcpServers['specialist-context']).toEqual({ command: 'cmd', args: WIN_ARGS })
    const table = tableByPath(parseToml(read(toml)), ['mcp_servers', 'specialist-context'])!
    expect(table.values.command).toBe('cmd')
    expect(table.values.args).toEqual(WIN_ARGS)
    expect(read(toml)).toContain('# servers')
    expect(win.library.read().created.find((c) => c.ai === 'cursor' && c.lever.mode === 'json')!.value).toEqual({ command: 'cmd', args: WIN_ARGS })
    // A second time changes nothing.
    const before = read(cursorMcp)
    win.ensureRouter('cursor')
    expect(read(cursorMcp)).toBe(before)
    // Everything the controller created goes, in the new format, and the files are back to what they were.
    const r = win.library.removeCreated('cursor')
    expect(r.removed.length).toBeGreaterThan(0)
    expect(json(cursorMcp).mcpServers['specialist-context']).toBeUndefined()
  })

  it('--simulate lists the npx registration it would turn into cmd /c npx, without changing it', () => {
    const { home } = fresh()
    const linux = withOs(home, 'linux')
    linux.ensureRouter('cursor')
    linux.ensureRouter('codex')
    const win = withOs(home, 'win')
    const before = snapshot(home.root, () => false)
    const simulated = [win.ensureRouter('cursor', { simulate: true }), win.ensureRouter('codex', { simulate: true })]
    expect(simulated).toEqual([['specialist-context (MCP, cmd /c npx)'], ['specialist-context (MCP, cmd /c npx)']])
    expect(snapshot(home.root, () => false)).toEqual(before)
    // The real run prints the same lines.
    expect([win.ensureRouter('cursor'), win.ensureRouter('codex')]).toEqual(simulated)
  })

  it("an npx registration the person created or changed stays as it is", () => {
    const { home } = fresh()
    const cursorMcp = join(home.home, '.cursor', 'mcp.json')
    const toml = join(home.home, '.codex', 'config.toml')
    // Nothing in the manifest: the registration is the person's.
    writeFileSync(cursorMcp, JSON.stringify({ mcpServers: { 'specialist-context': { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] } } }))
    withOs(home, 'win').ensureRouter('cursor')
    expect(json(cursorMcp).mcpServers['specialist-context']).toEqual({ command: 'npx', args: ['-y', 'specialist-context', 'mcp'] })
    // The controller created it, the person changed it later: it stays.
    rmSync(cursorMcp)
    withOs(home, 'linux').ensureRouter('cursor')
    const edited = { command: 'npx', args: ['-y', 'specialist-context', 'mcp', '--compact', '--extra'] }
    writeFileSync(cursorMcp, JSON.stringify({ mcpServers: { 'specialist-context': edited } }))
    withOs(home, 'win').ensureRouter('cursor')
    expect(json(cursorMcp).mcpServers['specialist-context']).toEqual(edited)
    withOs(home, 'linux').ensureRouter('codex')
    writeFileSync(toml, read(toml).replace('"--compact"', '"--compact", "--extra"'))
    const before = read(toml)
    withOs(home, 'win').ensureRouter('codex')
    expect(read(toml)).toBe(before)
  })

  it('the Codex connector table the person changed (args, another key, a subtable) stays when the router is turned off', () => {
    for (const change of [
      (text: string) => text.replace('"--compact"', '"--compact", "--extra"'),
      (text: string) => text.replace(/(\[mcp_servers\.specialist-context\]\n)/, '$1env = { KEY = "x" }\n'),
      (text: string) => text + '\n[mcp_servers.specialist-context.env]\nKEY = "x"\n',
    ]) {
      const { home, ctl } = fresh()
      const toml = join(home.home, '.codex', 'config.toml')
      ctl.store(['codex:mcp:blender'])
      expect(tableByPath(parseToml(read(toml)), ['mcp_servers', 'specialist-context'])).toBeTruthy()
      writeFileSync(toml, change(read(toml)))
      const edited = read(toml)
      write(join(home.home, '.specialist-agent', 'profiles.json'), { version: 1, router: false })
      expect(ctl.unstore(['codex:mcp:blender'])[0]!.router.join(' ')).toMatch(/= \S*config\.toml.*mcp_servers\.specialist-context/)
      // Only the blender line changed back: the edited connector table is all there.
      expect(read(toml)).toBe(edited.replace('[mcp_servers.blender]\nenabled = false\n', '[mcp_servers.blender]\n'))
      expect(ctl.library.read().created.filter((c) => c.ai === 'codex')).toEqual([])
    }
    // Unchanged, it goes.
    const { home, ctl } = fresh()
    ctl.store(['codex:mcp:blender'])
    write(join(home.home, '.specialist-agent', 'profiles.json'), { version: 1, router: false })
    const r = ctl.unstore(['codex:mcp:blender'])
    expect(r[0]!.router.join(' ')).toContain('mcp_servers.specialist-context')
    expect(tableByPath(parseToml(read(join(home.home, '.codex', 'config.toml'))), ['mcp_servers', 'specialist-context'])).toBeUndefined()
  })

  it('a Codex connector written as an inline table or with dotted keys is not appended again: config.toml stays the same', () => {
    for (const form of ['[mcp_servers]\nspecialist-context = { command = "npx", args = ["x"] }\n', 'mcp_servers.specialist-context.command = "npx"\n\n[mcp_servers.blender]\ncommand = "uvx"\n']) {
      const { home, ctl } = fresh()
      const toml = join(home.home, '.codex', 'config.toml')
      writeFileSync(toml, form)
      ctl.ensureRouter('codex')
      expect(read(toml)).toBe(form)
      expect(ctl.library.create({ ai: 'codex', lever: { mode: 'toml', file: toml, table: ['mcp_servers', 'specialist-context'] }, value: { command: 'npx' } })).toBe(false)
      expect(read(toml)).toBe(form)
    }
  })

  it('removing what was created lists an edited Codex connector as kept', () => {
    const { home, ctl } = fresh()
    const toml = join(home.home, '.codex', 'config.toml')
    ctl.ensureRouter('codex')
    writeFileSync(toml, read(toml).replace('"--compact"', '"--compact", "--extra"'))
    const r = ctl.library.removeCreated('codex')
    expect(r.kept).toEqual([`${toml} (mcp_servers.specialist-context)`])
    expect(read(toml)).toContain('"--extra"')
  })

  const SECRET = 'sk-SECRET-123'
  const withSecret = () => {
    const c = fresh()
    const file = join(c.home.home, '.claude.json')
    const cfg = json(file)
    cfg.mcpServers = {
      ...cfg.mcpServers,
      remote: { type: 'http', url: `https://user:${SECRET}@mcp.example.com:8443/mcp?api_key=${SECRET}` },
      command: { type: 'stdio', command: 'npx', args: ['-y', '@org/server-mcp@1.2.3', `--token=${SECRET}`], env: { KEY: SECRET } },
      docker: { type: 'stdio', command: 'docker', args: ['run', '-i', '-e', `KEY=${SECRET}`, 'image'] },
      script: { type: 'stdio', command: 'node', args: ['/home/ana/server.js', `--password=${SECRET}`] },
      inside: { type: 'stdio', command: `npx -y @org/inside-mcp --token=${SECRET}` },
      windows: { type: 'stdio', command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\srv\\index.js', `--key=${SECRET}`] },
      quoted: { type: 'stdio', command: `"C:\\My Tools\\npx" -y pkg-q --key=${SECRET}` },
      mac: { type: 'stdio', command: '/Users/ana/Library/Application Support/Foo/server', args: ['--port', '1', `--key=${SECRET}`] },
      spaced: { type: 'stdio', command: 'C:\\Program Files\\nodejs\\npx', args: ['-y', 'pkg', `--key=${SECRET}`] },
    }
    writeFileSync(file, JSON.stringify(cfg, null, 2))
    return c
  }

  it('the server description carries no secret: only the origin, or the executable and the package', () => {
    const { ctl } = withSecret()
    const d = (name: string) => ctl.items('claude').find((i) => i.id === `claude:mcp:${name}`)!.description
    expect(d('remote')).toBe('https://mcp.example.com:8443')
    expect(d('command')).toBe('npx @org/server-mcp@1.2.3')
    expect(d('docker')).toBe('docker')
    expect(d('script')).toBe('node')
    expect(d('playwright')).toBe('npx @playwright/mcp@latest')
    expect(d('inside')).toBe('npx @org/inside-mcp')
    expect(d('windows')).toBe('C:\\Program Files\\nodejs\\node.exe')
    expect(d('quoted')).toBe('"C:\\My Tools\\npx" pkg-q')
    // With the arguments apart, the command is the whole executable, even with spaces and no .exe.
    expect(d('mac')).toBe('"/Users/ana/Library/Application Support/Foo/server"')
    expect(d('spaced')).toBe('"C:\\Program Files\\nodejs\\npx" pkg')
    for (const i of ctl.items('claude')) {
      expect(JSON.stringify(i.description), i.id).not.toContain(SECRET)
      // The manifest description goes through this on every read: read again, it stays the same.
      if (i.kind === 'mcp') expect(descriptionWithoutSecrets(i.description), i.id).toBe(i.description)
    }
  })

  it('a command with the arguments inside it is split first; a description read again stays the same', () => {
    expect(commandDescription(`npx -y pkg --token=${SECRET}`)).toBe('npx pkg')
    expect(commandDescription(`C:\\Program Files\\nodejs\\node.exe server.js --token=${SECRET}`)).toBe('C:\\Program Files\\nodejs\\node.exe')
    expect(commandDescription(`npx -y mcp.example.com --token=${SECRET}`)).toBe('npx mcp.example.com')
    expect(commandDescription(`docker run -e KEY=${SECRET} image`)).toBe('docker')
    // The manifest description goes through this on every read: a path with spaces is not cut at the first space.
    for (const ok of ['C:\\Program Files\\nodejs\\node.exe', 'npx pkg', 'C:\\Program Files\\nodejs\\npx.cmd pkg', 'docker', 'https://x.io', '"C:\\My Tools\\npx" pkg-q', '"/Users/ana/Library/Application Support/Foo/server"'])
      expect(descriptionWithoutSecrets(ok)).toBe(ok)
    expect(commandDescription(`"C:\\My Tools\\npx" -y pkg-q --key=${SECRET}`)).toBe('"C:\\My Tools\\npx" pkg-q')
    expect(descriptionWithoutSecrets(`npx -y pkg --token=${SECRET}`)).toBe('npx pkg')
  })

  it('storing puts no secret in the manifest nor in the find summary; the whole configuration goes to the library with mode 600', () => {
    const { home, ctl } = withSecret()
    ctl.store(['remote', 'command', 'docker', 'script'], { ai: 'claude' })
    expect(read(ctl.library.file)).not.toContain(SECRET)
    const found = ctl.find('server remote docker node npx', { ai: 'claude', all: true })
    expect(found.items.length).toBeGreaterThan(0)
    expect(JSON.stringify(found)).not.toContain(SECRET)
    const kept = json(join(home.home, '.specialist-agent', 'library', 'claude', 'mcp', 'command.json'))
    expect(kept.args).toContain(`--token=${SECRET}`)
    ctl.unstore(['command'], { ai: 'claude' })
    expect(json(join(home.home, '.claude.json')).mcpServers.command.env.KEY).toBe(SECRET)
  })

  it('a description already written with the whole line is replaced on the next manifest read', () => {
    const { ctl } = withSecret()
    ctl.store(['command', 'remote'], { ai: 'claude' })
    const m = json(ctl.library.file)
    m.stored.find((g: { name: string }) => g.name === 'command').description = `npx -y @org/server-mcp@1.2.3 --token=${SECRET}`
    m.stored.find((g: { name: string }) => g.name === 'remote').description = `https://mcp.example.com/mcp?api_key=${SECRET}`
    writeFileSync(ctl.library.file, JSON.stringify(m))
    const stored = ctl.library.read().stored
    expect(stored.find((g) => g.name === 'command')!.description).toBe('npx @org/server-mcp@1.2.3')
    expect(stored.find((g) => g.name === 'remote')!.description).toBe('https://mcp.example.com')
    expect(JSON.stringify(ctl.find('server', { ai: 'claude' }))).not.toContain(SECRET)
    // The next change rewrites the manifest already clean.
    ctl.store(['docker'], { ai: 'claude' })
    expect(read(ctl.library.file)).not.toContain(SECRET)
  })

  it('recommendations look at the server configuration, not the description', () => {
    const { home } = fresh()
    const file = join(home.home, '.claude.json')
    const build = (args: string[]) => {
      const cfg = json(file)
      cfg.mcpServers['specialist-context'] = { type: 'stdio', command: 'npx', args }
      writeFileSync(file, JSON.stringify(cfg))
      const ctl = withOs(home, 'linux')
      return ctl.recommendations(ctl.context(['claude'])).filter((r) => /--compact/.test(r.text))
    }
    expect(build(['-y', 'specialist-context', 'mcp'])).toHaveLength(1)
    expect(build(['-y', 'specialist-context', 'mcp', '--compact'])).toHaveLength(0)
    // The old Portuguese option name is not compact.
    expect(build(['-y', 'specialist-context', 'mcp', '--compacto'])).toHaveLength(1)
    // On Windows the command is cmd /c npx: the configuration tells.
    const cfg = json(file)
    cfg.mcpServers['specialist-context'] = { type: 'stdio', command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-context', 'mcp'] }
    writeFileSync(file, JSON.stringify(cfg))
    const ctl = withOs(home, 'win')
    expect(ctl.recommendations(ctl.context(['claude'])).filter((r) => /--compact/.test(r.text))).toHaveLength(1)
  })
})

describe("the manager's router and connector (specialist-router, specialist-agent)", { timeout: 30000 }, () => {
  const MANAGER_ROUTER = '---\nname: specialist-router\ndescription: "Task needs a skill? Call find_skills (specialist-agent MCP)."\n---\n\n# router\n'
  const MANAGER_SERVER = { type: 'stdio', command: 'npx', args: ['-y', 'specialist-agent', 'mcp', '--compact'] }

  it('stay where they are, keep their records and are never stored', () => {
    const { home, ctl } = fresh()
    const routerFile = join(home.home, '.claude', 'skills', 'specialist-router', 'SKILL.md')
    write(routerFile, MANAGER_ROUTER)
    const claudeJson = join(home.home, '.claude.json')
    const cfg = json(claudeJson)
    cfg.mcpServers['specialist-agent'] = MANAGER_SERVER
    write(claudeJson, cfg)
    write(join(home.home, '.specialist-agent', 'library', 'manifest.json'), {
      version: 1,
      stored: [],
      created: [
        { ai: 'claude', lever: { mode: 'file', path: routerFile }, value: MANAGER_ROUTER },
        { ai: 'claude', lever: { mode: 'json', file: claudeJson, key: ['mcpServers', 'specialist-agent'] }, value: MANAGER_SERVER, newlyCreated: { file: false, parent: false } },
      ],
      profiles: {},
    })
    ctl.store(['frontend-ui'], { ai: 'claude' })
    expect(readFileSync(routerFile, 'utf8')).toBe(MANAGER_ROUTER)
    expect(json(claudeJson).mcpServers['specialist-agent']).toEqual(MANAGER_SERVER)
    // The library's own router and connector come in beside them.
    expect(json(claudeJson).mcpServers['specialist-context']).toBeTruthy()
    expect(ctl.library.read().created).toHaveLength(4)
    const items = ctl.items('claude')
    expect(items.find((i) => i.id === 'claude:skill:specialist-router')!.manageable).toBe(false)
    expect(items.find((i) => i.id === 'claude:mcp:specialist-agent')!.manageable).toBe(false)
    expect(() => ctl.store(['specialist-router'], { ai: 'claude' })).toThrow(/Could not find/)
  })
})