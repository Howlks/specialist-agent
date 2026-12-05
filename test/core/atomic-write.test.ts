// Writing and moving the controller's files: a temporary file and a rename, fsync, no leftovers, a move to another
// disk that never leaves half an item, and another tool's file that changed between reading and writing.
// Everything in temporary folders.
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, fsyncSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChangedMeanwhileError, SourceLeftError, listFolders, move, writeConfig, writeJson, writeText } from '../../src/core/node/controller/files.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import type { Ai } from '../../src/core/controller/types.ts'
import { makeHome } from './fake-home.ts'

// The real node:fs, with spies on some calls: the tests see their order and take one out of the way.
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, chmodSync: vi.fn(real.chmodSync), fsyncSync: vi.fn(real.fsyncSync), openSync: vi.fn(real.openSync), readFileSync: vi.fn(real.readFileSync), renameSync: vi.fn(real.renameSync), rmSync: vi.fn(real.rmSync) }
})
const fsReal = await vi.importActual<typeof import('node:fs')>('node:fs')

const tmp = () => mkdtempSync(join(tmpdir(), 'sa-write-'))
const aged = (file: string, seconds: number) => {
  const when = new Date(Date.now() - seconds * 1000)
  utimesSync(file, when, when)
}

describe('writeText: a temporary file and a rename', () => {
  it('replaces the whole file: a link to the previous file keeps the previous content', () => {
    const dir = tmp()
    const file = join(dir, 'data.json')
    writeFileSync(file, 'before')
    linkSync(file, join(dir, 'link'))
    writeText(file, 'after')
    expect(readFileSync(file, 'utf8')).toBe('after')
    expect(readFileSync(join(dir, 'link'), 'utf8')).toBe('before')
    expect(readdirSync(dir).sort()).toEqual(['data.json', 'link'])
  })

  it('if the rename fails, the temporary file goes and the error goes up', () => {
    const dir = tmp()
    // The target is a folder with content: the rename fails on any system.
    const file = join(dir, 'taken')
    mkdirSync(file)
    writeFileSync(join(file, 'inside.txt'), 'x')
    expect(() => writeText(file, 'new')).toThrow()
    expect(readdirSync(dir)).toEqual(['taken'])
    expect(readFileSync(join(file, 'inside.txt'), 'utf8')).toBe('x')
  })

  it("the next write deletes another process's orphan temporary older than 1 minute", () => {
    const dir = tmp()
    const file = join(dir, 'data.json')
    const orphans = [`${file}.999991.sa-tmp`, `${file}.999992.tmp`]
    const recent = `${file}.999993.sa-tmp`
    // Not temporaries of this file: they stay.
    const others = [join(dir, 'data.json.bak'), join(dir, 'other.json.999991.sa-tmp'), join(dir, 'data.json.abc.tmp')]
    for (const f of [...orphans, recent, ...others]) writeFileSync(f, '{"half wri')
    for (const f of [...orphans, ...others]) aged(f, 300)
    writeJson(file, { a: 1 })
    expect(readdirSync(dir).sort()).toEqual(['data.json', 'data.json.999993.sa-tmp', 'data.json.abc.tmp', 'data.json.bak', 'other.json.999991.sa-tmp'])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ a: 1 })
  })

  it.skipIf(process.platform === 'win32')('the temporary file is born with the asked mode', () => {
    const dir = tmp()
    const file = join(dir, 'secret.json')
    // Without the chmod after writing, the mode can only come from creating the temporary file.
    vi.mocked(chmodSync).mockImplementationOnce(() => undefined)
    writeJson(file, { token: 'x' }, { mode: 0o600 })
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  /** Runs fn as if on another system (fsyncFolder reads process.platform on every call). */
  const onPlatform = (platform: NodeJS.Platform, fn: () => void) => {
    const real = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    try {
      fn()
    } finally {
      Object.defineProperty(process, 'platform', real)
    }
  }

  it('the text goes to the disk (fsync) before the rename; on Windows only the file', () => {
    const dir = tmp()
    const file = join(dir, 'data.json')
    for (const spy of [openSync, fsyncSync, renameSync]) vi.mocked(spy).mockClear()
    onPlatform('win32', () => writeJson(file, { a: 1 }))
    const temporary = `${file}.${process.pid}.sa-tmp`
    expect(vi.mocked(renameSync).mock.calls).toEqual([[temporary, file]])
    // The fsync is of the temporary file (the descriptor openSync returned) and comes before the rename.
    expect(vi.mocked(openSync).mock.calls.map((c) => c[0])).toEqual([temporary])
    expect(vi.mocked(fsyncSync).mock.calls).toEqual([[vi.mocked(openSync).mock.results[0]!.value]])
    expect(vi.mocked(fsyncSync).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(renameSync).mock.invocationCallOrder[0]!)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ a: 1 })
  })

  it('on Mac and Linux the folder goes to the disk after the rename too', () => {
    const dir = tmp()
    const file = join(dir, 'data.json')
    for (const spy of [openSync, fsyncSync, renameSync]) vi.mocked(spy).mockClear()
    // Windows cannot fsync a folder: here the folder fsync is only counted.
    vi.mocked(fsyncSync).mockImplementation((fd) => (vi.mocked(openSync).mock.calls.length > 1 ? undefined : fsReal.fsyncSync(fd)))
    try {
      onPlatform('linux', () => writeJson(file, { a: 1 }))
    } finally {
      vi.mocked(fsyncSync).mockImplementation(fsReal.fsyncSync)
    }
    expect(vi.mocked(openSync).mock.calls.map((c) => c[0])).toEqual([`${file}.${process.pid}.sa-tmp`, dir])
    expect(vi.mocked(fsyncSync).mock.calls).toHaveLength(2)
    expect(vi.mocked(fsyncSync).mock.invocationCallOrder[1]!).toBeGreaterThan(vi.mocked(renameSync).mock.invocationCallOrder[0]!)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ a: 1 })
  })

  it('a folder the file system will not flush does not undo the write', () => {
    const dir = tmp()
    const file = join(dir, 'data.json')
    vi.mocked(openSync).mockClear()
    vi.mocked(fsyncSync).mockImplementation((fd) => {
      if (vi.mocked(openSync).mock.calls.length > 1) throw Object.assign(new Error('EIO'), { code: 'EIO' })
      fsReal.fsyncSync(fd)
    })
    try {
      onPlatform('linux', () => writeText(file, 'after'))
    } finally {
      vi.mocked(fsyncSync).mockImplementation(fsReal.fsyncSync)
    }
    expect(readFileSync(file, 'utf8')).toBe('after')
    expect(readdirSync(dir)).toEqual(['data.json'])
  })

  it('if fsync fails, the rename does not happen, the temporary goes and the previous file stays', () => {
    const dir = tmp()
    const file = join(dir, 'data.json')
    writeFileSync(file, 'before')
    vi.mocked(fsyncSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('EIO'), { code: 'EIO' })
    })
    expect(() => writeText(file, 'after')).toThrow('EIO')
    expect(readFileSync(file, 'utf8')).toBe('before')
    expect(readdirSync(dir)).toEqual(['data.json'])
  })
})

