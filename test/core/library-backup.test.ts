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
  return { h, ctl, perfis: join(sa, 'perfis.json'), manifest: join(sa, 'biblioteca', 'manifesto.json'), library: join(sa, 'biblioteca') }
}

/** A home with a skill and a server stored (and a Codex server turned off in place), and its export. */
function exported() {
  const a = controllerHome()
  const done = a.ctl.store(['claude:skill:remotion-video', 'claude:mcp:playwright', 'codex:mcp:blender'])
  expect(done.flatMap((r) => r.errors)).toEqual([])
  write(a.perfis, { versao: 1, fixos: ['caveman'], perfis: { mine: { nome: 'Mine' } } })
  return { a, out: a.ctl.exportLibrary() }
}

/** The backup folder as the manager writes it: each item's copy under biblioteca/<para>. */
function backupFolder(a: ReturnType<typeof controllerHome>, out: LibraryExport): string {
  const folder = join(a.h.root, 'backup', 'biblioteca')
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

const entries = (out: LibraryExport) => out.manifest.guardados as Record<string, unknown>[]

describe('exportLibrary: what a backup sends', { timeout: 30000 }, () => {
  it('only arquivo and json items, with portable paths, the key order and perfis.json as it is', () => {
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
      ia: 'claude',
      tipo: 'skill',
      alavanca: { modo: 'arquivo', caminho: '~/.claude/skills/remotion-video' },
      para: 'claude/skill/remotion-video',
      instrucoes: '~/.specialist-agent/biblioteca/claude/skill/remotion-video/SKILL.md',
    })
    expect(entries(out).find((g) => g.id === 'claude:mcp:playwright')).toMatchObject({ alavanca: { modo: 'json', arquivo: '~/.claude.json', chave: ['mcpServers', 'playwright'] }, para: 'claude/mcp/playwright.json' })
    expect(out.manifest.versao).toBe(1)
    expect(Object.keys(out.manifest.ordens as object)).toEqual(['~/.claude.json#mcpServers'])
    expect(out.manifest).not.toHaveProperty('criados')
    expect(out.manifest).not.toHaveProperty('perfis')
    // No path of this computer goes in the record.
    expect(JSON.stringify(out.manifest)).not.toContain('sa-controller-')
    expect(out.profiles).toBe(readFileSync(a.perfis, 'utf8'))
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
    writeFileSync(manifest, JSON.stringify({ versao: 2, guardados: [] }))
    expect(ctl.library.inspect()).toMatchObject({ state: 'otherVersion', manifest: null })
    expect(() => ctl.exportLibrary()).toThrow(manifest)
    writeFileSync(manifest, JSON.stringify({ versao: 1, guardados: [], criados: [], perfis: {} }))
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
  it('a simulation changes nothing; the real one records, copies, creates the router and writes perfis.json where there is none', () => {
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
    expect(readFileSync(b.perfis, 'utf8')).toBe(out.profiles)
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
    expect(Object.keys(servers)).toEqual(['playwright', 'postgres'])
    expect(servers.playwright).toEqual({ type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] })

    // Again: everything is already here, and the local perfis.json stays.
    const again = b.ctl.importLibrary(input)
    expect(again.items.map((i) => i.status)).toEqual(['exists', 'exists'])
    expect(again.profiles).toBe('kept')
  })

  it('refuses unsafe paths, places outside the AI, links, unknown entries and non-JSON copies, and writes nothing for them', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    remove(join(b.h.home, '.cursor'))
    const skillEntry = entries(out).find((g) => g.tipo === 'skill')!
    const mcpEntry = entries(out).find((g) => g.tipo === 'mcp')!
    const noInstructions = { ...skillEntry, instrucoes: undefined }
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
      versao: 1,
      guardados: [
        { ...skillEntry, id: 'claude:skill:a', para: '../x' },
        { ...skillEntry, id: 'claude:skill:b', para: '/etc/x' },
        { ...skillEntry, id: 'claude:skill:c', para: 'C:/x' },
        { ...skillEntry, id: 'claude:skill:d', alavanca: { modo: 'arquivo', caminho: '~/../x' } },
        { ...skillEntry, id: 'claude:skill:e', alavanca: { modo: 'arquivo', caminho: '/tmp/x' } },
        { ...skillEntry, id: 'claude:skill:f', alavanca: { modo: 'arquivo', caminho: '~/.bashrc' } },
        { ...skillEntry, id: 'claude:skill:g', instrucoes: '~/elsewhere/SKILL.md' },
        { ...mcpEntry, id: 'claude:mcp:h', alavanca: { modo: 'json', arquivo: '~/.claude/settings.json', chave: ['hooks', 'x'] } },
        { ...skillEntry, id: 'claude:skill:i', alavanca: { modo: 'toml', arquivo: '~/.codex/config.toml', tabela: ['mcp_servers', 'x'] } },
        { ...noInstructions, id: 'claude:skill:j', para: 'claude/skill/not-there' },
        { ...skillEntry, id: 'gemini:skill:k', ia: 'gemini' },
        { ...skillEntry, id: 'claude:x:l', tipo: 'weird' },
        { id: 'claude:skill:m', ia: 'claude', alavanca: { modo: 'future' } },
        { ...noInstructions, id: 'claude:skill:linked', para: 'claude/skill/linked', alavanca: { modo: 'arquivo', caminho: '~/.claude/skills/linked' } },
        { ...mcpEntry, id: 'claude:mcp:bad', nome: 'bad', para: 'claude/mcp/bad.json', alavanca: { modo: 'json', arquivo: '~/.claude.json', chave: ['mcpServers', 'bad'] } },
        { ...noInstructions, id: 'cursor:skill:x', ia: 'cursor', para: 'claude/skill/remotion-video', alavanca: { modo: 'arquivo', caminho: '~/.cursor/skills/x' } },
        { ...mcpEntry, id: 'claude:mcp:postgres', nome: 'postgres', alavanca: { modo: 'json', arquivo: '~/.claude.json', chave: ['mcpServers', 'postgres'] } },
        { ...noInstructions, id: 'claude:skill:evil', para: 'claude/outside/evil', alavanca: { modo: 'arquivo', caminho: '~/.claude/skills/evil' } },
        { ...mcpEntry, id: 'claude:mcp:proto', nome: 'proto', alavanca: { modo: 'json', arquivo: '~/.claude.json', chave: ['mcpServers', '__proto__'] } },
        { ...mcpEntry, id: 'claude:mcp:ctor', nome: 'ctor', alavanca: { modo: 'json', arquivo: '~/.claude.json', chave: ['mcpServers', 'constructor'] } },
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
    expect(error('claude:mcp:proto')).toContain('chave')
    expect(error('claude:mcp:ctor')).toContain('constructor')
    expect(error('claude:skill:a')).toContain('para')
    expect(error('claude:skill:d')).toContain('alavanca')
    expect(error('claude:skill:f')).toContain('.bashrc')
    expect(error('claude:skill:g')).toContain('instrucoes')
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
    expect(() => b.ctl.importLibrary({ manifest: { ...out.manifest, versao: 2 }, folder })).toThrow('version 1')
    expect(() => b.ctl.importLibrary({ manifest: 'text', folder })).toThrow('version 1')
    expect(b.ctl.importLibrary({ manifest: { versao: 1, guardados: [] }, folder, profiles: '[1]' }).profiles).toBe('invalid')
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

  it('a local perfis.json that cannot be read is reported in the result; the items are received anyway', () => {
    const { a, out } = exported()
    const folder = backupFolder(a, out)
    const b = otherComputer()
    // A folder where the file should be: reading it fails with EISDIR.
    mkdirSync(b.perfis, { recursive: true })
    const plan = b.ctl.importLibrary({ manifest: out.manifest, folder, profiles: out.profiles }, { simulate: true })
    expect(plan).toMatchObject({ profiles: 'failed', simulated: true })
    expect(plan.profilesError).toContain(b.perfis)
    const done = b.ctl.importLibrary({ manifest: out.manifest, folder, profiles: out.profiles }, { noRouter: true })
    expect(done.items.map((i) => i.status)).toEqual(['imported', 'imported'])
    expect(done.profiles).toBe('failed')
    expect(done.profilesError).toContain(b.perfis)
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
