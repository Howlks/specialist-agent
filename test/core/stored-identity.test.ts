// Two stored items may have one name: the person stores `docs`, writes another `docs` and stores that one too. The item that
// is listed, checked and picked must be the one that comes back, whatever its id is by then. Every home is a temporary folder.
import { afterAll, describe, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ai, ContextItem } from '../../src/core/controller/types.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { copyTree } from '../../src/core/node/controller/copy.ts'
import { storedRef } from '../../src/core/node/controller/library.ts'
import { remove } from '../../src/core/node/controller/remove.ts'
import { makeAiHome, makeHome, skill, snapshot, write } from './fake-home.ts'

const roots: string[] = []
afterAll(() => {
  for (const r of roots) remove(r)
})

/** A home whose clock moves one minute on each reading, unless `still`. */
function home({ still = false } = {}) {
  const h = makeHome()
  roots.push(h.root)
  let minute = 0
  const now = () => new Date(Date.UTC(2026, 11, 20, 12, still ? 0 : minute++))
  const open = () => createController({ home: h.home, project: h.project, env: {}, os: 'linux', catalog: null, now })
  const manifest = join(h.home, '.specialist-agent', 'library', 'manifest.json')
  return { h, open, ctl: open(), at: (...p: string[]) => join(h.home, ...p), manifest, raw: () => JSON.parse(readFileSync(manifest, 'utf8')) }
}
type Home = ReturnType<typeof home>
const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'))
const noErrors = (r: { errors: unknown[] }[]) => expect(r.flatMap((x) => x.errors)).toEqual([])
const storedItems = (c: Home, ai: Ai, name: string): ContextItem[] => c.open().items(ai).filter((i) => i.inLibrary && i.name === name)

/** One kind of item: how to put a variant in its place, and how to read which variant is there (null: none). */
interface Kind {
  ai: Ai
  id: string
  name: string
  put(c: Home, variant: string): void
  live(c: Home): string | null
  /** The variant of a listed stored item. */
  of(c: Home, i: ContextItem): string
}
const fileKind = (ai: Ai, id: string, path: string[], inside: string[], text: (v: string) => string): Kind => {
  const variant = (f: string) => /variant (\w+)/.exec(readFileSync(f, 'utf8'))![1]!
  const file = (c: Home) => c.at(...path, ...inside)
  return {
    ai,
    id,
    name: id.split(':')[2]!,
    put: (c, v) => write(file(c), text(v)),
    live: (c) => (existsSync(file(c)) ? variant(file(c)) : null),
    of: (c, i) => variant(join(c.open().library.entryOf(i.storedRef!, i.name).storedPath!, ...inside)),
  }
}
const server = (v: string) => ({ url: `https://${v}.example.com/mcp` })
const KINDS: Record<string, Kind> = {
  skill: fileKind('claude', 'claude:skill:docs', ['.claude', 'skills', 'docs'], ['SKILL.md'], (v) => skill('docs', `The variant ${v}.`)),
  agent: fileKind('claude', 'claude:agent:docs', ['.claude', 'agents', 'docs.md'], [], (v) => `---\nname: docs\ndescription: The variant ${v}.\n---\n\nText.\n`),
  command: fileKind('claude', 'claude:command:docs', ['.claude', 'commands', 'docs.md'], [], (v) => `---\ndescription: The variant ${v}.\n---\n\nText.\n`),
  rule: fileKind('antigravity', 'antigravity:rule:docs', ['.gemini', 'config', 'rules', 'docs.md'], [], (v) => `---\ntrigger: always_on\n---\n\nThe variant ${v}.\n`),
  connector: {
    ai: 'cursor',
    id: 'cursor:mcp:docs',
    name: 'docs',
    put: (c, v) => write(c.at('.cursor', 'mcp.json'), { mcpServers: { docs: server(v) } }),
    live: (c) => /\/\/(\w+)\./.exec(json(c.at('.cursor', 'mcp.json')).mcpServers.docs?.url ?? '')?.[1] ?? null,
    of: (_, i) => /\/\/(\w+)\./.exec(i.description)![1]!,
  },
}