describe('moving to another disk', () => {
  const error = (code: string) => Object.assign(new Error(code), { code })
  /** Renaming between different folders fails as between two disks (EXDEV); in the same folder, it works. */
  const otherDisk = (from: string, to: string) => {
    if (dirname(from) !== dirname(to)) throw error('EXDEV')
    renameSync(from, to)
  }
  /** Copies one file and stops, like a disk that got full. */
  const failingCopy = (_from: string, to: string) => {
    mkdirSync(to, { recursive: true })
    writeFileSync(join(to, 'SKILL.md'), 'half wri')
    throw error('ENOSPC')
  }
  function setup() {
    const root = tmp()
    const from = join(root, 'source', 'my-skill')
    mkdirSync(join(from, 'rules'), { recursive: true })
    writeFileSync(join(from, 'SKILL.md'), 'whole')
    writeFileSync(join(from, 'rules', 'a.md'), 'rule')
    return { from, to: join(root, 'library', 'my-skill') }
  }

  it('copies and only then removes the source', () => {
    const { from, to } = setup()
    move(from, to, { rename: otherDisk })
    expect(readFileSync(join(to, 'rules', 'a.md'), 'utf8')).toBe('rule')
    expect(existsSync(from)).toBe(false)
    expect(readdirSync(dirname(to))).toEqual(['my-skill'])
  })

  // On Windows, with Node 22.18 or 24.3, fs.cpSync crashes the process on this path: with it, this test does not even end.
  it('copies on a path with an accent and a space (the user folder João Sá)', () => {
    const root = join(tmp(), 'João Sá')
    const from = join(root, '.claude', 'skills', 'my skill')
    mkdirSync(join(from, 'rules ç'), { recursive: true })
    writeFileSync(join(from, 'SKILL.md'), 'whole')
    writeFileSync(join(from, 'rules ç', 'á.md'), 'rule')
    const to = join(root, '.specialist-agent', 'biblioteca', 'claude', 'skill', 'my skill')
    move(from, to, { rename: otherDisk })
    expect(readFileSync(join(to, 'rules ç', 'á.md'), 'utf8')).toBe('rule')
    expect(existsSync(from)).toBe(false)
  })

  it('a copy that fails in the middle leaves nothing at the target, the source stays whole and the next attempt works', () => {
    const { from, to } = setup()
    expect(() => move(from, to, { rename: otherDisk, copy: failingCopy })).toThrow('ENOSPC')
    expect(readdirSync(dirname(to))).toEqual([])
    expect(readFileSync(join(from, 'SKILL.md'), 'utf8')).toBe('whole')
    expect(readFileSync(join(from, 'rules', 'a.md'), 'utf8')).toBe('rule')
    move(from, to, { rename: otherDisk })
    expect(readFileSync(join(to, 'SKILL.md'), 'utf8')).toBe('whole')
    expect(existsSync(from)).toBe(false)
  })

  /** The partial folder of a `move` to `to`, as another process's (`pid`). */
  const partialOf = (to: string, pid: number) => join(dirname(to), `.my-skill.${pid}.1.sa-movendo`)
  /** The pid of a process that already ended. */
  const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid

  it('the leftover of a copy a process left when it died goes before the new copy', () => {
    const { from, to } = setup()
    const leftover = partialOf(to, deadPid())
    mkdirSync(leftover, { recursive: true })
    writeFileSync(join(leftover, 'junk.txt'), 'from before')
    move(from, to, { rename: otherDisk, copy: (a, b) => cpSync(a, b, { recursive: true }) })
    expect(readdirSync(to).sort()).toEqual(['SKILL.md', 'rules'])
    expect(readdirSync(dirname(to))).toEqual(['my-skill'])
  })

  it('the partial copy of a process that still exists is not deleted', () => {
    const { from, to } = setup()
    const inProgress = partialOf(to, process.ppid)
    mkdirSync(inProgress, { recursive: true })
    writeFileSync(join(inProgress, 'SKILL.md'), 'half wri')
    move(from, to, { rename: otherDisk })
    expect(readFileSync(join(inProgress, 'SKILL.md'), 'utf8')).toBe('half wri')
    expect(readdirSync(to).sort()).toEqual(['SKILL.md', 'rules'])
  })

  it('the target another process created during the copy is not replaced, and the source stays', () => {
    const { from, to } = setup()
    const copyAndOtherFinishes = (a: string, b: string) => {
      cpSync(a, b, { recursive: true })
      mkdirSync(to)
      writeFileSync(join(to, 'SKILL.md'), 'from the other process')
    }
    expect(() => move(from, to, { rename: otherDisk, copy: copyAndOtherFinishes })).toThrow(/already exists/)
    expect(readFileSync(join(to, 'SKILL.md'), 'utf8')).toBe('from the other process')
    expect(readFileSync(join(from, 'SKILL.md'), 'utf8')).toBe('whole')
    expect(readdirSync(dirname(to))).toEqual(['my-skill'])
  })

  it('the partial copy has a hidden name: it does not show as a folder in the listing while the copy runs', () => {
    const { from, to } = setup()
    let during: string[] = []
    let onDisk: string[] = []
    move(from, to, {
      rename: otherDisk,
      copy: (a, b) => {
        cpSync(a, b, { recursive: true })
        during = listFolders(dirname(to))
        onDisk = readdirSync(dirname(to))
      },
    })
    expect(during).toEqual([])
    expect(onDisk).toHaveLength(1)
    expect(onDisk[0]).toMatch(/^\.my-skill\.\d+\.\d+\.sa-movendo$/)
    expect(listFolders(dirname(to))).toEqual(['my-skill'])
  })

  it('a source that does not go after the target is complete: SourceLeftError, with the whole target and the leftover named', () => {
    const { from, to } = setup()
    let e: unknown
    try {
      move(from, to, { rename: otherDisk, removeSource: stuckSource })
    } catch (x) {
      e = x
    }
    expect(e).toBeInstanceOf(SourceLeftError)
    expect(e).toMatchObject({ source: from, target: to, cause: 'EPERM' })
    expect((e as Error).message).toContain(`delete ${from} by hand`)
    expect(readFileSync(join(to, 'SKILL.md'), 'utf8')).toBe('whole')
    expect(readFileSync(join(to, 'rules', 'a.md'), 'utf8')).toBe('rule')
  })

  it('the copy goes to the disk (fsync) before the source goes', () => {
    const { from, to } = setup()
    for (const spy of [openSync, fsyncSync]) vi.mocked(spy).mockClear()
    let fsyncsBefore = -1
    const removeSource = (p: string) => {
      fsyncsBefore = vi.mocked(fsyncSync).mock.calls.length
      fsReal.rmSync(p, { recursive: true, force: true })
    }
    move(from, to, { rename: otherDisk, removeSource })
    const opened = vi.mocked(openSync).mock.calls.map((c) => String(c[0]))
    const inCopy = (end: string) => opened.some((p) => /\.my-skill\.\d+\.\d+\.sa-movendo/.test(p) && p.endsWith(end))
    expect(inCopy('SKILL.md')).toBe(true)
    expect(inCopy(join('rules', 'a.md'))).toBe(true)
    // On Mac and Linux, the folders too: the copy's ones and the target's, after the rename.
    if (process.platform !== 'win32') expect(opened).toContain(dirname(to))
    // One fsync per opened path, all before the source goes.
    expect(fsyncsBefore).toBe(opened.length)
    expect(vi.mocked(fsyncSync).mock.calls).toHaveLength(opened.length)
    expect(existsSync(from)).toBe(false)
  })
})

