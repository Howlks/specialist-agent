// A change stops at any of its writes: the files end byte for byte as before, or the message names every path that stayed
// changed. Each operation runs once to count its writes, and then once per write with that write failing: alone (the
// rest of the disk works) and with every later write failing too (a full disk).
import { copyFileSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { type McpTool } from '../../src/core/controller/tokens.ts'
import type { Ai } from '../../src/core/controller/types.ts'
import { type McpConfig, measurementKey } from '../../src/core/node/controller/adapter.ts'
import { type ChangeResult, type Controller, createController } from '../../src/core/node/controller/controller.ts'
import { measurementsToDisk } from '../../src/core/node/controller/store-format.ts'
import { record, transaction } from '../../src/core/node/controller/transaction.ts'
import { skill } from './fake-home.ts'

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, fsyncSync: () => undefined, copyFileSync: vi.fn(real.copyFileSync), mkdirSync: vi.fn(real.mkdirSync), openSync: vi.fn(real.openSync), renameSync: vi.fn(real.renameSync), rmSync: vi.fn(real.rmSync) }
})
// Thousands of small homes: no flush to the disk, and no icacls for each copy (atomic-write.test.ts covers both).
vi.mock('node:child_process', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:child_process')>()), spawnSync: () => ({ status: 0, stdout: 'S-1-5-21-1' }) }))
const fs = await vi.importActual<typeof import('node:fs')>('node:fs')

type Fail = 'none' | 'once' | 'fromThere'
/** Makes the write number `at` fail; gives back how many there were. */
function faults(at: number, how: Fail): () => number {
  let n = 0
  const stop = (removal = false) => {
    n++
    // A full disk still deletes.
    if (how === 'none' || n < at || (how === 'once' && n > at) || (how === 'fromThere' && removal)) return
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
  }
  vi.mocked(renameSync).mockImplementation((a, b) => (stop(), fs.renameSync(a, b)))
  vi.mocked(copyFileSync).mockImplementation((a, b, m) => (stop(), fs.copyFileSync(a, b, m)))
  vi.mocked(mkdirSync).mockImplementation(((p: string, o: undefined) => (stop(), fs.mkdirSync(p, o))) as unknown as typeof mkdirSync)
  vi.mocked(rmSync).mockImplementation((p, o) => (stop(true), fs.rmSync(p, o)))
  vi.mocked(openSync).mockImplementation((p, f, m) => {
    if (f === 'w') stop()
    return fs.openSync(p, f, m)
  })
  return () => n
}
function noFaults() {
  vi.mocked(renameSync).mockImplementation(fs.renameSync)
  vi.mocked(copyFileSync).mockImplementation(fs.copyFileSync)
  vi.mocked(mkdirSync).mockImplementation(fs.mkdirSync as typeof mkdirSync)
  vi.mocked(rmSync).mockImplementation(fs.rmSync)
  vi.mocked(openSync).mockImplementation(fs.openSync)
}
afterEach(noFaults)

const root = fs.mkdtempSync(join(tmpdir(), 'sa-half-done-'))
const home = join(root, 'home')
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

/** Every file with its text and every folder (null), .sa-bak copies included. */
type Disk = Map<string, string | null>
function disk(dir = root, out: Disk = new Map()): Disk {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, d.name)
    if (d.isDirectory()) disk(p, out.set(p, null))
    else out.set(p, fs.readFileSync(p, 'latin1'))
  }
  return out
}
/** Makes the disk what it was, touching only what differs. */
function putDisk(d: Disk): void {
  const now = disk()
  for (const p of now.keys()) if (!d.has(p)) fs.rmSync(p, { recursive: true, force: true })
  for (const [p, text] of d) if (now.get(p) !== text) text === null ? fs.mkdirSync(p, { recursive: true }) : fs.writeFileSync(p, text, 'latin1')
}const changed = (a: Disk, b: Disk) => [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p))

