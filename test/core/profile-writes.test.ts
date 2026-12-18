// Writes of profiles.json: the limit per AI and the tools per connector are read and kept, a profile is deleted or goes
// back to the default, a default saved over keeps only what differs, and an unreadable file is never rewritten.
// Every home is a temporary folder, removed at the end.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanTools, defaultProfiles, mergeProfiles } from '../../src/core/controller/profiles.ts'
import type { Profile } from '../../src/core/controller/types.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { ChangedMeanwhileError } from '../../src/core/node/controller/files.ts'
import { remove } from '../../src/core/node/controller/remove.ts'
import { makeHome, snapshot, write } from './fake-home.ts'

// The real node:fs, with a spy on readFileSync: a test lets "another program" write profiles.json right after the
// controller reads it.
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, readFileSync: vi.fn(real.readFileSync) }
})
const fsReal = await vi.importActual<typeof import('node:fs')>('node:fs')
afterEach(() => void vi.mocked(readFileSync).mockImplementation(fsReal.readFileSync))

/** Right after the next read of `file`, another program writes `other` to it (once). */
function writtenInBetween(file: string, other: string) {
  const fake = (p: unknown, o?: unknown) => {
    const text = fsReal.readFileSync(p as string, o as undefined)
    if (p === file) {
      vi.mocked(readFileSync).mockImplementation(fsReal.readFileSync)
      fsReal.writeFileSync(file, other)
    }
    return text
  }
  vi.mocked(readFileSync).mockImplementation(fake as unknown as typeof readFileSync)
}

const NOW = () => new Date('2026-12-05T12:00:00Z')
const roots: string[] = []
afterAll(() => {
  for (const r of roots) remove(r)
})

function controllerHome() {
  const h = makeHome()
  roots.push(h.root)
  const ctl = createController({ home: h.home, project: h.project, env: {}, os: 'linux', catalog: null, now: NOW })
  const profilesFile = join(h.home, '.specialist-agent', 'profiles.json')
  return { h, ctl, profilesFile }
}

const profile = (over: Partial<Profile>): Profile => ({ id: 'mine', name: 'Mine', description: 'For my videos', keywords: [], categories: [], catalogItems: [], include: [], exclude: [], ...over })
const disk = (file: string) => JSON.parse(readFileSync(file, 'utf8'))

describe('profilesConfig: the limit per AI and the tools per connector', { timeout: 30000 }, () => {
  it('reads budget and tools, leaving out what is outside the format', () => {
    const { ctl, profilesFile } = controllerHome()
    write(profilesFile, {
      version: 1,
      budget: { claude: 12000, cursor: 0, codex: 1.5, other: 10, __proto__x: 3 },
      profiles: { mine: { name: 'Mine', tools: { github: ['create_issue', 'list_prs'], empty: [], mixed: ['a', 1], bad: 'x' } } },
    })
    const config = ctl.profilesConfig()
    expect(config.budget).toEqual({ claude: 12000 })
    expect(config.profiles.mine?.tools).toEqual({ github: ['create_issue', 'list_prs'] })
    expect(ctl.profiles().find((p) => p.id === 'mine')?.tools).toEqual({ github: ['create_issue', 'list_prs'] })
    // A default profile has no tools.
    expect(ctl.profiles().find((p) => p.id === 'web')?.tools).toBeUndefined()
  })
  it('cleanTools and mergeProfiles keep only usable entries', () => {
    expect(cleanTools({ a: ['x'], b: [], c: [1], d: 'x' })).toEqual({ a: ['x'] })
    expect(cleanTools([])).toBeUndefined()
    expect(cleanTools(JSON.parse('{"__proto__": ["x"]}'))).toEqual(JSON.parse('{"__proto__": ["x"]}'))
    const merged = mergeProfiles(defaultProfiles(null), { profiles: { web: { tools: { figma: ['get_file'] } } } })
    expect(merged.find((p) => p.id === 'web')?.tools).toEqual({ figma: ['get_file'] })
  })
})