/** Stores each variant, one after the other, in the same place. */
function storeAll(c: Home, k: Kind, variants: string[]) {
  for (const v of variants) {
    k.put(c, v)
    noErrors(c.open().store([k.id], { ai: k.ai, noRouter: true }))
    expect(k.live(c)).toBeNull()
  }
  const listed = storedItems(c, k.ai, k.name)
  expect(listed).toHaveLength(variants.length)
  expect(new Set(listed.map((i) => i.id)).size).toBe(variants.length)
  expect(new Set(listed.map((i) => i.storedRef)).size).toBe(variants.length)
  return new Map(listed.map((i) => [k.of(c, i), i]))
}

describe('two stored items with one name: the one that was picked comes back', { timeout: 60000 }, () => {
  for (const [kind, k] of Object.entries(KINDS)) {
    for (const order of [['good', 'bad'], ['bad', 'good']]) {
      it(`${kind}, ${order.join(' then ')}: by id and by storedRef`, () => {
        for (const by of ['id', 'storedRef'] as const) {
          for (const pick of order) {
            const c = home()
            const target = storeAll(c, k, order).get(pick)![by]!
            const plan = c.open().unstore([target], { ai: k.ai, simulate: true, noRouter: true })
            expect(plan[0]!.enable.map((i) => k.of(c, i))).toEqual([pick])
            noErrors(c.open().unstore([target], { ai: k.ai, noRouter: true }))
            expect(k.live(c)).toBe(pick)
            // The other one stays, whole and still listed.
            expect(storedItems(c, k.ai, k.name).map((i) => k.of(c, i))).toEqual(order.filter((v) => v !== pick))
          }
        }
      })
    }
    it(`${kind}: three with one name, and one stored while another is in use`, () => {
      const c = home()
      const all = storeAll(c, k, ['one', 'two', 'three'])
      expect([...all.values()].map((i) => i.id)).toEqual([k.id, `${k.id}#2`, `${k.id}#3`])
      noErrors(c.open().unstore([all.get('two')!.id], { ai: k.ai, noRouter: true }))
      expect(k.live(c)).toBe('two')
      // With one in use, the ids of the stored ones moved; what each one is did not.
      const now = c.open().items(k.ai).filter((i) => i.name === k.name)
      expect(now.map((i) => [i.id, !!i.inLibrary])).toEqual([[k.id, false], [`${k.id}#2`, true], [`${k.id}#3`, true]])
      expect(now.slice(1).map((i) => i.storedRef)).toEqual([all.get('one')!.storedRef, all.get('three')!.storedRef])
      // Its place is taken: nothing is replaced, and nothing leaves the library.
      const refused = c.open().unstore([all.get('three')!.storedRef!], { ai: k.ai, noRouter: true })
      expect(refused[0]!.errors).toHaveLength(1)
      expect(k.live(c)).toBe('two')
      expect(storedItems(c, k.ai, k.name)).toHaveLength(2)
    })
  }

  it('an entry stored as `#2` and a second one that would get `#2` have different ids', () => {
    const c = home()
    const k = KINDS.connector!
    storeAll(c, k, ['one', 'two'])
    const m = c.raw()
    m.stored[1].id = `${k.id}#2`
    m.stored.push({ ...m.stored[0], at: '2026-01-01T00:00:00.000Z' })
    writeFileSync(c.manifest, JSON.stringify(m))
    const ids = storedItems(c, 'cursor', 'docs').map((i) => i.id)
    expect(new Set(ids).size).toBe(3)
  })

  it('the same clock reading does not mix two entries: each has its own copy', () => {
    const c = home({ still: true })
    const all = storeAll(c, KINDS.connector!, ['good', 'bad'])
    noErrors(c.open().unstore([all.get('good')!.storedRef!], { ai: 'cursor', noRouter: true }))
    expect(KINDS.connector!.live(c)).toBe('good')
  })
})