function file(path: string, text: string | object) {
  const p = join(home, path)
  fs.mkdirSync(dirname(p), { recursive: true })
  fs.writeFileSync(p, typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n')
}

const TOOLS = ['open', 'click', 'save'].map((name): McpTool => ({ name, description: `Does ${name} in the browser.` }))
const BROWSER: McpConfig = { command: 'npx', args: ['browser-mcp'] }
const NOTES: McpConfig = { command: 'npx', args: ['notes-mcp'] }
const PROFILES = { shots: { name: 'Shots', keywords: ['zzz'], tools: { browser: ['open'] } }, plain: { name: 'Plain', keywords: ['zzz'], include: ['notes'] } }

/** One AI with two connectors and two skills. */
const PLACES: Partial<Record<Ai, () => void>> = {
  claude: () => {
    file('.claude.json', { numStartups: 3, mcpServers: { browser: BROWSER, notes: NOTES } })
    file('.claude/settings.json', '{\n  // mine\n  "permissions": { "deny": ["Read(./.env)"] }\n}\n')
    for (const s of ['maps', 'sums']) file(`.claude/skills/${s}/SKILL.md`, skill(s, `Works with ${s}.`))
  },
  codex: () => {
    file('.codex/config.toml', 'model = "x"\n\n[mcp_servers.browser]\ncommand = "npx"\nargs = ["browser-mcp"]\n\n[mcp_servers.notes]\ncommand = "npx"\nargs = ["notes-mcp"]\n')
    for (const s of ['maps', 'sums']) file(`.agents/skills/${s}/SKILL.md`, skill(s, `Works with ${s}.`))
  },
  'gemini-cli': () => {
    file('.gemini/settings.json', { ui: { theme: 'Default' }, mcpServers: { browser: BROWSER, notes: NOTES } })
    for (const s of ['maps', 'sums']) file(`.gemini/skills/${s}/SKILL.md`, skill(s, `Works with ${s}.`))
  },
}

const open = (now = '2026-12-25T10:00:00.000Z') => createController({ home, project: null, env: {}, os: 'linux', catalog: null, now: () => new Date(now), managedSettings: [] })

function setUp(ai: Ai, profiles: object, before: (ctl: Controller) => void): Disk {
  putDisk(new Map())
  PLACES[ai]!()
  file('.specialist-agent/profiles.json', { version: 1, ...profiles, profiles: PROFILES })
  file('.specialist-agent/mcp-measurements.json', measurementsToDisk({ [measurementKey(BROWSER)]: { at: '2026-12-25T00:00:00.000Z', tools: TOOLS }, [measurementKey(NOTES)]: { at: '2026-12-25T00:00:00.000Z', tools: TOOLS } }) as object)
  before(open())
  return disk()
}

/** What is on and what is stored, with the tools of each connector. */
const state = (ai: Ai) => new Map(open().items(ai).map((i) => [i.id, JSON.stringify([i.enabled, !!i.inLibrary, i.enabledTools ?? null])]))

interface Case {
  name: string
  profiles?: object
  before?: (ctl: Controller, ai: Ai) => void
  run: (ctl: Controller, ai: Ai) => unknown
  ais?: Ai[]
}
const ALL = ['claude', 'codex', 'gemini-cli'] as Ai[]

const cases: Case[] = [
  { name: 'store a connector the profile filters', before: (c, ai) => c.applyProfile('shots', ai), profiles: { pinned: ['browser', 'notes', 'maps', 'sums'], router: false }, run: (c, ai) => c.store(['browser'], { ai }) },
  { name: 'store a connector and a skill, with the router', run: (c, ai) => c.store(['browser', 'maps'], { ai }) },
  { name: 'return a connector and a skill', before: (c, ai) => c.store(['browser', 'maps'], { ai }), run: (c, ai) => c.unstore(['browser', 'maps'], { ai }) },
  { name: 'return the last one with the router off: it leaves', before: (c, ai) => (c.store(['notes'], { ai }), file('.specialist-agent/profiles.json', { version: 1, router: false })), run: (c, ai) => c.unstore(['notes'], { ai }) },
  { name: 'apply a profile', run: (c, ai) => c.applyProfile('shots', ai) },
  { name: 'apply a profile over another', before: (c, ai) => c.applyProfile('shots', ai), run: (c, ai) => c.applyProfile('plain', ai) },
  { name: 'go back to before the profiles', before: (c, ai) => c.applyProfile('shots', ai), run: (c, ai) => c.restore(ai) },
  { name: 'write the router', run: (c, ai) => c.ensureRouter(ai) },
  { name: 'take the router out', before: (c, ai) => c.ensureRouter(ai), run: (c, ai) => c.library.removeCreated(ai) },
  { name: 'register a connector', run: (c, ai) => c.register(ai, 'mail', { command: 'npx', args: ['mail-mcp'] }) },
  { name: 'remove a connector', run: (c, ai) => c.removeConnector(ai, 'notes') },
  { name: 'switch by itself', before: (c) => c.enableAuto(), run: (c, ai) => c.applyAuto('shots', ai) },
  { name: 'take a permission rule out', ais: ['claude'], before: () => file('.claude/settings.json', '{\n  "permissions": { "deny": ["Read(./.env)"] }\n}\n'), run: (c) => c.stashSetting(c.hooksAndPermissions().permissions[0]!.id) },
  {
    name: 'put a permission rule back',
    ais: ['claude'],
    before: (c) => (file('.claude/settings.json', '{\n  "permissions": { "deny": ["Read(./.env)"] }\n}\n'), c.stashSetting(c.hooksAndPermissions().permissions[0]!.id)),
    run: (c) => c.restoreSetting(c.stashedSettings()[0]!.id),
  },
  {
    name: 'receive a backup',
    ais: ['claude'],
    before: (c) => {
      c.store(['browser', 'maps'], { ai: 'claude', noRouter: true })
      const { manifest } = c.exportLibrary()
      const copy = join(home, '.specialist-agent', 'library')
      fs.cpSync(copy, join(root, 'backup'), { recursive: true })
      fs.rmSync(copy, { recursive: true })
      fs.writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest))
    },
    run: (c) => c.importLibrary({ manifest: JSON.parse(fs.readFileSync(join(root, 'manifest.json'), 'utf8')), folder: join(root, 'backup') } as Parameters<Controller['importLibrary']>[0]),
  },
]