describe('every write keeps the keys it does not change', { timeout: 30000 }, () => {
  it('pin, unpin and saveProfile keep budget, tools and unknown keys', () => {
    const { ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, budget: { claude: 9000 }, router: false, profiles: { mine: { name: 'Mine', tools: { github: ['list_prs'] }, extra: 1 } } })
    ctl.pin(['caveman'])
    ctl.unpin(['caveman'])
    ctl.saveProfile(profile({ id: 'mine', name: 'Mine 2' }), { replace: true })
    expect(disk(profilesFile)).toEqual({
      version: 1,
      budget: { claude: 9000 },
      router: false,
      pinned: [],
      profiles: { mine: { name: 'Mine 2', description: 'For my videos', keywords: [], categories: [], catalogItems: [], include: [], exclude: [], tools: { github: ['list_prs'] }, extra: 1 } },
    })
  })
  it('saveProfile writes the tools when the profile has them and removes them with an empty object', () => {
    const { ctl, profilesFile } = controllerHome()
    ctl.saveProfile(profile({ id: 'mine', tools: { github: ['list_prs'], bad: [] } }))
    expect(disk(profilesFile).profiles.mine.tools).toEqual({ github: ['list_prs'] })
    ctl.saveProfile(profile({ id: 'mine', tools: {} }), { replace: true })
    expect(disk(profilesFile).profiles.mine).not.toHaveProperty('tools')
  })
  it('over a default profile, only the fields that differ are written; with no difference the entry goes', () => {
    const { ctl, profilesFile } = controllerHome()
    const web = ctl.profiles().find((p) => p.id === 'web')!
    ctl.saveProfile({ ...web, exclude: [...web.exclude, 'blender'] }, { replace: true })
    expect(disk(profilesFile).profiles.web).toEqual({ exclude: [...web.exclude, 'blender'] })
    // The name and the description still follow the language.
    expect(ctl.profiles().find((p) => p.id === 'web')?.name).toBe(web.name)
    ctl.saveProfile(web, { replace: true })
    expect(disk(profilesFile).profiles).toEqual({})
  })
})

describe('deleteProfile', { timeout: 30000 }, () => {
  it('removes a profile of the person and puts a changed default back to the default', () => {
    const { ctl, profilesFile } = controllerHome()
    const web = ctl.profiles().find((p) => p.id === 'web')!
    write(profilesFile, { version: 1, pinned: ['caveman'], profiles: { mine: { name: 'Mine' }, web: { exclude: ['x'] } } })
    expect(ctl.deleteProfile('mine')).toEqual({ file: profilesFile, result: 'removed' })
    expect(ctl.profiles().some((p) => p.id === 'mine')).toBe(false)
    expect(ctl.deleteProfile('web')).toEqual({ file: profilesFile, result: 'reset' })
    expect(ctl.profiles().find((p) => p.id === 'web')).toEqual(web)
    expect(disk(profilesFile)).toEqual({ version: 1, pinned: ['caveman'], profiles: {} })
  })
  it('refuses an unchanged default, an unknown id, an invalid id and an active profile, and changes nothing', () => {
    const { h, ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, profiles: { mine: { name: 'Mine', exclude: ['sql-helper'] } } })
    ctl.applyProfile('mine', 'claude')
    const before = snapshot(h.root)
    expect(() => ctl.deleteProfile('video')).toThrow('default profile')
    expect(() => ctl.deleteProfile('nobody')).toThrow('no profile "nobody"')
    expect(() => ctl.deleteProfile('Bad Id')).toThrow('Invalid profile id')
    expect(() => ctl.deleteProfile('mine')).toThrow('active in Claude Code')
    expect(snapshot(h.root)).toEqual(before)
  })
})

