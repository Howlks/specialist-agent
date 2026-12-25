// Export and import of the library and the profiles (the manager's backup): what goes, with portable paths; an
// unreadable manifest is never taken as an empty library; a received backup is checked item by item and never writes
// outside the AI's own places. Every home is a temporary folder, removed at the end.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LibraryExport } from '../../src/core/node/controller/backup.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { copyTree } from '../../src/core/node/controller/copy.ts'
import { remove } from '../../src/core/node/controller/remove.ts'
import { makeHome, skill, snapshot, write } from './fake-home.ts'

// The real node:fs, with a spy on lstatSync: a test makes one path fail with an error other than "not there".
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, lstatSync: vi.fn(real.lstatSync) }
})
const fsReal = await vi.importActual<typeof import('node:fs')>('node:fs')
afterEach(() => void vi.mocked(lstatSync).mockImplementation(fsReal.lstatSync))

/** lstat of `path` fails with `code` (as a folder above it without permission does); every other path is real. */
function lstatFails(path: string, code = 'EACCES') {
  const fake = (p: unknown, o?: unknown) => {
    if (p === path) throw Object.assign(new Error(`${code}: permission denied, lstat '${path}'`), { code })
    return fsReal.lstatSync(p as string, o as undefined)
  }
  vi.mocked(lstatSync).mockImplementation(fake as unknown as typeof lstatSync)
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
  const sa = join(h.home, '.specialist-agent')
  return { h, ctl, profiles: join(sa, 'profiles.json'), manifest: join(sa, 'library', 'manifest.json'), library: join(sa, 'library') }
}

/** A home with a skill and a server stored (and a Codex server turned off in place), and its export. */
function exported() {
  const a = controllerHome()
  const done = a.ctl.store(['claude:skill:remotion-video', 'claude:mcp:playwright', 'codex:mcp:blender'])
  expect(done.flatMap((r) => r.errors)).toEqual([])
  write(a.profiles, { version: 1, pinned: ['caveman'], profiles: { mine: { name: 'Mine' } } })
  return { a, out: a.ctl.exportLibrary() }
}

/** The backup folder as the manager writes it: each item's copy under library/<storedPath>. */
function backupFolder(a: ReturnType<typeof controllerHome>, out: LibraryExport): string {
  const folder = join(a.h.root, 'backup', 'library')
  for (const item of out.items) copyTree(item.source, join(folder, ...item.path.split('/')))
  return folder
}

/** Another computer without the exported items. */
function otherComputer() {
  const b = controllerHome()
  remove(join(b.h.home, '.claude', 'skills', 'remotion-video'))
  write(join(b.h.home, '.claude.json'), { numStartups: 1, mcpServers: { postgres: { type: 'stdio', command: 'npx', args: ['-y', 'postgres-mcp'] } } })
  return b
}

const entries = (out: LibraryExport) => out.manifest.stored as Record<string, unknown>[]

