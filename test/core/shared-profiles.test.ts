// Sharing, previewing, saving and explaining a profile: the profile as the content of a SAP- code and back, the
// dependencies of each side, a free id, the seals, the weight, the showcase preview, profilePlan and applyProfile with
// a profile object, saveProfile and explainProfile. Every home is a temporary folder, removed at the end.
import { afterAll, describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mcpName } from '../../src/core/controller/catalog-link.ts'
import { enabledSecurity, filesThatChange } from '../../src/core/controller/explain.ts'
import { DEFAULT_PROFILE_IDS, RESERVED_PROFILE_IDS, matches } from '../../src/core/controller/profiles.ts'
import { catalogWeight, freeProfileId, isAdvancedItem, itemSeal, profileFromShared, sharedFromProfile, sharedSides, withDependencies, type SharedProfile } from '../../src/core/controller/share.ts'
import { profilePreview } from '../../src/core/controller/showcase.ts'
import type { ContextItem, Profile } from '../../src/core/controller/types.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { remove } from '../../src/core/node/controller/remove.ts'
import type { Catalog } from '../../src/core/types.ts'
import { makeHome, removeRouter, skill, snapshot, write } from './fake-home.ts'
import { catalog as fakeCatalog } from './fake-catalog.ts'

const NOW = () => new Date('2026-12-05T12:00:00Z')
const roots: string[] = []
afterAll(() => {
  for (const r of roots) remove(r)
})

function home() {
  const h = makeHome()
  roots.push(h.root)
  return h
}

const cat: Catalog = {
  themes: {},
  items: [
    { id: 'Remotion-Video', name: 'Remotion', i: {}, deps: ['ffmpeg-kit'], tok: 120, security: { level: 'ok' } },
    { id: 'ffmpeg-kit', name: 'FFmpeg kit', i: {}, deps: ['remotion-video'], tok: 30, security: { level: 'warning' } },
    { id: 'sql-helper', name: 'SQL helper', i: {}, security: { level: 'risk', reviewed: { level: 'ok' } } },
    { id: 'ghidra', name: 'Ghidra', i: {}, deps: ['jdk'], security: { level: 'risk' } },
    { id: 'jdk', i: {}, tok: 0, security: { level: 'seguro' } },
    { id: 'blender', name: 'Blender', i: {}, advanced: 1 },
    { id: 'figma', name: 'Figma', i: {}, deps: ['jdk'] },
  ],
  packs: [
    { id: 'reverse', mods: ['ghidra'], advanced: true },
    { id: 'mixed', mods: ['jdk', 'figma'], advanced: true },
    { id: 'plain', mods: ['figma'] },
  ],
}

const profile = (over: Partial<Profile>): Profile => ({ id: 'mine', name: 'Mine', description: 'For my videos', keywords: [], categories: [], catalogItems: [], include: [], exclude: [], ...over })
const shared = (over: Partial<SharedProfile>): SharedProfile => ({ version: 1, id: 'p', name: 'P', note: 'n', keywords: [], categories: [], enabled: [], stashed: [], ...over })

describe('matches by catalog id', () => {
  const item = { id: 'claude:skill:anim', name: 'anim', description: 'Animations for video', tags: [], catalogId: 'Remotion-Video' }
  it('include and exclude match the catalog id, without case', () => {
    expect(matches(profile({ include: ['remotion-video'] }), item)).toBe(true)
    expect(matches(profile({ include: ['REMOTION-VIDEO'] }), { ...item, catalogId: undefined })).toBe(false)
  })
  it('exclude by catalog id still wins over include, catalogItems and words', () => {
    expect(matches(profile({ include: ['anim'], catalogItems: ['Remotion-Video'], keywords: ['animations'], exclude: ['remotion-video'] }), item)).toBe(false)
  })
})