describe('items that stay in the file, turned off', { timeout: 60000 }, () => {
  it('a Codex server stored, turned on by hand and stored again has one record, and comes back', () => {
    const c = home()
    const file = c.at('.codex', 'config.toml')
    const before = readFileSync(file, 'utf8')
    for (let n = 0; n < 2; n++) {
      writeFileSync(file, before)
      noErrors(c.open().store(['codex:mcp:blender'], { noRouter: true }))
    }
    const listed = storedItems(c, 'codex', 'blender')
    expect(listed).toHaveLength(1)
    expect(c.raw().stored).toHaveLength(1)
    noErrors(c.open().unstore([listed[0]!.storedRef!], { noRouter: true }))
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(c.raw().stored).toEqual([])
  })
  it('a plugin: the two records an earlier version kept are one item, and both go when it comes back', () => {
    const c = home()
    noErrors(c.open().store(['claude:plugin:vid@mkt'], { ai: 'claude', noRouter: true }))
    const m = c.raw()
    const record = m.stored[0]
    writeFileSync(c.manifest, JSON.stringify({ ...m, stored: [{ ...record, at: '2026-01-01T00:00:00.000Z' }, record] }))
    const listed = c.open().items('claude').filter((i) => i.inLibrary)
    expect(listed.map((i) => i.storedRef)).toEqual([storedRef(c.open().library.read().stored[1]!)])
    noErrors(c.open().unstore([listed[0]!.id], { ai: 'claude', noRouter: true }))
    expect(json(c.at('.claude', 'settings.json')).enabledPlugins['vid@mkt']).toBe(true)
    expect(c.raw().stored).toEqual([])
  })
})

describe('the library changing between the check and the change', { timeout: 60000 }, () => {
  const k = KINDS.connector!
  it('an id that moved to another entry is stopped by `approved`, with nothing changed', () => {
    const c = home()
    const all = storeAll(c, k, ['good', 'bad'])
    // Checked: `docs` is the good one. Then another program brings it back and stores it again: `docs` is now the bad one.
    const checked = c.open().unstore([k.id], { ai: 'cursor', simulate: true, noRouter: true })[0]!.enable
    expect(checked.map((i) => k.of(c, i))).toEqual(['good'])
    noErrors(c.open().unstore([all.get('good')!.storedRef!], { ai: 'cursor', noRouter: true }))
    noErrors(c.open().store([k.id], { ai: 'cursor', noRouter: true }))
    const before = snapshot(c.h.root)
    const approved = checked.map((i) => i.storedRef!)
    expect(() => c.open().unstore([k.id], { ai: 'cursor', noRouter: true, approved })).toThrow(/library changed/)
    expect(() => c.open().unstore([], { ai: 'cursor', all: true, noRouter: true, approved })).toThrow(/library changed/)
    expect(snapshot(c.h.root)).toEqual(before)
    // The reference itself does not name the new entry either.
    expect(() => c.open().unstore(approved, { ai: 'cursor', noRouter: true })).toThrow(/library changed/)
    expect(snapshot(c.h.root)).toEqual(before)
  })
  it('two records that cannot be told apart are refused, never guessed', () => {
    const c = home()
    const all = storeAll(c, k, ['good'])
    const m = c.raw()
    writeFileSync(c.manifest, JSON.stringify({ ...m, stored: [m.stored[0], { ...m.stored[0], description: 'other' }] }))
    const r = c.open().unstore([k.id], { ai: 'cursor', noRouter: true })
    expect(r[0]!.errors[0]!.error).toMatch(/two records/)
    expect(k.live(c)).toBeNull()
    expect(c.raw().stored).toHaveLength(2)
    expect(all.size).toBe(1)
  })
  it('an entry that left before the change is refused by the library itself', () => {
    const c = home()
    storeAll(c, k, ['good', 'bad'])
    const [first] = c.open().library.read().stored
    noErrors(c.open().unstore([storedRef(first!)], { ai: 'cursor', noRouter: true }))
    write(c.at('.cursor', 'mcp.json'), { mcpServers: {} })
    expect(() => c.open().library.unstore(first!)).toThrow(/library changed/)
    expect(k.live(c)).toBeNull()
  })
})

