// A stored server's configuration only the person can read (mode 600, and on Windows an access list with only their
// account), and Claude Code's own lock on ~/.claude.json held around the last check and the rename. Every folder is a
// temporary one, removed at the end.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createController } from '../../src/core/node/controller/controller.ts'
import { FileBusyError, restrictToOwner, withOwnerLock, writeText } from '../../src/core/node/controller/files.ts'
import { remove } from '../../src/core/node/controller/remove.ts'
import type { Ai } from '../../src/core/controller/types.ts'
import { makeHome, snapshot } from './fake-home.ts'

const roots: string[] = []
afterAll(() => {
  for (const r of roots) remove(r)
})
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sa-safety-'))
  roots.push(d)
  return d
}
function controllerHome() {
  const h = makeHome()
  roots.push(h.root)
  const ctl = createController({ home: h.home, project: h.project, env: {}, os: 'linux', catalog: null, now: () => new Date('2026-12-05T12:00:00Z') })
  const item = (id: string) => ctl.items(id.split(':')[0] as Ai).find((i) => i.id === id)!
  return { h, ctl, item }
}

/** The access entries `icacls` lists for a path (lines with `name:(...)`). */
const accessEntries = (p: string) =>
  spawnSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe'), [p], { encoding: 'utf8', windowsHide: true })
    .stdout.split(/\r?\n/)
    .filter((l) => /:\(/.test(l))

/** The file can be read only by its owner: mode 600, or on Windows a single access entry, the person's. */
function expectOwnerOnly(file: string): void {
  if (process.platform !== 'win32') {
    expect(statSync(file).mode & 0o777).toBe(0o600)
    return
  }
  const entries = accessEntries(file)
  const seen = `${entries.join('\n')}\nfolder:\n${accessEntries(dirname(file)).join('\n')}`
  expect(entries, seen).toHaveLength(1)
  expect(entries[0]!.toLowerCase(), seen).toContain((process.env.USERNAME || '').toLowerCase())
}

describe('owner-only files', { timeout: 30000 }, () => {
  it('writeText with ownerOnly: only the account that runs it can read the file', () => {
    const dir = tmp()
    const file = join(dir, 'server.json')
    if (process.platform === 'win32') {
      // Entries written on the folder and on the file themselves (not inherited), as a runner's temporary folder has.
      const icacls = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe')
      spawnSync(icacls, [dir, '/inheritance:d'], { windowsHide: true })
      writeText(join(dir, 'plain.txt'), 'x')
      spawnSync(icacls, [join(dir, 'plain.txt'), '/inheritance:d'], { windowsHide: true })
      expect(accessEntries(join(dir, 'plain.txt')).length).toBeGreaterThan(1)
      expect(restrictToOwner(join(dir, 'plain.txt'))).toBe(true)
      expectOwnerOnly(join(dir, 'plain.txt'))
    }
    writeText(file, '{"env":{"TOKEN":"x"}}', { ownerOnly: true })
    expect(readFileSync(file, 'utf8')).toBe('{"env":{"TOKEN":"x"}}')
    expectOwnerOnly(file)
    // The folder itself keeps only the person's entry, even with the entries written on it before.
    if (process.platform === 'win32') expect(accessEntries(dir), accessEntries(dir).join('\n')).toHaveLength(1)
  })
  it("a stored server's copy and the copy of a removed one are owner-only", () => {
    const { h, ctl, item } = controllerHome()
    ctl.library.store(item('claude:mcp:playwright'))
    expectOwnerOnly(join(h.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json'))
    const { backup } = ctl.removeConnector('claude', 'postgres')
    expectOwnerOnly(backup)
  })
})

describe("Claude Code's lock on .claude.json", { timeout: 30000 }, () => {
  it('a fresh lock is waited for, then the change stops without writing anything', () => {
    const { h, ctl, item } = controllerHome()
    const lock = join(h.home, '.claude.json.lock')
    mkdirSync(lock)
    const config = readFileSync(join(h.home, '.claude.json'), 'utf8')
    const started = Date.now()
    expect(() => ctl.library.store(item('claude:mcp:playwright'))).toThrow(FileBusyError)
    expect(Date.now() - started).toBeGreaterThanOrEqual(1500)
    expect(readFileSync(join(h.home, '.claude.json'), 'utf8')).toBe(config)
    expect(existsSync(join(h.home, '.claude.json.sa-bak'))).toBe(false)
    expect(ctl.library.read().stored).toEqual([])
    expect(existsSync(join(h.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json'))).toBe(false)
    // The lock is Claude Code's: it stays.
    expect(existsSync(lock)).toBe(true)
  })
  it('a lock older than 10 seconds belongs to a dead process: it is taken over and released after the write', () => {
    const { h, ctl, item } = controllerHome()
    const lock = join(h.home, '.claude.json.lock')
    mkdirSync(lock)
    const old = new Date(Date.now() - 60_000)
    utimesSync(lock, old, old)
    ctl.library.store(item('claude:mcp:playwright'))
    expect(JSON.parse(readFileSync(join(h.home, '.claude.json'), 'utf8')).mcpServers).not.toHaveProperty('playwright')
    expect(existsSync(lock)).toBe(false)
  })
  it('a normal write leaves no lock behind, and other files take no lock', () => {
    const { h, ctl } = controllerHome()
    const done = ctl.store(['claude:mcp:playwright'])
    expect(done.flatMap((r) => r.errors)).toEqual([])
    expect(existsSync(join(h.home, '.claude.json.lock'))).toBe(false)
    const dir = tmp()
    mkdirSync(join(dir, 'settings.json.lock'))
    expect(withOwnerLock(join(dir, 'settings.json'), () => 'ran', { wait: 0 })).toBe('ran')
    expect(withOwnerLock(join(dir, 'missing', '.claude.json'), () => 'ran', { wait: 0 })).toBe('ran')
  })
  it('the store result names the busy file and the home stays the same', () => {
    const { h, ctl } = controllerHome()
    mkdirSync(join(h.home, '.claude.json.lock'))
    const before = snapshot(h.root, (rel) => rel.startsWith('home/.specialist-agent'))
    const done = ctl.store(['claude:mcp:playwright'])
    expect(done.flatMap((r) => r.errors.map((e) => e.error)).join(' ')).toContain('.claude.json')
    expect(snapshot(h.root, (rel) => rel.startsWith('home/.specialist-agent'))).toEqual(before)
  })
})