describe('sharedFromProfile', () => {
  it('takes the catalog ids of catalogItems and include to enabled and of exclude to stashed; the rest is left out', () => {
    const p = profile({ catalogItems: ['remotion-video', 'ghidra', 'local-thing'], include: ['FIGMA', 'Remotion-Video', 'loose name'], exclude: ['GHIDRA', 'jdk', 'local-thing'], keywords: ['video'], categories: ['media'] })
    const { shared: s, leftOut } = sharedFromProfile(p, cat)
    expect(s).toEqual({ version: 1, id: 'mine', name: 'Mine', note: 'For my videos', keywords: ['video'], categories: ['media'], enabled: ['Remotion-Video', 'figma'], stashed: ['ghidra', 'jdk'] })
    expect(leftOut).toEqual(['local-thing', 'loose name'])
    expect(Object.keys(s)).toEqual(['version', 'id', 'name', 'note', 'keywords', 'categories', 'enabled', 'stashed'])
  })
  it('without a catalog, every entry is left out', () => {
    const { shared: s, leftOut } = sharedFromProfile(profile({ catalogItems: ['a'], exclude: ['b'] }), null)
    expect([s.enabled, s.stashed, leftOut]).toEqual([[], [], ['b', 'a']])
  })
})

describe('dependencies of each side', () => {
  it('puts each dependency before the item that needs it, once, cutting a cycle', () => {
    expect(withDependencies(['remotion-video', 'ffmpeg-kit', 'nope'], cat)).toEqual({ ids: ['ffmpeg-kit', 'Remotion-Video'], missing: ['nope'] })
  })
  it('a dependency of an enabled item is enabled; one that only serves a stashed item stays stashed', () => {
    expect(sharedSides({ enabled: ['figma'], stashed: ['jdk', 'ghidra', 'gone'] }, cat)).toEqual({ enabled: ['jdk', 'figma'], stashed: ['ghidra'], missing: ['gone'] })
    expect(sharedSides({ enabled: ['blender'], stashed: ['ghidra'] }, cat)).toEqual({ enabled: ['blender'], stashed: ['jdk', 'ghidra'], missing: [] })
  })
  it('profileFromShared writes the enabled side to catalogItems and the stashed side to exclude', () => {
    expect(profileFromShared(shared({ name: 'Vídeo', note: 'Para vídeos', keywords: ['video'], categories: ['media'], enabled: ['remotion-video'], stashed: ['ghidra'] }), 'video-2', cat)).toEqual({
      id: 'video-2',
      name: 'Vídeo',
      description: 'Para vídeos',
      keywords: ['video'],
      categories: ['media'],
      catalogItems: ['ffmpeg-kit', 'Remotion-Video'],
      include: [],
      exclude: ['jdk', 'ghidra'],
    })
  })
})

describe('freeProfileId', () => {
  it('keeps a free id, adds -2, -3... to a taken one and never gives a reserved word', () => {
    expect(freeProfileId('travel', ['video'])).toBe('travel')
    expect(freeProfileId('video', ['video', 'web'])).toBe('video-2')
    expect(freeProfileId('video', ['video', 'video-2'])).toBe('video-3')
    expect(freeProfileId('import', [])).toBe('import-2')
    for (const r of RESERVED_PROFILE_IDS) expect(freeProfileId(r, [])).not.toBe(r)
  })
  it('cuts the start so the whole id fits in 32 characters', () => {
    const long = 'a'.repeat(32)
    expect(freeProfileId(long, [long])).toBe(`${'a'.repeat(30)}-2`)
    const dash = `${'b'.repeat(29)}-cc`
    expect(freeProfileId(dash, [dash])).toBe(`${'b'.repeat(29)}-2`)
  })
  it('gives only valid ids: a long id is cut to 32 characters, one that is not valid throws', () => {
    expect(freeProfileId('c'.repeat(40), [])).toBe('c'.repeat(32))
    expect(freeProfileId(`${'d'.repeat(31)}-x`, [])).toBe('d'.repeat(31))
    expect(freeProfileId('Travel', [])).toBe('travel')
    for (const bad of ['', 'Vídeo', '-x', 'a b']) expect(() => freeProfileId(bad, []), bad).toThrow('Invalid profile id')
  })
})

describe('seal, advanced use and weight', () => {
  it('the review wins; a missing or unknown level is none', () => {
    expect(cat.items.map(itemSeal)).toEqual(['ok', 'warning', 'ok', 'risk', 'none', 'none', 'none'])
    expect(itemSeal(undefined)).toBe('none')
  })
  it('advanced: marked, or every pack that has it is advanced', () => {
    const by = (id: string) => cat.items.find((m) => m.id === id)
    expect(['blender', 'ghidra', 'jdk', 'figma', 'sql-helper'].map((id) => isAdvancedItem(by(id), cat.packs))).toEqual([true, true, true, false, false])
  })
  it('sums each estimate once and counts the items without one', () => {
    expect(catalogWeight(['remotion-video', 'Remotion-Video', 'ffmpeg-kit', 'jdk', 'figma', 'nope'], cat)).toEqual({ tokens: 150, withoutEstimate: ['figma'], estimated: true })
    expect(catalogWeight(['figma', 'blender'], cat)).toEqual({ tokens: 0, withoutEstimate: ['figma', 'blender'], estimated: false })
  })
})