describe('profiles, removal and undo with repeated names', { timeout: 60000 }, () => {
  const k = KINDS.connector!
  const profile = { id: 'only-docs', name: 'Only docs', description: '', tags: [], keywords: [], categories: [], catalogItems: [], include: ['docs'], exclude: [] as string[] }
  it('a profile stops when what it would bring back was not approved; restoring keeps what was stored before', () => {
    const c = home()
    const all = storeAll(c, k, ['good', 'bad'])
    const plan = c.open().applyProfile(profile, 'cursor', { simulate: true })
    expect(plan.enable.map((i) => k.of(c, i))).toEqual(['good', 'bad'])
    const before = snapshot(c.h.root)
    expect(() => c.open().applyProfile(profile, 'cursor', { approved: [all.get('good')!.storedRef!] })).toThrow(/library changed/)
    expect(snapshot(c.h.root)).toEqual(before)

    c.open().applyProfile(profile, 'cursor', { approved: plan.enable.map((i) => i.storedRef!) })
    expect(k.live(c)).toBe('good')
    c.open().restore('cursor')
    expect(k.live(c)).toBeNull()
    expect(storedItems(c, 'cursor', 'docs').map((i) => k.of(c, i)).sort()).toEqual(['bad', 'good'])
  })
  it('restoring brings back what the profile stored, not the one of the same name that was stored before', () => {
    const c = home()
    storeAll(c, k, ['old'])
    k.put(c, 'current')
    const none = { ...profile, id: 'none', include: ['nothing-here'] }
    c.open().applyProfile(none, 'cursor')
    expect(k.live(c)).toBeNull()
    expect(storedItems(c, 'cursor', 'docs')).toHaveLength(2)
    const plan = c.open().restore('cursor', { simulate: true })!
    expect(plan.enable.filter((i) => i.name === 'docs').map((i) => k.of(c, i))).toEqual(['current'])
    c.open().restore('cursor', { approved: plan.enable.map((i) => i.storedRef!) })
    expect(k.live(c)).toBe('current')
    expect(storedItems(c, 'cursor', 'docs').map((i) => k.of(c, i))).toEqual(['old'])
  })
  it('a state that 3.0.0 to 3.2.1 wrote, with only the ids, is still read', () => {
    const c = home()
    storeAll(c, k, ['old'])
    write(c.at('.cursor', 'skills', 'extra', 'SKILL.md'), skill('extra', 'Another one.'))
    c.open().applyProfile({ ...profile, id: 'none', include: ['nothing-here'] }, 'cursor')
    const m = c.raw()
    expect(m.profiles.cursor.before).toEqual([k.id])
    delete m.profiles.cursor.stored
    writeFileSync(c.manifest, JSON.stringify(m))
    c.open().restore('cursor')
    expect(existsSync(c.at('.cursor', 'skills', 'extra', 'SKILL.md'))).toBe(true)
    expect(storedItems(c, 'cursor', 'docs').map((i) => k.of(c, i))).toEqual(['old'])
  })
  it('removing the one in use leaves the stored ones, and with none in use nothing is removed', () => {
    const c = home()
    storeAll(c, k, ['one', 'two'])
    k.put(c, 'live')
    c.open().removeConnector('cursor', 'docs')
    expect(k.live(c)).toBeNull()
    expect(storedItems(c, 'cursor', 'docs').map((i) => k.of(c, i))).toEqual(['one', 'two'])
    const before = snapshot(c.h.root)
    expect(() => c.open().removeConnector('cursor', 'docs')).toThrow(/library/)
    expect(snapshot(c.h.root)).toEqual(before)
  })
  it('a return that stops in the middle puts everything back, and the same entry can still come back', () => {
    const c = home()
    const all = storeAll(c, k, ['good', 'bad'])
    const before = snapshot(c.h.root)
    expect(() =>
      c.ctl.library.operation(() => {
        c.ctl.library.unstore(c.ctl.library.entryOf(all.get('bad')!.storedRef!, 'docs'))
        throw new Error('stop')
      }),
    ).toThrow('stop')
    expect(snapshot(c.h.root, (rel) => rel.endsWith('.sa-bak'))).toEqual(Object.fromEntries(Object.entries(before).filter(([f]) => !f.endsWith('.sa-bak'))))
    noErrors(c.open().unstore([all.get('bad')!.storedRef!], { ai: 'cursor', noRouter: true }))
    expect(k.live(c)).toBe('bad')
  })
})