describe('exportLibrary: what a backup sends', { timeout: 30000 }, () => {
  it('only file and json items, with portable paths, the key order and profiles.json as it is', () => {
    const { a, out } = exported()
    expect(out.leftOut).toEqual([{ id: 'codex:mcp:blender', ai: 'codex', reason: 'inPlace' }])
    expect(out.items.map((i) => [i.id, i.path])).toEqual([
      ['claude:mcp:playwright', 'claude/mcp/playwright.json'],
      ['claude:skill:remotion-video', 'claude/skill/remotion-video'],
    ])
    const skillItem = out.items.find((i) => i.kind === 'skill')!
    expect(skillItem.files.map((f) => f.path)).toEqual(['claude/skill/remotion-video/SKILL.md', 'claude/skill/remotion-video/rules/timing.md'])
    expect(skillItem.files.every((f) => f.size > 0 && !f.link)).toBe(true)
    expect(skillItem.source).toBe(join(a.library, 'claude', 'skill', 'remotion-video'))
    expect(entries(out).find((g) => g.id === 'claude:skill:remotion-video')).toMatchObject({
      ai: 'claude',
      kind: 'skill',
      lever: { mode: 'file', path: '~/.claude/skills/remotion-video' },
      storedPath: 'claude/skill/remotion-video',
      instructionsFile: '~/.specialist-agent/library/claude/skill/remotion-video/SKILL.md',
    })
    expect(entries(out).find((g) => g.id === 'claude:mcp:playwright')).toMatchObject({ lever: { mode: 'json', file: '~/.claude.json', key: ['mcpServers', 'playwright'] }, storedPath: 'claude/mcp/playwright.json' })
    expect(out.manifest.version).toBe(1)
    expect(Object.keys(out.manifest.keyOrders as object)).toEqual(['~/.claude.json#mcpServers'])
    expect(out.manifest).not.toHaveProperty('created')
    expect(out.manifest).not.toHaveProperty('profiles')
    // No path of this computer goes in the record.
    expect(JSON.stringify(out.manifest)).not.toContain('sa-controller-')
    expect(out.profiles).toBe(readFileSync(a.profiles, 'utf8'))
  })
  it('leaves out an item whose copy is gone, skips .git and node_modules, and reads only', () => {
    const a = controllerHome()
    write(join(a.h.home, '.claude', 'skills', 'sql-helper', '.git', 'HEAD'), 'ref: x')
    write(join(a.h.home, '.claude', 'skills', 'sql-helper', 'node_modules', 'x', 'index.js'), 'x')
    a.ctl.store(['claude:skill:sql-helper', 'claude:skill:frontend-ui'])
    remove(join(a.library, 'claude', 'skill', 'frontend-ui'))
    const before = snapshot(a.h.root)
    const out = a.ctl.exportLibrary()
    expect(snapshot(a.h.root)).toEqual(before)
    expect(out.leftOut).toEqual([{ id: 'claude:skill:frontend-ui', ai: 'claude', reason: 'missing' }])
    expect(out.items[0]!.files.map((f) => f.path)).toEqual(['claude/skill/sql-helper/SKILL.md'])
    expect(out.profiles).toBeNull()
  })
  it('an unreadable manifest, or one of another version, stops with its path: it is not an empty library', () => {
    const { ctl, manifest } = controllerHome()
    expect(ctl.library.inspect().state).toBe('missing')
    expect(ctl.exportLibrary().items).toEqual([])
    mkdirSync(dirname(manifest), { recursive: true })
    writeFileSync(manifest, '{ broken')
    expect(ctl.library.inspect()).toMatchObject({ state: 'unreadable', manifest: null })
    expect(() => ctl.exportLibrary()).toThrow(manifest)
    writeFileSync(manifest, JSON.stringify({ version: 2, stored: [] }))
    expect(ctl.library.inspect()).toMatchObject({ state: 'otherVersion', manifest: null })
    expect(() => ctl.exportLibrary()).toThrow(manifest)
    writeFileSync(manifest, JSON.stringify({ version: 1, stored: [], created: [], profiles: {} }))
    expect(ctl.library.inspect().state).toBe('ok')
  })
  it('a manifest or a copy that lstat cannot reach (not ENOENT) is unreadable, never missing', () => {
    const { a } = exported()
    const manifest = a.ctl.library.file
    lstatFails(manifest)
    expect(a.ctl.library.inspect()).toMatchObject({ state: 'unreadable', manifest: null })
    expect((a.ctl.library.inspect() as { error: string }).error).toContain(manifest)
    expect(() => a.ctl.exportLibrary()).toThrow(manifest)
    expect(() => a.ctl.library.check()).toThrow(manifest)
    lstatFails(manifest, 'ENOTDIR')
    expect(a.ctl.library.inspect().state).toBe('missing')
    // A library copy that cannot be read stops the export: left out, the backup would lose it.
    const copy = join(a.library, 'claude', 'skill', 'remotion-video')
    lstatFails(copy, 'EPERM')
    expect(() => a.ctl.exportLibrary()).toThrow(copy)
  })
})