interface Outcome {
  /** Error: nothing of the change may be left, or the message says what. */
  thrown?: string
  /** The errors of single items: the rest of the change was done. */
  errors: string[]
}
function attempt(c: Case, ai: Ai): Outcome {
  try {
    const r = c.run(open('2026-12-25T11:00:00.000Z'), ai)
    if (r && typeof r === 'object' && 'applied' in r) return r.applied ? { errors: [] } : { thrown: String((r as { error?: string }).error), errors: [] }
    const list = (Array.isArray(r) ? r : [r]) as (Partial<ChangeResult> & { items?: { error?: string }[]; profilesError?: string; routerError?: string })[]
    return { errors: list.flatMap((x) => [...(x?.errors ?? []).map((e) => e.error), ...(x?.items ?? []).flatMap((i) => i.error ?? []), ...(x?.profilesError ? [x.profilesError] : []), ...(x?.routerError ? [x.routerError] : [])]) }
  } catch (e) {
    return { thrown: (e as Error).message, errors: [] }
  }
}

/** The note of a failed switch in controller.json is not part of the change; a lock that could not go leaves by its age. */
const ofTheChange = (p: string) => !/controller\.(json|lock)$/.test(p)
const isFolder = (p: string, ...disks: Disk[]) => disks.some((d) => d.get(p) === null)