describe('a backup with two items of one name', { timeout: 60000 }, () => {
  function sent(c: Home) {
    const out = c.open().exportLibrary()
    const folder = join(c.h.root, 'backup', 'library')
    for (const i of out.items) copyTree(i.source, join(folder, ...i.path.split('/')))
    return { manifest: JSON.parse(JSON.stringify(out.manifest)), folder }
  }
  /** A home where the place of the item is free. */
  function empty(k: Kind) {
    const c = home()
    if (k.ai === 'cursor') write(c.at('.cursor', 'mcp.json'), { mcpServers: {} })
    else if (k.ai === 'antigravity') write(c.at('.gemini', 'config', 'mcp_config.json'), { mcpServers: {} })
    return c
  }
  const statuses = (r: { items: { status: string }[] }) => r.items.map((i) => i.status)

  for (const [kind, k] of Object.entries(KINDS)) {
    it(`${kind}: both come in, the simulation says so, and a second time both are already here`, () => {
      const a = empty(k)
      storeAll(a, k, ['one', 'two'])
      const input = sent(a)
      const b = empty(k)
      const plan = b.open().importLibrary(input, { simulate: true })
      expect(statuses(plan)).toEqual(['imported', 'imported'])
      expect(new Set(plan.items.map((i) => i.from)).size).toBe(2)
      const done = b.open().importLibrary(input, { noRouter: true })
      expect(done.items.map((i) => [i.from, i.status])).toEqual(plan.items.map((i) => [i.from, i.status]))
      const listed = storedItems(b, k.ai, k.name)
      expect(listed.map((i) => k.of(b, i)).sort()).toEqual(['one', 'two'])
      expect(listed.map((i) => i.storedRef).sort()).toEqual(done.items.map((i) => i.storedRef).sort())
      const before = snapshot(b.h.root)
      expect(statuses(b.open().importLibrary(input, { noRouter: true }))).toEqual(['exists', 'exists'])
      expect(snapshot(b.h.root)).toEqual(before)
    })
    it(`${kind}: only the equal one is already here, in use or stored; a different one is not lost`, () => {
      const a = empty(k)
      storeAll(a, k, ['one', 'two'])
      const input = sent(a)
      const b = empty(k)
      storeAll(b, k, ['three'])
      k.put(b, 'one')
      const done = b.open().importLibrary(input, { noRouter: true })
      expect(statuses(done).sort()).toEqual(['exists', 'imported'])
      expect(k.live(b)).toBe('one')
      expect(storedItems(b, k.ai, k.name).map((i) => k.of(b, i)).sort()).toEqual(['three', 'two'])
      expect(statuses(b.open().importLibrary(input, { noRouter: true }))).toEqual(['exists', 'exists'])
    })
  }

  it('the line break of a text does not make it another item; one more file, or other bytes, does', () => {
    const k = KINDS.skill!
    const a = home()
    write(a.at('.claude', 'skills', 'docs', 'data.bin'), 'a\0\r\n')
    storeAll(a, k, ['one'])
    const input = sent(a)
    const text = join(input.folder, 'claude', 'skill', 'docs', 'SKILL.md')
    writeFileSync(text, readFileSync(text, 'utf8').replace(/\n/g, '\r\n'))
    expect(statuses(a.open().importLibrary(input, { simulate: true }))).toEqual(['exists'])
    writeFileSync(join(input.folder, 'claude', 'skill', 'docs', 'data.bin'), 'a\0\n')
    expect(statuses(a.open().importLibrary(input, { simulate: true }))).toEqual(['imported'])
    writeFileSync(join(input.folder, 'claude', 'skill', 'docs', 'data.bin'), 'a\0\r\n')
    write(join(input.folder, 'claude', 'skill', 'docs', 'more.md'), 'x')
    expect(statuses(a.open().importLibrary(input, { simulate: true }))).toEqual(['imported'])
  })
  it('a record whose copy is gone does not count as here: the backup brings it again', () => {
    const k = KINDS.skill!
    const a = home()
    storeAll(a, k, ['one'])
    const input = sent(a)
    remove(join(a.h.home, '.specialist-agent', 'library', 'claude', 'skill', 'docs'))
    expect(statuses(a.open().importLibrary(input, { noRouter: true }))).toEqual(['imported'])
  })
  it('a configuration that cannot be read is reported, never taken as equal or as missing', () => {
    const k = KINDS.connector!
    const a = empty(k)
    storeAll(a, k, ['one'])
    const input = sent(a)
    const b = empty(k)
    write(b.at('.cursor', 'mcp.json'), '{ broken')
    const [item] = b.open().importLibrary(input, { noRouter: true }).items
    expect(item).toMatchObject({ status: 'failed' })
    expect(item!.error).toContain(b.at('.cursor', 'mcp.json'))
  })
})