describe('profilePreview', () => {
  it('lists enabled, what they need, stashed, missing, the seal count and the cost of what stays enabled', () => {
    const p = profilePreview(shared({ enabled: ['figma', 'remotion-video'], stashed: ['ghidra', 'sql-helper', 'gone'] }), cat)
    expect(p.enabled).toEqual([
      { id: 'figma', name: 'Figma', seal: 'none', advanced: false },
      { id: 'Remotion-Video', name: 'Remotion', seal: 'ok', advanced: false },
    ])
    expect(p.dependencies).toEqual([
      { id: 'jdk', name: 'jdk', seal: 'none', advanced: true },
      { id: 'ffmpeg-kit', name: 'FFmpeg kit', seal: 'warning', advanced: false },
    ])
    expect(p.stashed.map((i) => [i.id, i.seal, i.advanced])).toEqual([
      ['ghidra', 'risk', true],
      ['sql-helper', 'ok', false],
    ])
    expect(p.missing).toEqual(['gone'])
    expect(p.seals).toEqual({ ok: 2, warning: 1, risk: 1, none: 2 })
    // ghidra (stashed) weighs nothing; jdk is 0, figma has no estimate.
    expect(p.cost).toEqual({ tokens: 150, withoutEstimate: ['figma'], estimated: true })
  })
  it('without a catalog, every id is missing and nothing is listed', () => {
    const p = profilePreview(shared({ enabled: ['a'], stashed: ['b'] }), null)
    expect([p.enabled, p.dependencies, p.stashed, p.missing]).toEqual([[], [], [], ['a', 'b']])
    expect(p.cost).toEqual({ tokens: 0, withoutEstimate: [], estimated: false })
  })
})

describe('explain helpers', () => {
  const item = (id: string, over: Partial<ContextItem>): ContextItem => ({ id, ai: 'claude', kind: 'skill', name: id.split(':').pop()!, description: '', scope: 'user', path: '', enabled: false, tokens: 0, tags: [], manageable: true, ...over })
  it('files: each lever target once, enabled first, then the library folder', () => {
    const a = item('claude:skill:a', { lever: { mode: 'file', path: '/h/.claude/skills/a' } })
    const b = item('claude:mcp:b', { lever: { mode: 'json', file: '/h/.claude.json', key: ['mcpServers', 'b'] } })
    const c = item('claude:mcp:c', { lever: { mode: 'json', file: '/h/.claude.json', key: ['mcpServers', 'c'] } })
    expect(filesThatChange({ enable: [a], store: [b, c, item('claude:skill:none', {})] }, '/h/.specialist-agent/library')).toEqual(['/h/.claude/skills/a', '/h/.claude.json', '/h/.specialist-agent/library'])
  })
  it('security: counts the effective seal of each catalog item and lists warning and risk', () => {
    const list = [item('claude:skill:r', { catalogId: 'remotion-video' }), item('claude:skill:f', { catalogId: 'ffmpeg-kit' }), item('claude:skill:g', { catalogId: 'ghidra' }), item('claude:skill:x', {}), item('claude:skill:y', { catalogId: 'gone' })]
    expect(enabledSecurity(list, cat)).toEqual({
      counts: { ok: 1, warning: 1, risk: 1, none: 2 },
      flagged: [
        { id: 'claude:skill:f', name: 'f', seal: 'warning' },
        { id: 'claude:skill:g', name: 'g', seal: 'risk' },
      ],
    })
    expect(enabledSecurity(list, null).counts).toEqual({ ok: 0, warning: 0, risk: 0, none: 5 })
  })
})

describe('exports for the manager', () => {
  it('mcpName gives the server name, or null when -- comes first', () => {
    expect(mcpName('claude mcp add --scope user blender -- uvx blender-mcp')).toBe('blender')
    expect(mcpName('claude mcp add --transport http figma https://mcp.figma.com/mcp')).toBe('figma')
    expect(mcpName('claude mcp add -- uvx blender-mcp')).toBeNull()
    expect(mcpName('npm install -g x')).toBeNull()
  })
  it('the default profile ids, in their fixed order', () => {
    expect(DEFAULT_PROFILE_IDS).toEqual(['video', 'web', 'data', 'games', 'dev', 'terminal', 'local', 'reverse'])
  })
})