describe.each(ALL)('%s: a write that fails in the middle', { timeout: 300_000 }, (ai) => {
  for (const c of cases.filter((x) => (x.ais ?? ALL).includes(ai)))
    // The full disk goes through the same code in every AI: one is enough, and Claude Code for what only it has.
    it.each(ai === 'gemini-cli' || c.ais ? (['once', 'fromThere'] as const) : (['once'] as const))(`${c.name} (%s)`, (how) => {
      const before = setUp(ai, c.profiles ?? {}, (ctl) => c.before?.(ctl, ai))
      const itemsBefore = state(ai)
      const writes = faults(0, 'none')
      const good = attempt(c, ai)
      const total = writes()
      noFaults()
      expect(good, 'without a failure').toEqual({ errors: [] })
      expect(total).toBeGreaterThan(0)
      const done = disk()
      let stopped = 0
      for (let at = 1; at <= total; at++) {
        putDisk(before)
        faults(at, how)
        const r = attempt(c, ai)
        noFaults()
        const now = disk()
        const where = `write ${at} of ${total}: ${r.thrown ?? r.errors.join(' | ')}`
        if (r.thrown === undefined && !r.errors.length) {
          // A failure that takes nothing from the change (cleaning up): it is all done.
          expect(changed(done, now).filter(ofTheChange), where).toEqual([])
          continue
        }
        stopped++
        const left = changed(before, now).filter(ofTheChange)
        // The paths the messages give; a folder counts for what is in it.
        const said = [r.thrown ?? '', ...r.errors].flatMap((m) => /stayed changed: (.*)\.$/.exec(m)?.[1]!.split(', ') ?? [])
        const named = (p: string) => said.some((d) => p === d || p.startsWith(d + sep))
        if (r.thrown !== undefined) {
          expect(left.filter((p) => !named(p) && !(said.length && isFolder(p, before, now))).map((p) => relative(root, p)), where).toEqual([])
          expect(said.filter((d) => !left.some((p) => p === d || p.startsWith(d + sep))), where).toEqual([])
          if (how === 'once') expect(said, where).toEqual([])
        }        // Whatever happened, every item is in one place, on or stored, and never twice.
        if (!said.length) {
          const items = state(ai)
          for (const id of itemsBefore.keys()) if (!id.includes('specialist-context') && !(c.name === 'remove a connector' && r.thrown === undefined)) expect(items.has(id), `${id} at ${where}`).toBe(true)
          expect([...items.keys()].filter((id) => id.includes('#')), where).toEqual([])
        }
      }
      expect(stopped).toBeGreaterThan(0)
    })

  it('storing one connector that cannot be stored leaves its tools as the profile left them', () => {
    const before = setUp(ai, { pinned: ['browser', 'notes', 'maps', 'sums'], router: false }, (ctl) => ctl.applyProfile('shots', ai))
    const items = state(ai)
    const writes = faults(0, 'none')
    open().store(['browser'], { ai })
    const total = writes()
    for (let at = 1; at <= total; at++) {
      noFaults()
      putDisk(before)
      faults(at, 'once')
      let errors = 0
      try {
        errors = open().store(['browser'], { ai })[0]!.errors.length
      } catch {
        errors = 1
      }
      noFaults()
      if (!errors) continue
      expect(changed(before, disk()), `write ${at} of ${total}`).toEqual([])
      expect(state(ai)).toEqual(items)
    }
  })
})

describe('transaction', () => {
  const step = (log: string[], name: string, ok = true) => record({ paths: [name], undo: () => (log.push(name), ok), isBack: () => false })

  it('undoes from the last to the first, and one inside another undoes only its own', () => {
    const log: string[] = []
    expect(() =>
      transaction(() => {
        step(log, 'a')
        expect(() =>
          transaction(() => {
            step(log, 'b')
            step(log, 'c')
            throw new Error('inner')
          }),
        ).toThrow('inner')
        expect(log).toEqual(['c', 'b'])
        step(log, 'd')
        throw new Error('outer')
      }),
    ).toThrow(/^outer$/)
    expect(log).toEqual(['c', 'b', 'd', 'a'])
  })

  it('stops at the first one it cannot undo and names what stayed changed', () => {
    const log: string[] = []
    expect(() =>
      transaction(() => {
        step(log, 'a')
        step(log, 'b', false)
        step(log, 'c')
        throw new Error('full')
      }),
    ).toThrow(/^full .*stayed changed: a, b\.$/)
    expect(log).toEqual(['c', 'b'])
  })

  it('outside a change nothing is noted, and a change that ends well undoes nothing', () => {
    const log: string[] = []
    step(log, 'a')
    transaction(() => step(log, 'b'))
    expect(() =>
      transaction(() => {
        throw new Error('later')
      }),
    ).toThrow(/^later$/)
    expect(log).toEqual([])
  })
})