describe('one name in two places of the same AI', { timeout: 60000 }, () => {
  const local = (v: string) => ({ command: 'npx', args: [`${v}-mcp`] })
  const openCode = (v: string) => ({ type: 'local', command: ['npx', `${v}-mcp`] })
  /** Two places of an AI, each with its own `docs`: the files, and what each one has. */
  const TWO: { label: string; ai: Ai; put(home: string): string[] }[] = [
    { label: 'VS Code', ai: 'vscode', put: (home) => [[['.copilot', 'mcp-config.json'], 'mcpServers'], [['.config', 'Code', 'User', 'mcp.json'], 'servers']].map(([p, key], n) => (write(join(home, ...(p as string[])), { [key as string]: { docs: local(n ? 'second' : 'first') } }), join(home, ...(p as string[])))) },
    { label: 'Windsurf', ai: 'windsurf', put: (home) => [['.config', 'devin'], ['.codeium', 'windsurf']].map((p, n) => (write(join(home, ...p, 'mcp_config.json'), { mcpServers: { docs: local(n ? 'second' : 'first') } }), join(home, ...p, 'mcp_config.json'))) },
    { label: 'OpenCode, two files', ai: 'opencode', put: (home) => ['opencode.jsonc', 'opencode.json'].map((f, n) => (write(join(home, '.config', 'opencode', f), { mcp: { docs: openCode(n ? 'second' : 'first') } }), join(home, '.config', 'opencode', f))) },
    { label: 'OpenCode, one file', ai: 'opencode', put: (home) => (write(join(home, '.config', 'opencode', 'opencode.json'), { mcp: { servers: { docs: openCode('first') }, docs: openCode('second') } }), [0, 1].map(() => join(home, '.config', 'opencode', 'opencode.json'))) },
  ]
  for (const { label, ai, put } of TWO) {
    const start = () => {
      const h = makeAiHome(ai)
      roots.push(h.root)
      const files = put(h.home)
      const ctl = createController({ home: h.home, project: null, env: {}, os: 'linux', catalog: null })
      const list = () => ctl.items(ai).filter((i) => i.kind === 'mcp' && i.name === 'docs')
      return { h, files, ctl, list, has: (f: string, v: string) => existsSync(f) && readFileSync(f, 'utf8').includes(`${v}-mcp`) }
    }
    it(`${label}: the name alone is refused; the place, the id or the file takes out only that one`, () => {
      const { h, files, ctl, list } = start()
      expect(list().map((i) => i.id)).toEqual([`${ai}:mcp:docs`, `${ai}:mcp:docs#2`])
      const before = snapshot(h.root)
      expect(() => ctl.removeConnector(ai, 'docs')).toThrow(/more than one docs server/)
      expect(() => ctl.removeConnector(ai, 'docs', { file: join(h.home, 'other.json') })).toThrow(/Could not find/)
      expect(snapshot(h.root)).toEqual(before)
      for (const n of [0, 1]) {
        const ways = [{ lever: true }, { id: true }, ...(files[0] !== files[1] ? [{ file: files[n]! }] : [])]
        for (const way of ways) {
          const c = start()
          const picked = c.list()[n]!
          const r = c.ctl.removeConnector(ai, 'id' in way ? picked.id : 'docs', 'file' in way ? { file: c.files[n]! } : 'lever' in way ? { lever: picked.lever! } : {})
          const [mine, other] = n ? ['second', 'first'] : ['first', 'second']
          expect(r.file).toBe(c.files[n])
          expect(readFileSync(r.backup, 'utf8')).toContain(`${mine}-mcp`)
          expect(c.files.some((f) => c.has(f, mine!))).toBe(false)
          expect(c.files.some((f) => c.has(f, other!))).toBe(true)
        }
      }
    })
    it(`${label}: both stored, each goes back to its own place; a backup carries both`, () => {
      const { h, files, ctl, list, has } = start()
      const before = files.map((f) => readFileSync(f, 'utf8'))
      noErrors(ctl.store(list().map((i) => i.id), { ai, noRouter: true }))
      const stored = list()
      expect(new Set(stored.map((i) => i.storedRef)).size).toBe(2)
      const out = ctl.exportLibrary()
      const folder = join(h.root, 'backup')
      for (const i of out.items) copyTree(i.source, join(folder, ...i.path.split('/')))
      const other = start()
      for (const f of new Set(other.files)) write(f, f.includes('opencode') ? (label.includes('one file') ? { mcp: { servers: {} } } : { mcp: {} }) : {})
      const input = { manifest: JSON.parse(JSON.stringify(out.manifest)), folder }
      expect(other.ctl.importLibrary(input, { noRouter: true }).items.map((i) => i.status)).toEqual(['imported', 'imported'])
      expect(other.ctl.importLibrary(input, { noRouter: true }).items.map((i) => i.status)).toEqual(['exists', 'exists'])
      const second = stored[1]!
      noErrors(ctl.unstore([second.storedRef!], { ai, noRouter: true }))
      expect(files.some((f) => has(f, 'second'))).toBe(true)
      expect(files.some((f) => has(f, 'first'))).toBe(false)
      noErrors(ctl.unstore([], { ai, all: true, noRouter: true }))
      expect(files.map((f) => JSON.parse(readFileSync(f, 'utf8')))).toEqual(before.map((x) => JSON.parse(x)))
    })
  }
  it('a skill in two folders of one AI: each goes back to its own folder', () => {
    const h = makeAiHome('windsurf')
    roots.push(h.root)
    const files = [['.config', 'devin'], ['.codeium', 'windsurf']].map((p) => join(h.home, ...p, 'skills', 'docs', 'SKILL.md'))
    files.forEach((f, n) => write(f, skill('docs', `Variant ${n}.`)))
    const ctl = createController({ home: h.home, project: null, env: {}, os: 'linux', catalog: null })
    const list = () => ctl.items('windsurf').filter((i) => i.kind === 'skill' && i.name === 'docs')
    noErrors(ctl.store(list().map((i) => i.id), { ai: 'windsurf', noRouter: true }))
    noErrors(ctl.unstore([list().find((i) => i.description.includes('Variant 1'))!.id], { ai: 'windsurf', noRouter: true }))
    expect(files.map((f) => existsSync(f))).toEqual([false, true])
    expect(readFileSync(files[1]!, 'utf8')).toContain('Variant 1')
  })
})