describe('setBudget', { timeout: 30000 }, () => {
  it('writes and removes budget.<ai>, keeping the rest', () => {
    const { ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, pinned: ['caveman'] })
    expect(ctl.setBudget('claude', 12000).budget).toEqual({ claude: 12000 })
    expect(ctl.setBudget('codex', 8000).budget).toEqual({ claude: 12000, codex: 8000 })
    expect(ctl.profilesConfig().budget).toEqual({ claude: 12000, codex: 8000 })
    ctl.setBudget('claude', null)
    ctl.setBudget('codex', null)
    expect(disk(profilesFile)).toEqual({ version: 1, pinned: ['caveman'] })
  })
  it('refuses a value that is not a whole number greater than 0 and an unknown AI; removing what is not there writes nothing', () => {
    const { h, ctl } = controllerHome()
    const before = snapshot(h.root)
    for (const v of [0, -1, 1.5, Number.NaN, '100' as unknown as number]) expect(() => ctl.setBudget('claude', v)).toThrow('Invalid limit')
    expect(() => ctl.setBudget('gemini' as 'claude', 100)).toThrow('Unknown AI')
    ctl.setBudget('claude', null)
    expect(snapshot(h.root)).toEqual(before)
  })
})

describe('an unreadable profiles.json is never rewritten', { timeout: 30000 }, () => {
  it('pin, unpin, saveProfile, deleteProfile and setBudget stop with the path and the file stays byte for byte', () => {
    const { ctl, profilesFile } = controllerHome()
    for (const text of ['{ broken', '[1, 2]', '"text"']) {
      write(profilesFile, text)
      expect(() => ctl.pin(['caveman'])).toThrow(profilesFile)
      expect(() => ctl.unpin(['caveman'])).toThrow(profilesFile)
      expect(() => ctl.saveProfile(profile({ id: 'new-one' }))).toThrow(profilesFile)
      expect(() => ctl.deleteProfile('mine')).toThrow(profilesFile)
      expect(() => ctl.setBudget('claude', 100)).toThrow(profilesFile)
      expect(readFileSync(profilesFile, 'utf8')).toBe(text)
    }
  })
  it('a budget or profiles key that is not an object stops with the path', () => {
    const { ctl, profilesFile } = controllerHome()
    write(profilesFile, { version: 1, budget: [1], profiles: 'x' })
    const text = readFileSync(profilesFile, 'utf8')
    expect(() => ctl.setBudget('claude', 100)).toThrow(profilesFile)
    expect(() => ctl.deleteProfile('mine')).toThrow(profilesFile)
    expect(readFileSync(profilesFile, 'utf8')).toBe(text)
  })
})

describe('a profiles.json another program wrote in between is not overwritten', { timeout: 30000 }, () => {
  it('pin, saveProfile, deleteProfile and setBudget stop with ChangedMeanwhileError and keep the other program\'s bytes', () => {
    const { ctl, profilesFile } = controllerHome()
    const other = JSON.stringify({ version: 1, pinned: ['from-the-window'], profiles: { mine: { name: 'Theirs' } } })
    const writes: [string, () => unknown][] = [
      ['pin', () => ctl.pin(['caveman'])],
      ['saveProfile', () => ctl.saveProfile(profile({ id: 'new-one' }))],
      ['deleteProfile', () => ctl.deleteProfile('mine')],
      ['setBudget', () => ctl.setBudget('claude', 100)],
    ]
    for (const [name, run] of writes) {
      write(profilesFile, { version: 1, profiles: { mine: { name: 'Mine' } } })
      writtenInBetween(profilesFile, other)
      expect(run, name).toThrow(ChangedMeanwhileError)
      expect(fsReal.readFileSync(profilesFile, 'utf8'), name).toBe(other)
    }
  })
})

describe('profilePlan of a draft', { timeout: 30000 }, () => {
  it('plans a profile being edited without writing anything', () => {
    const { h, ctl } = controllerHome()
    const before = snapshot(h.root)
    const plan = ctl.profilePlan(profile({ id: 'draft', exclude: ['sql-helper'], tools: { github: ['list_prs'] } }), 'claude')
    expect(plan.profile.id).toBe('draft')
    expect(plan.store.map((i) => i.id)).toContain('claude:skill:sql-helper')
    expect(snapshot(h.root)).toEqual(before)
  })
})