/** The fake catalog with a seal on godot-tools, and godot-tools installed as a Claude Code skill. */
function controllerHome(withCatalog = true) {
  const h = home()
  write(join(h.home, '.claude', 'skills', 'godot-tools', 'SKILL.md'), skill('godot-tools', 'Godot scenes and scripts.'))
  const catalog: Catalog = { ...fakeCatalog, items: fakeCatalog.items.map((m) => (m.id === 'godot-tools' ? { ...m, security: { level: 'risk' } } : m)) }
  const ctl = createController({ home: h.home, project: h.project, env: {}, os: 'linux', catalog: withCatalog ? catalog : null, now: NOW })
  const profilesFile = join(h.home, '.specialist-agent', 'profiles.json')
  return { h, ctl, profilesFile, catalog }
}

describe('profilePlan and applyProfile with a profile object', { timeout: 30000 }, () => {
  it('plans and applies a received profile that is not saved, and restore goes back', () => {
    const { h, ctl, catalog } = controllerHome()
    const received = profileFromShared(shared({ enabled: [], stashed: ['GODOT-TOOLS'] }), 'shared-x', catalog)
    expect(received.exclude).toEqual(['godot-tools'])
    const plan = ctl.profilePlan(received, 'claude')
    expect(plan.profile.id).toBe('shared-x')
    expect(plan.store.map((i) => i.id)).toContain('claude:skill:godot-tools')
    const before = snapshot(h.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
    const done = ctl.applyProfile(received, 'claude')
    expect(done.errors).toEqual([])
    expect(done.profile).toBe('shared-x')
    expect(ctl.context(['claude'])[0]!.profile).toBe('shared-x')
    ctl.restore('claude')
    removeRouter(ctl)
    expect(snapshot(h.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))).toEqual(before)
  })
  it('refuses an object with an invalid id and changes nothing', () => {
    const { h, ctl } = controllerHome()
    const before = snapshot(h.root)
    expect(() => ctl.applyProfile(profile({ id: 'Bad Id' }), 'claude')).toThrow('Invalid profile id')
    expect(() => ctl.profilePlan({ ...profile({}), id: '__proto__' }, 'claude')).toThrow('Invalid profile id')
    expect(snapshot(h.root)).toEqual(before)
  })
  it('a real apply refuses an object with a reserved id or the id of another profile with other lists; a simulation shows it', () => {
    const { h, ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, profiles: { mine: { name: 'Mine', exclude: ['blender'] } } })
    const before = snapshot(h.root)
    expect(() => ctl.applyProfile(profile({ id: 'pin', exclude: ['godot-tools'] }), 'claude')).toThrow('reserved word')
    expect(() => ctl.applyProfile(profile({ id: 'web', exclude: ['godot-tools'] }), 'claude')).toThrow('already a profile')
    expect(() => ctl.applyProfile(profile({ id: 'mine', exclude: ['godot-tools'] }), 'claude')).toThrow('already a profile')
    expect(snapshot(h.root)).toEqual(before)
    expect(ctl.applyProfile(profile({ id: 'web', exclude: ['godot-tools'] }), 'claude', { simulate: true }).simulated).toBe(true)
    // The same lists as the saved one (only the name differs): it is that profile, so it applies.
    const done = ctl.applyProfile(profile({ id: 'mine', name: 'Other name', exclude: ['blender'] }), 'claude')
    expect(done.errors).toEqual([])
    expect(ctl.context(['claude'])[0]!.profile).toBe('mine')
  })
})