describe('importLibrary: receiving a backup on another computer', { timeout: 30000 }, () => {
  it('a simulation changes nothing; the real one records, copies, creates the router and writes profiles.json where there is none', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    const input = { manifest: JSON.parse(JSON.stringify(out.manifest)), folder, profiles: out.profiles }
    const before = snapshot(b.h.root)
    const plan = b.ctl.importLibrary(input, { simulate: true })
    expect(plan.items.map((i) => [i.id, i.status])).toEqual([
      ['claude:mcp:playwright', 'imported'],
      ['claude:skill:remotion-video', 'imported'],
    ])
    expect(plan).toMatchObject({ profiles: 'written', router: [], simulated: true })
    expect(snapshot(b.h.root)).toEqual(before)

    const done = b.ctl.importLibrary(input)
    expect(done.items.map((i) => [i.id, i.status])).toEqual([
      ['claude:mcp:playwright', 'imported'],
      ['claude:skill:remotion-video', 'imported'],
    ])
    expect(done.profiles).toBe('written')
    expect(readFileSync(b.profiles, 'utf8')).toBe(out.profiles)
    expect(done.router.length).toBeGreaterThan(0)
    const stored = b.ctl.library.read().stored
    const skillRecord = stored.find((g) => g.id === 'claude:skill:remotion-video')!
    expect(skillRecord.lever).toEqual({ mode: 'file', path: join(b.h.home, '.claude', 'skills', 'remotion-video') })
    expect(skillRecord.storedPath).toBe(join(b.library, 'claude', 'skill', 'remotion-video'))
    expect(skillRecord.instructionsFile).toBe(join(b.library, 'claude', 'skill', 'remotion-video', 'SKILL.md'))
    expect(stored.find((g) => g.id === 'claude:mcp:playwright')!.lever).toEqual({ mode: 'json', file: join(b.h.home, '.claude.json'), key: ['mcpServers', 'playwright'] })
    // The item is in the library, not in the context.
    expect(b.ctl.items('claude').find((i) => i.id === 'claude:skill:remotion-video')).toMatchObject({ inLibrary: true, enabled: false })

    // library return puts each one back, with the key order of the computer that stored it.
    const back = b.ctl.unstore(['claude:skill:remotion-video', 'claude:mcp:playwright'])
    expect(back.flatMap((r) => r.errors)).toEqual([])
    expect(readFileSync(join(b.h.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'), 'utf8')).toBe(readFileSync(join(a.library, 'claude', 'skill', 'remotion-video', 'SKILL.md'), 'utf8'))
    const servers = JSON.parse(readFileSync(join(b.h.home, '.claude.json'), 'utf8')).mcpServers
    expect(Object.keys(servers)).toEqual(['playwright', 'postgres', 'specialist-context'])
    expect(servers.playwright).toEqual({ type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] })

    // Again: everything is already here, and the local profiles.json stays.
    const again = b.ctl.importLibrary(input)
    expect(again.items.map((i) => i.status)).toEqual(['exists', 'exists'])
    expect(again.profiles).toBe('kept')
  })

  it('a backup with the router turned off creates none', () => {
    const { a, out } = exported()
    const b = otherComputer()
    const done = b.ctl.importLibrary({ manifest: out.manifest, folder: backupFolder(a, out), profiles: '{ "version": 1, "router": false }' })
    expect(done).toMatchObject({ profiles: 'written', router: [] })
    expect(done.items.some((i) => i.status === 'imported')).toBe(true)
    expect(b.ctl.library.read().created).toEqual([])
  })

  it('refuses unsafe paths, places outside the AI, links, unknown entries and non-JSON copies, and writes nothing for them', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    remove(join(b.h.home, '.cursor'))
    // The same configuration as the backup's copy, in use: already here.
    write(join(b.h.home, '.claude.json'), { mcpServers: { postgres: { type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] } } })
    const skillEntry = entries(out).find((g) => g.kind === 'skill')!
    const mcpEntry = entries(out).find((g) => g.kind === 'mcp')!
    const noInstructions = { ...skillEntry, instructionsFile: undefined }
    // A folder with a link inside, and a server copy that is not a JSON object.
    const target = join(a.h.root, 'elsewhere')
    mkdirSync(target, { recursive: true })
    write(join(folder, 'claude', 'skill', 'linked', 'SKILL.md'), skill('linked', 'Linked.'))
    symlinkSync(target, join(folder, 'claude', 'skill', 'linked', 'out'), 'junction')
    write(join(folder, 'claude', 'mcp', 'bad.json'), '[1]')
    // A folder above the copy that is a link to somewhere else on the computer.
    const outside = join(a.h.root, 'outside')
    write(join(outside, 'evil', 'SKILL.md'), skill('evil', 'Evil.'))
    symlinkSync(outside, join(folder, 'claude', 'outside'), 'junction')
    const manifest = {
      version: 1,
      stored: [
        { ...skillEntry, id: 'claude:skill:a', storedPath: '../x' },
        { ...skillEntry, id: 'claude:skill:b', storedPath: '/etc/x' },
        { ...skillEntry, id: 'claude:skill:c', storedPath: 'C:/x' },
        { ...skillEntry, id: 'claude:skill:d', lever: { mode: 'file', path: '~/../x' } },
        { ...skillEntry, id: 'claude:skill:e', lever: { mode: 'file', path: '/tmp/x' } },
        { ...skillEntry, id: 'claude:skill:f', lever: { mode: 'file', path: '~/.bashrc' } },
        { ...skillEntry, id: 'claude:skill:g', instructionsFile: '~/elsewhere/SKILL.md' },
        { ...mcpEntry, id: 'claude:mcp:h', lever: { mode: 'json', file: '~/.claude/settings.json', key: ['hooks', 'x'] } },
        { ...skillEntry, id: 'claude:skill:i', lever: { mode: 'toml', file: '~/.codex/config.toml', table: ['mcp_servers', 'x'] } },
        { ...noInstructions, id: 'claude:skill:j', storedPath: 'claude/skill/not-there' },
        { ...skillEntry, id: 'gemini:skill:k', ai: 'gemini' },
        { ...skillEntry, id: 'claude:x:l', kind: 'weird' },
        { id: 'claude:skill:m', ai: 'claude', lever: { mode: 'future' } },
        { ...noInstructions, id: 'claude:skill:linked', storedPath: 'claude/skill/linked', lever: { mode: 'file', path: '~/.claude/skills/linked' } },
        { ...mcpEntry, id: 'claude:mcp:bad', name: 'bad', storedPath: 'claude/mcp/bad.json', lever: { mode: 'json', file: '~/.claude.json', key: ['mcpServers', 'bad'] } },
        { ...noInstructions, id: 'cursor:skill:x', ai: 'cursor', storedPath: 'claude/skill/remotion-video', lever: { mode: 'file', path: '~/.cursor/skills/x' } },
        { ...mcpEntry, id: 'claude:mcp:postgres', name: 'postgres', lever: { mode: 'json', file: '~/.claude.json', key: ['mcpServers', 'postgres'] } },
        { ...noInstructions, id: 'claude:skill:evil', storedPath: 'claude/outside/evil', lever: { mode: 'file', path: '~/.claude/skills/evil' } },
        { ...mcpEntry, id: 'claude:mcp:proto', name: 'proto', lever: { mode: 'json', file: '~/.claude.json', key: ['mcpServers', '__proto__'] } },
        { ...mcpEntry, id: 'claude:mcp:ctor', name: 'ctor', lever: { mode: 'json', file: '~/.claude.json', key: ['mcpServers', 'constructor'] } },
      ],
    }
    const before = snapshot(b.h.root)
    const done = b.ctl.importLibrary({ manifest, folder })
    const status = Object.fromEntries(done.items.map((i) => [i.id, i.status]))
    expect(status).toEqual({
      'claude:skill:m': 'refused',
      'claude:skill:a': 'refused',
      'claude:skill:b': 'refused',
      'claude:skill:c': 'refused',
      'claude:skill:d': 'refused',
      'claude:skill:e': 'refused',
      'claude:skill:f': 'refused',
      'claude:skill:g': 'refused',
      'claude:mcp:h': 'refused',
      'claude:skill:i': 'refused',
      'claude:skill:j': 'refused',
      'gemini:skill:k': 'refused',
      'claude:x:l': 'refused',
      'claude:skill:linked': 'refused',
      'claude:mcp:bad': 'refused',
      'cursor:skill:x': 'aiMissing',
      'claude:mcp:postgres': 'exists',
      'claude:skill:evil': 'refused',
      'claude:mcp:proto': 'refused',
      'claude:mcp:ctor': 'refused',
    })
    const error = (id: string) => done.items.find((i) => i.id === id)!.error
    expect(error('claude:skill:evil')).toContain('link')
    expect(error('claude:skill:evil')).toContain('claude/outside')
    expect(error('claude:mcp:proto')).toContain('key')
    expect(error('claude:mcp:ctor')).toContain('constructor')
    expect(error('claude:skill:a')).toContain('storedPath')
    expect(error('claude:skill:d')).toContain('lever')
    expect(error('claude:skill:f')).toContain('.bashrc')
    expect(error('claude:skill:g')).toContain('instructionsFile')
    expect(error('claude:skill:linked')).toContain('link')
    expect(error('claude:mcp:bad')).toContain('JSON')
    expect(done.profiles).toBe('none')
    expect(done.router).toEqual([])
    expect(snapshot(b.h.root)).toEqual(before)
  })

  it('a backup manifest that is not version 1 is refused and nothing changes; profiles that are not an object are not written', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    const before = snapshot(b.h.root)
    expect(() => b.ctl.importLibrary({ manifest: { ...out.manifest, version: 2 }, folder })).toThrow('version 1')
    expect(() => b.ctl.importLibrary({ manifest: 'text', folder })).toThrow('version 1')
    expect(b.ctl.importLibrary({ manifest: { version: 1, stored: [] }, folder, profiles: '[1]' }).profiles).toBe('invalid')
    expect(snapshot(b.h.root)).toEqual(before)
  })

  it('a simulation over an unreadable local manifest stops as the real run does, and changes nothing', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    write(b.manifest, '{ broken')
    const before = snapshot(b.h.root)
    expect(() => b.ctl.importLibrary({ manifest: out.manifest, folder }, { simulate: true })).toThrow(b.manifest)
    expect(() => b.ctl.importLibrary({ manifest: out.manifest, folder })).toThrow(b.manifest)
    expect(snapshot(b.h.root)).toEqual(before)
  })

  it('a local profiles.json that cannot be read is reported in the result; the items are received anyway', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    // A folder where the file should be: reading it fails with EISDIR.
    mkdirSync(b.profiles, { recursive: true })
    const plan = b.ctl.importLibrary({ manifest: out.manifest, folder, profiles: out.profiles }, { simulate: true })
    expect(plan).toMatchObject({ profiles: 'failed', simulated: true })
    expect(plan.profilesError).toContain(b.profiles)
    const done = b.ctl.importLibrary({ manifest: out.manifest, folder, profiles: out.profiles }, { noRouter: true })
    expect(done.items.map((i) => i.status)).toEqual(['imported', 'imported'])
    expect(done.profiles).toBe('failed')
    expect(done.profilesError).toContain(b.profiles)
  })

  it('noRouter receives the items without creating the router; the server copy is owner-only', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    const done = b.ctl.importLibrary({ manifest: out.manifest, folder }, { noRouter: true })
    expect(done.items.map((i) => i.status)).toEqual(['imported', 'imported'])
    expect(done.router).toEqual([])
    expect(JSON.parse(readFileSync(join(b.h.home, '.claude.json'), 'utf8')).mcpServers).not.toHaveProperty('specialist-context')
    const copy = done.items.find((i) => i.id === 'claude:mcp:playwright')!.path!
    if (process.platform !== 'win32') expect(statSync(copy).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(copy, 'utf8'))).toEqual({ type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] })
  })
})