/** Deletes part of the source and stops, like Windows rmSync with a terminal open in one of its subfolders (EPERM). */
function stuckSource(from: string): never {
  fsReal.rmSync(join(from, 'SKILL.md'))
  throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
}

describe('store and return on another disk, with the source in use', () => {
  const EXDEV = () => Object.assign(new Error('EXDEV'), { code: 'EXDEV' })
  afterEach(() => {
    vi.mocked(renameSync).mockImplementation(fsReal.renameSync)
    vi.mocked(rmSync).mockImplementation(fsReal.rmSync)
  })
  /** The rename out of `source` fails as between two disks; the rmSync of `source` stops in the middle. */
  function stuck(source: string) {
    vi.mocked(renameSync).mockImplementation((from, to) => {
      if (String(from) === source) throw EXDEV()
      fsReal.renameSync(from, to)
    })
    vi.mocked(rmSync).mockImplementation((p, o) => {
      if (String(p) === source) stuckSource(source)
      fsReal.rmSync(p, o)
    })
  }
  function setup() {
    const home = makeHome()
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog: null, now: () => new Date('2026-11-09T12:00:00Z') })
    const item = ctl.items('claude').find((i) => i.id === 'claude:skill:remotion-video')!
    return { home, lib: ctl.library, item, source: join(home.home, '.claude', 'skills', 'remotion-video') }
  }

  it('store: the note stays (the skill is whole in the library) and the error names the leftover', () => {
    const s = setup()
    stuck(s.source)
    expect(() => s.lib.store(s.item)).toThrow(SourceLeftError)
    const [g, ...others] = s.lib.read().stored
    expect(others).toEqual([])
    expect(g!.id).toBe('claude:skill:remotion-video')
    expect(readFileSync(join(g!.storedPath!, 'rules', 'timing.md'), 'utf8')).toBe('Use frames, not seconds.')
    expect(existsSync(join(g!.storedPath!, 'SKILL.md'))).toBe(true)
    expect(readdirSync(dirname(g!.storedPath!))).toEqual(['remotion-video'])
  })

  it('return: the skill comes back whole, the note goes and the error names the leftover in the library', () => {
    const s = setup()
    const g = s.lib.store(s.item)
    stuck(g.storedPath!)
    let e: unknown
    try {
      s.lib.unstore(g)
    } catch (x) {
      e = x
    }
    expect(e).toBeInstanceOf(SourceLeftError)
    expect(e).toMatchObject({ source: g.storedPath, target: s.source })
    expect(s.lib.read().stored).toEqual([])
    expect(readFileSync(join(s.source, 'rules', 'timing.md'), 'utf8')).toBe('Use frames, not seconds.')
    expect(existsSync(join(s.source, 'SKILL.md'))).toBe(true)
  })
})