describe('saveProfile', { timeout: 30000 }, () => {
  it('writes the profile under its id with the disk keys and keeps every other key and profile', () => {
    const { ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, pinned: ['caveman'], profiles: { mine: { name: 'Mine' } }, extra: { a: 1 } })
    const saved = ctl.saveProfile(profile({ id: 'video-2', name: 'Vídeo', description: 'Para vídeos', catalogItems: ['godot-tools'], exclude: ['blender'] }))
    expect(saved.file).toBe(profilesFile)
    expect(JSON.parse(readFileSync(profilesFile, 'utf8'))).toEqual({
      version: 1,
      pinned: ['caveman'],
      extra: { a: 1 },
      profiles: {
        mine: { name: 'Mine' },
        'video-2': { name: 'Vídeo', description: 'Para vídeos', keywords: [], categories: [], catalogItems: ['godot-tools'], include: [], exclude: ['blender'] },
      },
    })
    expect(ctl.profiles().find((p) => p.id === 'video-2')?.exclude).toEqual(['blender'])
    expect(ctl.profilePlan('video-2', 'claude').store.map((i) => i.id)).not.toContain('claude:skill:godot-tools')
  })
  it('refuses a default id or one of the person, unless replace; refuses reserved words and invalid ids', () => {
    const { ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, profiles: { mine: { name: 'Mine' } } })
    const text = readFileSync(profilesFile, 'utf8')
    expect(() => ctl.saveProfile(profile({ id: 'video' }))).toThrow('already a profile')
    expect(() => ctl.saveProfile(profile({ id: 'mine' }))).toThrow('already a profile')
    expect(() => ctl.saveProfile(profile({ id: 'export' }))).toThrow('reserved word')
    expect(() => ctl.saveProfile(profile({ id: '-x' }))).toThrow('Invalid profile id')
    expect(() => ctl.saveProfile(profile({ id: 'pin' }), { replace: true })).toThrow('reserved word')
    expect(readFileSync(profilesFile, 'utf8')).toBe(text)
    ctl.saveProfile(profile({ id: 'mine', name: 'Mine 2' }), { replace: true })
    expect(ctl.profiles().find((p) => p.id === 'mine')?.name).toBe('Mine 2')
  })
  it('an unreadable profiles.json stops with its path and stays the same; a missing one is created', () => {
    const { ctl, profilesFile } = controllerHome()
    expect(ctl.saveProfile(profile({ id: 'first' })).profile.id).toBe('first')
    writeFileSync(profilesFile, '{ broken')
    expect(() => ctl.saveProfile(profile({ id: 'second' }))).toThrow(profilesFile)
    expect(readFileSync(profilesFile, 'utf8')).toBe('{ broken')
  })
  it('a profilesFile key that is not an object stops with the path and the file stays the same', () => {
    const { ctl, profilesFile } = controllerHome()
    for (const value of [[], 'text', null]) {
      write(profilesFile, { version: 1, profiles: value })
      const text = readFileSync(profilesFile, 'utf8')
      expect(() => ctl.saveProfile(profile({ id: 'second' }), { replace: true })).toThrow(profilesFile)
      expect(readFileSync(profilesFile, 'utf8')).toBe(text)
    }
  })
})

describe('explainProfile', { timeout: 30000 }, () => {
  it('reads only: the simulated change, the files, the seals of what it enables', () => {
    const { h, ctl } = controllerHome()
    ctl.store(['claude:skill:godot-tools', 'claude:skill:sql-helper'], { ai: 'claude' })
    const before = snapshot(h.root)
    const x = ctl.explainProfile(profile({ id: 'games', include: ['godot-tools', 'sql-helper'] }), 'claude')
    expect(snapshot(h.root)).toEqual(before)
    expect(x.change.simulated).toBe(true)
    expect(x.change.enable.map((i) => i.id).sort()).toEqual(['claude:skill:godot-tools', 'claude:skill:sql-helper'])
    expect(x.security).toEqual({ counts: { ok: 0, warning: 0, risk: 1, none: 1 }, flagged: [{ id: 'claude:skill:godot-tools', name: 'godot-tools', seal: 'risk' }] })
    expect(x.catalogLoaded).toBe(true)
    expect(x.files[x.files.length - 1]).toBe(join(h.home, '.specialist-agent', 'library'))
    expect(x.files).toContain(join(h.home, '.claude', 'skills', 'godot-tools'))
    expect(x.files).toContain(join(h.home, '.claude', 'skills', 'remotion-video'))
    expect(new Set(x.files).size).toBe(x.files.length)
  })
  it('by name, and without a catalog everything is none', () => {
    const { ctl } = controllerHome(false)
    ctl.store(['claude:skill:godot-tools'], { ai: 'claude' })
    const x = ctl.explainProfile('games', 'claude')
    expect(x.profile.id).toBe('games')
    expect(x.catalogLoaded).toBe(false)
    expect(x.security.counts.none).toBe(x.change.enable.length)
    expect(x.security.flagged).toEqual([])
    expect(() => ctl.explainProfile('nope', 'claude')).toThrow('Unknown profile')
  })
})