describe("another tool's file that changed between reading and writing", { timeout: 30000 }, () => {
  const read = (p: string) => readFileSync(p, 'utf8')

  it('writeConfig with the read text: writes if the file is still the same, refuses if it changed, with no copy and no temporary', () => {
    const dir = tmp()
    const file = join(dir, '.claude.json')
    writeFileSync(file, '{"a":1}')
    writeConfig(file, '{"a":2}', new Set(), { expected: '{"a":1}' })
    expect(read(file)).toBe('{"a":2}')
    expect(read(file + '.sa-bak')).toBe('{"a":1}')
    // Another program wrote after the read: the change does not go in and the file stays as the other left it.
    writeFileSync(file, '{"a":2,"fromClaude":true}')
    expect(() => writeConfig(file, '{"a":3}', new Set(), { expected: '{"a":2}' })).toThrow(ChangedMeanwhileError)
    expect(() => writeConfig(file, '{"a":3}', new Set(), { expected: '{"a":2}' })).toThrow(file)
    expect(read(file)).toBe('{"a":2,"fromClaude":true}')
    expect(read(file + '.sa-bak')).toBe('{"a":1}')
    expect(readdirSync(dir).sort()).toEqual(['.claude.json', '.claude.json.sa-bak'])
  })

  it('a file that did not exist on reading and showed up, or that existed and vanished, is refused too', () => {
    const dir = tmp()
    const file = join(dir, 'mcp.json')
    writeConfig(file, '{}', new Set(), { expected: null })
    expect(read(file)).toBe('{}')
    expect(() => writeConfig(file, '{"x":1}', new Set(), { expected: null })).toThrow(ChangedMeanwhileError)
    expect(read(file)).toBe('{}')
    const gone = join(dir, 'gone.json')
    expect(() => writeText(gone, '{"x":1}', { expected: '{}' })).toThrow(ChangedMeanwhileError)
    expect(existsSync(gone)).toBe(false)
  })

  /** A controller in which another program rewrites the file right after the library reads it (once). */
  function withIntruder(fileOf: (home: string) => string, next: (before: string) => string) {
    const home = makeHome()
    const target = fileOf(home.home)
    let armed = false
    let written = ''
    const now = () => {
      if (armed) {
        armed = false
        written = next(read(target))
        writeFileSync(target, written)
      }
      return new Date('2026-11-09T12:00:00Z')
    }
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog: null, now })
    const item = (id: string) => ctl.items(id.split(':')[0] as Ai).find((i) => i.id === id)!
    return { home, ctl, target, item, arm: () => (armed = true), written: () => written }
  }
  const withKey = (before: string) => JSON.stringify({ ...JSON.parse(before), oauthAccount: { fromClaude: true } }, null, 2) + '\n'

  it("store a server (json): the other program's change stays, the server does not leave and nothing is left in the library", () => {
    const s = withIntruder((home) => join(home, '.claude.json'), withKey)
    const item = s.item('claude:mcp:playwright')
    s.arm()
    expect(() => s.ctl.library.store(item)).toThrow(ChangedMeanwhileError)
    expect(read(s.target)).toBe(s.written())
    expect(JSON.parse(read(s.target)).mcpServers.playwright).toBeDefined()
    expect(s.ctl.library.read().stored).toEqual([])
    expect(existsSync(join(s.home.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json'))).toBe(false)
    // With no one in the middle, the next attempt works and keeps the other program's change.
    s.ctl.library.store(s.item('claude:mcp:playwright'))
    const after = JSON.parse(read(s.target))
    expect(after.mcpServers.playwright).toBeUndefined()
    expect(after.oauthAccount).toEqual({ fromClaude: true })
  })

  it('store a plugin (settings.json flag) and a Codex server (toml): the same refusal', () => {
    const s = withIntruder((home) => join(home, '.claude', 'settings.json'), withKey)
    const plugin = s.item('claude:plugin:vid@mkt')
    s.arm()
    expect(() => s.ctl.library.store(plugin)).toThrow(ChangedMeanwhileError)
    expect(read(s.target)).toBe(s.written())
    expect(s.ctl.library.read().stored).toEqual([])

    const c = withIntruder((home) => join(home, '.codex', 'config.toml'), (before) => before + '\n# a Codex line\n')
    const server = c.item('codex:mcp:blender')
    c.arm()
    expect(() => c.ctl.library.store(server)).toThrow(ChangedMeanwhileError)
    expect(read(c.target)).toBe(c.written())
    expect(c.ctl.library.read().stored).toEqual([])
  })

  describe('outside store: return, create, updateServer and removeCreated', () => {
    afterEach(() => void vi.mocked(readFileSync).mockImplementation(fsReal.readFileSync))

    /** Another program writes to the file right after the library's n-th read of it (once). Returns what it left. */
    function intruderOnRead(target: string, n: number, next: (before: string | null) => string): () => string | null {
      let left = n
      let written: string | null = null
      const realRead = fsReal.readFileSync as (...args: unknown[]) => string | Buffer
      vi.mocked(readFileSync).mockImplementation(((...args: unknown[]) => {
        const nowIt = args[0] === target && left > 0 && --left === 0
        let readText: string | null = null
        try {
          const r = realRead(...args)
          readText = String(r)
          return r
        } finally {
          if (nowIt) {
            written = next(readText)
            fsReal.writeFileSync(target, written)
          }
        }
      }) as typeof readFileSync)
      return () => written
    }
    function setup() {
      const home = makeHome()
      const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog: null, now: () => new Date('2026-11-09T12:00:00Z') })
      const item = (id: string) => ctl.items(id.split(':')[0] as Ai).find((i) => i.id === id)!
      return { home, ctl, lib: ctl.library, item }
    }
    const withLine = (before: string | null) => '# a Codex line\n' + (before ?? '')
    const withKeyOrNew = (before: string | null) => withKey(before ?? '{}')
    const KEY = ['mcpServers', 'specialist-context']
    const NPX = { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] }

    it('return a server (json), a plugin (flag) and a Codex server (toml): refused and the item stays stored', () => {
      const cases = [
        { id: 'claude:mcp:playwright', file: ['.claude.json'], next: withKeyOrNew },
        { id: 'claude:plugin:vid@mkt', file: ['.claude', 'settings.json'], next: withKeyOrNew },
        { id: 'codex:mcp:blender', file: ['.codex', 'config.toml'], next: withLine },
      ]
      for (const c of cases) {
        const s = setup()
        const target = join(s.home.home, ...c.file)
        const g = s.lib.store(s.item(c.id))
        const written = intruderOnRead(target, 1, c.next)
        expect(() => s.lib.unstore(g), c.id).toThrow(ChangedMeanwhileError)
        expect(read(target), c.id).toBe(written())
        expect(s.lib.read().stored.map((x) => x.id)).toEqual([c.id])
        if (g.storedPath) expect(existsSync(g.storedPath), c.id).toBe(true)
        // With no one in the middle, the next attempt returns it and keeps the other program's change.
        s.lib.unstore(g)
        expect(s.lib.read().stored).toEqual([])
        expect(read(target), c.id).toContain(c.next === withLine ? '# a Codex line' : '"fromClaude": true')
      }
    })

    it('create the server registration (json and toml, in an existing file and a new one): refused and nothing noted', () => {
      const s = setup()
      const cases = [
        { ai: 'cursor' as const, lever: { mode: 'json' as const, file: join(s.home.home, '.cursor', 'mcp.json'), key: KEY }, next: withKeyOrNew },
        { ai: 'cursor' as const, lever: { mode: 'json' as const, file: join(s.home.home, '.cursor', 'new.json'), key: KEY }, next: withKeyOrNew },
        { ai: 'codex' as const, lever: { mode: 'toml' as const, file: join(s.home.home, '.codex', 'config.toml'), table: ['mcp_servers', 'specialist-context'] }, next: withLine },
        { ai: 'codex' as const, lever: { mode: 'toml' as const, file: join(s.home.home, '.codex', 'new.toml'), table: ['mcp_servers', 'specialist-context'] }, next: withLine },
      ]
      for (const { ai, lever, next } of cases) {
        const written = intruderOnRead(lever.file, 1, next)
        expect(() => s.lib.create({ ai, lever, value: NPX }), lever.file).toThrow(ChangedMeanwhileError)
        expect(read(lever.file), lever.file).toBe(written())
        expect(existsSync(lever.file + '.sa-bak'), lever.file).toBe(false)
      }
      expect(s.lib.read().created).toEqual([])
    })

    it('updateServer: refused and the manifest keeps the previous registration', () => {
      const s = setup()
      const cursor = { mode: 'json' as const, file: join(s.home.home, '.cursor', 'mcp.json'), key: KEY }
      const codex = { mode: 'toml' as const, file: join(s.home.home, '.codex', 'config.toml'), table: ['mcp_servers', 'specialist-context'] }
      const CMD = { command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-context', 'mcp'] }
      s.lib.create({ ai: 'cursor', lever: cursor, value: NPX })
      s.lib.create({ ai: 'codex', lever: codex, value: NPX })
      for (const [ai, lever, next] of [['cursor', cursor, withKeyOrNew], ['codex', codex, withLine]] as const) {
        const written = intruderOnRead(lever.file, 1, next)
        expect(() => s.lib.updateServer(ai, { lever, value: CMD }), ai).toThrow(ChangedMeanwhileError)
        expect(read(lever.file), ai).toBe(written())
        expect(read(lever.file), ai).not.toContain('"cmd"')
      }
      expect(s.lib.read().created.map((c) => c.value)).toEqual([NPX, NPX])
    })

    it('removeCreated: does not rewrite nor delete the file another program wrote to after the read', () => {
      const cases = [
        // The file already existed: only the registration would go, by rewriting.
        { ai: 'cursor' as const, lever: (home: string) => ({ mode: 'json' as const, file: join(home, '.cursor', 'mcp.json'), key: KEY }), next: withKeyOrNew },
        { ai: 'codex' as const, lever: (home: string) => ({ mode: 'toml' as const, file: join(home, '.codex', 'config.toml'), table: ['mcp_servers', 'specialist-context'] }), next: withLine },
        // The file belongs to the controller and would end up empty: it would be deleted, with the other program's change inside.
        { ai: 'cursor' as const, lever: (home: string) => ({ mode: 'json' as const, file: join(home, '.cursor', 'new.json'), key: KEY }), next: withKeyOrNew },
        { ai: 'codex' as const, lever: (home: string) => ({ mode: 'toml' as const, file: join(home, '.codex', 'new.toml'), table: ['mcp_servers', 'specialist-context'] }), next: withLine },
      ]
      for (const c of cases) {
        const s = setup()
        const lever = c.lever(s.home.home)
        expect(s.lib.create({ ai: c.ai, lever, value: NPX })).toBe(true)
        // The first read is the check that it can be read; the second, the one before the change.
        const written = intruderOnRead(lever.file, 2, c.next)
        expect(() => s.lib.removeCreated(c.ai), lever.file).toThrow(ChangedMeanwhileError)
        expect(existsSync(lever.file), lever.file).toBe(true)
        expect(read(lever.file), lever.file).toBe(written())
        expect(read(lever.file), lever.file).toContain('specialist-context')
        expect(s.lib.read().created).toHaveLength(1)
        // With no one in the middle, the registration goes and the other program's change stays.
        expect(s.lib.removeCreated(c.ai).removed).toHaveLength(1)
        expect(read(lever.file), lever.file).not.toContain('specialist-context')
        expect(read(lever.file), lever.file).toContain(c.next === withLine ? '# a Codex line' : '"fromClaude": true')
      }
    })
  })
})
