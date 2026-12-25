// The library (~/.specialist-agent/library): what leaves the context comes here, never to the trash. The manifest
// keeps each item's way back, what the controller created (router and connector) and the state before the first
// profile, for restoring. Folder and file names are shared with the manager's controller.
import { createHash } from 'node:crypto'
import { rmdirSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { type SetMemberOptions, memberText, removeMember, setMember } from '../../controller/json-edit.ts'
import { descriptionWithoutSecrets } from '../../controller/mcp-description.ts'
import { MANAGER_ROUTER_NAME, ROUTER_NAME } from '../../controller/router.ts'
import { t } from '../../texts.ts'
import { type TomlInput, appendTable, keyDefined, parseToml, removeTable, setKey, tableByPath } from '../../controller/toml.ts'
import { KIND_SEGMENT, type Ai, type ContextItem, type CreatedEntry, type Lever, type Manifest, type ProfileState, type StoredItem } from '../../controller/types.ts'
import { type OperationBackups, FileError, SourceLeftError, checkUnchanged, copyWhole, exists, existsStrict, freePath, move, readConfigJson, readConfigJsonc, readJson, readText, readTextStrict, removeFile, safeName, withOwnerLock, writeConfig, writeJson, writeText } from './files.ts'
import { MANIFEST_VERSION, manifestFromDisk, manifestToDisk } from './store-format.ts'
import { transaction } from './transaction.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function getAt(o: unknown, key: readonly string[]): unknown {
  let x = o
  // Own keys only: a key named `constructor` or `__proto__` is not found on every object.
  for (const k of key) x = isObj(x) && Object.hasOwn(x, k) ? x[k] : undefined
  return x
}

function setAt(o: Obj, key: readonly string[], value: unknown): void {
  let x = o
  for (const k of key.slice(0, -1)) {
    if (!isObj(x[k])) x[k] = {}
    x = x[k] as Obj
  }
  x[key[key.length - 1]!] = value
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The JSON with the indentation, line break and end of file the previous text already had (null: a new file). JSON on
 * a single line stays on a single line; any other layout follows JSON.stringify with the indentation found.
 */
export function jsonLike(before: string | null, data: unknown): string {
  const eol = before?.includes('\r\n') ? '\r\n' : '\n'
  const indent = (before && /\n([ \t]+)\S/.exec(before)?.[1]) || '  '
  const end = before === null || /\n$/.test(before) ? eol : ''
  const oneLine = before !== null && !/\n/.test(before.replace(/\r?\n$/, ''))
  const text = oneLine ? JSON.stringify(data) : JSON.stringify(data, null, indent)
  return (eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text) + end
}

/**
 * Writes the JSON with the indentation, line break and end of file it already had, keeping the .sa-bak copy. With
 * `expected` (the text that was read), a file another program rewrote in the meantime is not touched.
 */
export function writeJsonLike(file: string, data: unknown, backups: OperationBackups, { expected }: { expected?: string | null } = {}): void {
  writeConfig(file, jsonLike(expected !== undefined ? expected : readText(file), data), backups, expected !== undefined ? { expected } : {})
}

/**
 * The identity of a stored item: `stored:` and a fingerprint of what never changes while it is stored (when it was stored,
 * where it goes back to and its copy). The id does not tell two entries apart: the person may store `docs`, write another
 * `docs` and store that one too. Works on the entries earlier versions wrote.
 */
export const storedRef = (g: Pick<StoredItem, 'ai' | 'id' | 'at' | 'lever' | 'storedPath'>): string => {
  const l = g.lever
  const place = l.mode === 'file' ? [l.path] : [l.file, 'key' in l ? l.key : l.table]
  return 'stored:' + createHash('sha256').update(JSON.stringify([g.ai, g.id, g.at, l.mode, place, g.storedPath])).digest('hex').slice(0, 16)
}

/** The same place: the way back of two entries, or an entry and the item that is there now. */
export function samePlace(a: Lever | undefined, b: Lever | undefined): boolean {
  if (!a || !b || a.mode !== b.mode) return false
  const file = (l: Lever) => (l.mode === 'file' ? l.path : l.file)
  const key = (l: Lever) => (l.mode === 'file' ? [] : 'key' in l ? l.key : l.table)
  return relative(file(a), file(b)) === '' && same(key(a), key(b))
}

/** toml and flag: the item stays in the AI's file, turned off. file and json: it exists only in the library. */
export const staysInPlace = (l: Lever) => l.mode === 'toml' || l.mode === 'flag'

export class LibraryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LibraryError'
  }
}

const empty = (): Manifest => ({ version: 1, stored: [], created: [], profiles: {} })

/** What `inspect` found: a missing manifest is an empty library; an unreadable one, or one of another version, is not. */
export type ManifestState = { state: 'missing' | 'ok'; manifest: Manifest } | { state: 'unreadable' | 'otherVersion'; manifest: null; error: string }

/** The library folder and the manifest file, inside the controller's home folder. Names shared with the manager. */
export const LIBRARY_FOLDER = 'library'
export const MANIFEST_FILE = 'manifest.json'

/** Where a lever points to, for messages. */
const whereOf = (l: Lever) => (l.mode === 'file' ? l.path : `${l.file} (${'key' in l ? l.key.join('.') : l.table.join('.')})`)

export function createLibrary({ root, now = () => new Date() }: { root: string; now?: () => Date }) {
  const folder = join(root, LIBRARY_FOLDER)
  const file = join(folder, MANIFEST_FILE)

  // An operation (one terminal command, one connector call, one task) keeps the .sa-bak copy of each configuration
  // file once, on the first write. Operations inside operations count as one. An operation that stops with an error puts
  // back every file it changed; one inside another, only its own (transaction.ts).
  let backups: OperationBackups = new Set()
  let depth = 0
  function operation<T>(fn: () => T): T {
    if (depth === 0) backups = new Set()
    depth++
    try {
      return transaction(fn)
    } finally {
      depth--
    }
  }

  // The text of each configuration file of another tool, as it was read. Writing checks that the file is still that:
  // if another program (Claude Code, for example) wrote to it in the meantime, the change stops without overwriting.
  const readTexts = new Map<string, string | null>()
  function readTextOf(f: string): string | null {
    const text = readTextStrict(f)
    readTexts.set(f, text)
    return text
  }
  function readConfig(f: string): Obj {
    return readConfigJsonc(f, readTextOf(f))
  }
  /** Writes the configuration file, with the .sa-bak copy, only if it still has the text that was read. */
  function writeCfg(f: string, text: string): void {
    writeConfig(f, text, backups, readTexts.has(f) ? { expected: readTexts.get(f) } : {})
    readTexts.set(f, text)
  }
  /** Deletes a configuration file the controller created and emptied, only if it still has the text that was read. */
  function removeCfg(f: string): void {
    withOwnerLock(f, () => {
      checkUnchanged(f, readTexts.get(f) ?? null)
      removeFile(f)
    })
    readTexts.set(f, null)
  }
  /** Writes the whole text of a configuration file, with the .sa-bak copy of the operation, only if it still has the text `expected`. */
  function writeConfigText(f: string, text: string, expected: string | null): void {
    readTexts.set(f, expected)
    writeCfg(f, text)
  }
  /** Writes `value` at the key of a JSON file read with `readConfig`; everything else in it stays byte for byte. */
  function writeKey(f: string, key: readonly string[], value: unknown, options?: SetMemberOptions): void {
    const text = readTexts.get(f) ?? null
    if (text !== null) return writeCfg(f, setMember(text, key, value, options))
    const data: Obj = {}
    setAt(data, key, value)
    writeCfg(f, jsonLike(null, data))
  }
  /** Takes the key out of a JSON file read with `readConfig`; everything else in it stays byte for byte. */
  function removeKey(f: string, key: readonly string[]): void {
    writeCfg(f, removeMember(readTexts.get(f) ?? '{}', key))
  }
  /**
   * Takes the key out like `removeKey`, and with it what was made for it (`newly`) and is now empty: the parents, up to
   * the first one with something else in it, and the file. An object left with only a comment stays: the comment is the
   * person's.
   */
  function removeKeyAndEmpty(f: string, key: readonly string[], newly: CreatedEntry['newlyCreated']): void {
    let next = removeMember(readTexts.get(f) ?? '{}', key)
    const emptied = (k: readonly string[]) => /^\{\s*\}$/.test(memberText(next, k) ?? '')
    if (newly?.parent) for (let n = key.length - 1; n > 0 && emptied(key.slice(0, n)); n--) next = removeMember(next, key.slice(0, n))
    if (newly?.file && /^\s*\{\s*\}\s*$/.test(next)) removeCfg(f)
    else writeCfg(f, next)
  }

  // A server description written before with the whole line (which could carry a secret) is replaced on reading.
  const clean = (m: Manifest): Manifest => ({ ...m, stored: m.stored.map((g) => (g.kind === 'mcp' ? { ...g, description: descriptionWithoutSecrets(g.description) } : g)) })

  /**
   * A manifest object without `version`: an older format (or another program's file). It reads as an empty library
   * and the next change writes the current format over it. A `version` other than 1 is another version's: kept as is.
   */
  const unversioned = (raw: Obj) => !Object.hasOwn(raw, 'version')

  /** For reading and showing: a manifest that cannot be read counts as empty. */
  function read(): Manifest {
    const raw = readJson<unknown>(file, null)
    return !isObj(raw) || raw.version !== MANIFEST_VERSION ? empty() : clean(manifestFromDisk(raw))
  }

  /**
   * For changing: an unreadable manifest, or one of another version, stops with the path in the error instead of being
   * rewritten empty. One without `version` is empty.
   */
  function readStrict(): Manifest {
    if (!existsStrict(file)) return empty()
    const raw = readConfigJson(file)
    if (unversioned(raw)) return empty()
    if (raw.version !== MANIFEST_VERSION) throw new FileError(t().err.manifestOtherVersion(file))
    return clean(manifestFromDisk(raw))
  }

  /** What reading the manifest finds, without taking an unreadable one as empty (a backup must not send an empty library). */
  function inspect(): ManifestState {
    let raw: Obj
    try {
      // Only a manifest that is not there (ENOENT, ENOTDIR) is an empty library; a folder above it that cannot be read is not.
      if (!existsStrict(file)) return { state: 'missing', manifest: empty() }
      raw = readConfigJson(file)
    } catch (e) {
      return { state: 'unreadable', manifest: null, error: (e as Error).message }
    }
    if (unversioned(raw)) return { state: 'ok', manifest: empty() }
    if (raw.version !== MANIFEST_VERSION) return { state: 'otherVersion', manifest: null, error: t().err.manifestOtherVersion(file) }
    return { state: 'ok', manifest: clean(manifestFromDisk(raw)) }
  }
  // The key order of an object (mcpServers) before the first removal: the way back leaves the file the same.
  const orderKey = (f: string, parent: readonly string[]) => `${f}#${parent.join('.')}`
  const write = (m: Manifest) => writeJson(file, manifestToDisk(m))
  const change = (fn: (m: Manifest) => void) => {
    const m = readStrict()
    fn(m)
    write(m)
  }

  /**
   * Takes the item out of the context. First it notes it in the manifest, then it moves: if it stops in the middle,
   * the item is in both places (the way back says it already exists) and never vanishes. If the change fails, the
   * operation takes the note and the copy away, except when the item is already whole in the library and only the source
   * did not go (SourceLeftError): then the note stays, or the copy would have no record.
   */
  function store(item: ContextItem): StoredItem {
    const l = item.lever
    if (!l || !item.manageable) throw new LibraryError(t().err.cannotStore(item.id, item.reason))
    let storedPath: string | null = null
    let previous: unknown
    let newlyCreated: StoredItem['newlyCreated']
    let instructionsFile = item.instructionsFile
    let order: { key: string; current: string[] } | null = null
    let act: () => void
    switch (l.mode) {
      case 'file': {
        const target = freePath(join(folder, item.ai, KIND_SEGMENT[item.kind], safeName(basename(l.path))))
        storedPath = target
        if (instructionsFile && instructionsFile.startsWith(l.path)) instructionsFile = target + instructionsFile.slice(l.path.length)
        act = () => move(l.path, target)
        break
      }
      case 'json': {
        const data = readConfig(l.file)
        const value = getAt(data, l.key)
        if (value === undefined) throw new LibraryError(t().err.keyNotFound(l.key.join('.'), l.file))
        const target = freePath(join(folder, item.ai, KIND_SEGMENT[item.kind], safeName(item.name) + '.json'))
        storedPath = target
        const parent = l.key.slice(0, -1)
        order = { key: orderKey(l.file, parent), current: Object.keys((getAt(data, parent) as Obj) || {}) }
        // The copy keeps the value as it was written, so that the way back gives the same bytes.
        const raw = memberText(readTexts.get(l.file) || '{}', l.key)
        act = () => {
          if (raw !== null) writeText(target, raw + '\n', { ownerOnly: true })
          else writeJson(target, value, { ownerOnly: true })
          removeKey(l.file, l.key)
        }
        break
      }
      case 'toml': {
        const text = readTextOf(l.file) || ''
        const table = tableByPath(parseToml(text), l.table)
        const next = table ? setKey(text, l.table, 'enabled', 'false') : null
        if (!table || next === null) throw new LibraryError(t().err.tableNotFound(l.table.join('.'), l.file))
        previous = table.values.enabled ?? null
        act = () => writeCfg(l.file, next)
        break
      }
      case 'flag': {
        const data = readConfig(l.file)
        previous = getAt(data, l.key) ?? null
        const parent = l.key.slice(0, -1)
        // Another item of the same place already made it: whichever comes back last takes the empty parent and file out.
        const other = read().stored.find((x) => x.newlyCreated && x.lever.mode === 'flag' && x.lever.file === l.file && same(x.lever.key.slice(0, -1), parent))
        newlyCreated = other?.newlyCreated ?? { file: readTexts.get(l.file) === null, parent: getAt(data, parent) === undefined }
        act = () => writeKey(l.file, l.key, false)
        break
      }
    }
    const g: StoredItem = {
      id: item.id,
      ai: item.ai,
      kind: item.kind,
      name: item.name,
      description: item.description,
      tags: item.tags,
      tokens: item.cost ?? item.tokens,
      ...(item.fullTokens !== undefined ? { fullTokens: item.fullTokens } : {}),
      lever: l,
      storedPath,
      ...(previous !== undefined ? { previous } : {}),
      ...(newlyCreated?.file || newlyCreated?.parent ? { newlyCreated } : {}),
      ...(instructionsFile ? { instructionsFile } : {}),
      ...(item.catalogId ? { catalogId: item.catalogId } : {}),
      at: now().toISOString(),
    }
    change((m) => {
      // Turned on again by hand since it was stored in place: that record is over.
      if (staysInPlace(l)) m.stored = m.stored.filter((x) => !(x.ai === g.ai && samePlace(x.lever, l)))
      m.stored.push(g)
      if (order) {
        const before = m.keyOrders?.[order.key]
        m.keyOrders = { ...m.keyOrders, [order.key]: before ? [...before, ...order.current.filter((x) => !before.includes(x))] : order.current }
      }
    })
    act()
    return g
  }

  /** The one entry with that identity, as the manifest has it now. None, or two records that cannot be told apart, stops. */
  function entryOf(ref: string, name: string): StoredItem {
    const found = readStrict().stored.filter((x) => storedRef(x) === ref)
    if (found.length !== 1) throw new LibraryError(found.length ? t().err.storedTwice(name) : t().err.storedChanged(name))
    return found[0]!
  }

  /**
   * Puts the item back where it was. If the person put another one in its place, it does not overwrite: it says so. The entry
   * is found again by its identity (`storedRef`), never by its id alone.
   */
  function unstore(asked: StoredItem): void {
    const ref = storedRef(asked)
    const g = entryOf(ref, asked.name)
    const l = g.lever
    // The item came back whole, but part of the library copy did not go: the note goes anyway and the error goes up at the end.
    let leftover: SourceLeftError | null = null
    switch (l.mode) {
      case 'file':
        if (exists(l.path)) throw new LibraryError(t().err.anotherExists(l.path, String(g.storedPath)))
        if (!g.storedPath || !exists(g.storedPath)) throw new LibraryError(t().err.goneFromLibrary(String(g.storedPath)))
        try {
          move(g.storedPath, l.path)
        } catch (e) {
          if (!(e instanceof SourceLeftError)) throw e
          leftover = e
        }
        break
      case 'json': {
        const data = readConfig(l.file)
        if (getAt(data, l.key) !== undefined) throw new LibraryError(t().err.keyExists(l.key.join('.'), l.file, String(g.storedPath)))
        const value = g.storedPath ? readJson<unknown>(g.storedPath, undefined) : undefined
        if (value === undefined) throw new LibraryError(t().err.goneFromLibrary(String(g.storedPath)))
        const copy = (readText(g.storedPath!) || '').trim()
        const order = read().keyOrders?.[orderKey(l.file, l.key.slice(0, -1))]
        // A copy in our own layout (a backup, an earlier version) is laid out like the file; any other goes in as written.
        writeKey(l.file, l.key, value, { raw: copy === JSON.stringify(value, null, 2) ? null : copy, ...(order ? { order } : {}) })
        // The copy belongs to the controller: after putting it back, it goes.
        removeFile(g.storedPath!, { ownerOnly: true })
        break
      }
      case 'toml': {
        const text = readTextOf(l.file)
        const previous = g.previous === null || g.previous === undefined ? null : String(g.previous)
        const next = text === null ? null : setKey(text, l.table, 'enabled', previous)
        // If the person took the server out of the file in the meantime, there is nothing to put back.
        if (next !== null) writeCfg(l.file, next)
        break
      }
      case 'flag': {
        const data = readConfig(l.file)
        if (g.previous !== null && g.previous !== undefined) writeKey(l.file, l.key, g.previous)
        else if (getAt(data, l.key) !== undefined) removeKeyAndEmpty(l.file, l.key, g.newlyCreated)
        break
      }
    }
    change((m) => {
      // In place, the older records of the same item are over too (an earlier version kept them).
      m.stored = m.stored.filter((x) => storedRef(x) !== ref && !(staysInPlace(l) && x.ai === g.ai && samePlace(x.lever, l)))
      // With nothing else stored from that object, the noted order goes.
      if (l.mode === 'json' && m.keyOrders) {
        const k = orderKey(l.file, l.key.slice(0, -1))
        if (!m.stored.some((x) => x.lever.mode === 'json' && orderKey(x.lever.file, x.lever.key.slice(0, -1)) === k)) delete m.keyOrders[k]
        if (!Object.keys(m.keyOrders).length) delete m.keyOrders
      }
    })
    if (leftover) throw leftover
  }

  /** Creates the router or the connector registration, if it does not exist yet. Returns false when it already existed. */
  function create(c: CreatedEntry): boolean {
    const l = c.lever
    const entry: CreatedEntry = { ...c }
    readStrict()
    switch (l.mode) {
      case 'file':
        if (exists(l.path)) return false
        writeText(l.path, String(c.value))
        break
      case 'json': {
        const data = readConfig(l.file)
        if (getAt(data, l.key) !== undefined) return false
        entry.newlyCreated = { file: !exists(l.file), parent: getAt(data, l.key.slice(0, -1)) === undefined }
        writeKey(l.file, l.key, c.value)
        break
      }
      case 'toml': {
        const text = readTextOf(l.file)
        // Defined in any form (a header, an inline table, dotted keys): appending a header would make the file invalid.
        if (keyDefined(parseToml(text || ''), l.table)) return false
        entry.newlyCreated = { file: text === null, parent: false }
        if (text !== null) entry.fileEnd = /\s*$/.exec(text)![0]
        writeCfg(l.file, appendTable(text || '', l.table, c.value as Record<string, string | string[]>))
        break
      }
      default:
        return false
    }
    change((m) => m.created.push(entry))
    return true
  }

  /**
   * Puts the connector registration in today's format (on Windows, `cmd /c npx`), but only if what is in the file is
   * still exactly what the controller created. A registration of the person's, or one they changed later, stays. With
   * `simulate`, it only reads and says whether it would update.
   */
  function updateServer(ai: Ai, registration: { lever: Lever; value: Record<string, unknown> }, { simulate = false } = {}): boolean {
    const m = readStrict()
    const l = registration.lever
    const c = m.created.find((x) => x.ai === ai && x.lever.mode === l.mode && ('key' in l ? 'key' in x.lever && same(x.lever.key, l.key) && x.lever.file === l.file : 'table' in l && 'table' in x.lever && same(x.lever.table, l.table) && x.lever.file === l.file))
    if (!c || same(c.value, registration.value)) return false
    if (l.mode === 'json') {
      const data = simulate ? readConfigJsonc(l.file) : readConfig(l.file)
      if (!same(getAt(data, l.key), c.value)) return false
      if (simulate) return true
      writeKey(l.file, l.key, registration.value)
    } else if (l.mode === 'toml') {
      const text = simulate ? readTextStrict(l.file) : readTextOf(l.file)
      const table = text === null ? undefined : tableByPath(parseToml(text), l.table)
      const before = c.value as Obj
      if (!table || text === null || !same(table.values.command, before.command) || !same(table.values.args, before.args)) return false
      const list = JSON.stringify(registration.value.args).replace(/","/g, '", "')
      const next = setKey(setKey(text, l.table, 'command', JSON.stringify(registration.value.command)) ?? text, l.table, 'args', list)
      if (next === null) return false
      if (simulate) return true
      writeCfg(l.file, next)
    } else return false
    change((mm) => {
      const x = mm.created.find((y) => y.ai === ai && same(y.lever, c.lever))
      if (x) x.value = registration.value
    })
    return true
  }

  /**
   * Writes a server registration of the person's: only that key (JSON) or table (TOML), creating the file and folder
   * when missing. It is not recorded in `created`, so turning the router off never removes it. Returns false, touching
   * nothing, when the key already exists (in TOML, in any form).
   */
  function register(l: Lever, value: Record<string, unknown>): boolean {
    if (l.mode === 'json') {
      const data = readConfig(l.file)
      if (getAt(data, l.key) !== undefined) return false
      writeKey(l.file, l.key, value)
      return true
    }
    if (l.mode === 'toml') {
      const text = readTextOf(l.file)
      if (keyDefined(parseToml(text || ''), l.table)) return false
      writeCfg(l.file, appendTable(text || '', l.table, value as Record<string, TomlInput>))
      return true
    }
    throw new LibraryError(t().err.notAServer(whereOf(l)))
  }

  /**
   * Removes a server registration of the person's, writing its configuration to `backup` (mode 600) first. JSON: only
   * the key goes. TOML: the table and the subtables under it ([mcp_servers.x.env]) go; the rest of the file stays. A
   * key that is not there throws before anything is written; if the configuration file cannot be written, the operation
   * takes the copy away.
   */
  function removeServer(l: Lever, backup: string): void {
    if (l.mode === 'json') {
      const data = readConfig(l.file)
      const value = getAt(data, l.key)
      if (value === undefined) throw new LibraryError(t().err.keyNotFound(l.key.join('.'), l.file))
      writeJson(backup, value, { ownerOnly: true })
      removeKey(l.file, l.key)
      return
    }
    if (l.mode === 'toml') {
      const text = readTextOf(l.file)
      const tables = parseToml(text || '')
      const table = tableByPath(tables, l.table)
      if (!table || text === null) throw new LibraryError(t().err.tableNotFound(l.table.join('.'), l.file))
      const below = (x: { path: string[] }) => x.path.length > l.table.length && l.table.every((p, i) => x.path[i] === p)
      // [[mcp_servers.x.list]] under it: removing the rest would leave a list that brings the server back half made.
      if (tables.some((x) => x.isList && below(x))) throw new LibraryError(t().err.arraySubtables(l.table.join('.'), l.file))
      const under = tables.filter((x) => !x.isList && below(x))
      // Dotted keys (env.TOKEN = "abc") come flat from the reader: the copy nests them, as the configuration means.
      const nested = (values: Obj): Obj => {
        const o: Obj = {}
        for (const [k, v] of Object.entries(values)) setAt(o, k.split('.'), v)
        return o
      }
      const value: Obj = nested(table.values)
      for (const x of [...under].sort((a, b) => a.path.length - b.path.length)) {
        const at = x.path.slice(l.table.length)
        const prev = getAt(value, at)
        setAt(value, at, { ...(isObj(prev) ? prev : {}), ...nested(x.values) })
      }
      let next: string = text
      // Deepest first: each removal takes a header and its keys up to the next header.
      for (const x of [...under].sort((a, b) => b.path.length - a.path.length)) next = removeTable(next, x.path) ?? next
      const without = removeTable(next, l.table)
      if (without === null) throw new LibraryError(t().err.tableNotFound(l.table.join('.'), l.file))
      writeJson(backup, value, { ownerOnly: true })
      writeCfg(l.file, without)
      return
    }
    throw new LibraryError(t().err.notAServer(whereOf(l)))
  }

  /** Checks that every file in these created entries can be read. One that cannot throws, with nothing changed. */
  function checkReadable(entries: readonly CreatedEntry[]): void {
    for (const c of entries) {
      if (c.lever.mode === 'json' || c.lever.mode === 'flag') readConfigJsonc(c.lever.file)
      else if (c.lever.mode === 'toml') readTextStrict(c.lever.file)
    }
  }

  /** Checks that every file the controller created for this AI can be read. One that cannot throws, with nothing changed. */
  function checkCreated(ai: Ai): void {
    checkReadable(readStrict().created.filter((x) => x.ai === ai))
  }

  /**
   * Removes one created entry if its content is still what was created. Returns whether it went. With `simulate`, it
   * only reads and says whether it would go.
   */
  function removeEntry(c: CreatedEntry, { simulate = false } = {}): boolean {
    const l = c.lever
    if (l.mode === 'file') {
      if (readText(l.path) !== String(c.value)) return false
      if (simulate) return true
      removeFile(l.path)
      if ([ROUTER_NAME, MANAGER_ROUTER_NAME].includes(basename(dirname(l.path)))) {
        try {
          rmdirSync(dirname(l.path))
        } catch {
          // the folder has other files of the person's: it stays
        }
      }
      return true
    }
    if (l.mode === 'json') {
      const data = simulate ? readConfigJsonc(l.file) : readConfig(l.file)
      if (!same(getAt(data, l.key), c.value)) return false
      if (simulate) return true
      // The parents go too when creating it made them and nothing else is in them (OpenCode: `mcp.servers`, then `mcp`).
      removeKeyAndEmpty(l.file, l.key, c.newlyCreated)
      return true
    }
    if (l.mode === 'toml') {
      const text = (simulate ? readTextStrict(l.file) : readTextOf(l.file)) || ''
      const tables = parseToml(text)
      const table = tableByPath(tables, l.table)
      // Only a table still exactly as created goes: the same keys with the same values, and no subtable the person
      // added under it (removing only the header would leave that subtable defining a broken server).
      const created = isObj(c.value) ? c.value : {}
      const unchanged =
        !!table &&
        same(Object.keys(table.values).sort(), Object.keys(created).sort()) &&
        Object.keys(created).every((k) => same(table.values[k], created[k])) &&
        !tables.some((x) => x.path.length > l.table.length && l.table.every((p, i) => x.path[i] === p))
      let next = unchanged ? removeTable(text, l.table) : null
      if (next === null) return false
      if (simulate) return true
      // With nothing after the table, the file ends the way it did before the table came.
      const kept = next.trimEnd()
      if (c.fileEnd !== undefined && text.startsWith(kept) && text.slice(kept.length).trimStart().startsWith('[')) next = kept + c.fileEnd
      if (c.newlyCreated?.file && !next.trim()) removeCfg(l.file)
      else writeCfg(l.file, next)
      return true
    }
    return false
  }

  /** Removes what the controller created for this AI, except the entries in `keep`. What the person changed afterwards stays. */
  function removeCreated(ai: Ai, keep: readonly CreatedEntry[] = []): { removed: string[]; kept: string[] } {
    const removed: string[] = []
    const kept: string[] = []
    const goes = (x: CreatedEntry) => x.ai === ai && !keep.some((k) => same(k.lever, x.lever))
    checkCreated(ai)
    for (const c of readStrict().created.filter(goes)) (removeEntry(c) ? removed : kept).push(whereOf(c.lever))
    change((m) => (m.created = m.created.filter((x) => !goes(x))))
    return { removed, kept }
  }

  /**
   * Receives an item from a backup (already checked by the caller): first it records it in the manifest, then it copies
   * `source` to `library/<ai>/<kind>/<name>` (`-2`, `-3` when taken), whole or not at all. A `json` copy is the server
   * configuration, written owner-only. `instructionsInCopy` is the instructions file's path inside the copy ('' = the
   * copy itself). If the copy fails, the operation takes the record away and the error goes up. Returns the record.
   */
  function importItem(g: Omit<StoredItem, 'storedPath' | 'at'>, source: string, { value, instructionsInCopy }: { value?: unknown; instructionsInCopy?: string } = {}): StoredItem {
    const l = g.lever
    if (l.mode !== 'file' && l.mode !== 'json') throw new LibraryError(t().err.importLever(l.mode))
    const name = l.mode === 'json' ? safeName(g.name) + '.json' : safeName(basename(l.path))
    const target = freePath(join(folder, g.ai, KIND_SEGMENT[g.kind], name))
    const { instructionsFile, ...rest } = g
    const instructions = instructionsInCopy !== undefined ? (instructionsInCopy ? join(target, instructionsInCopy) : target) : instructionsFile
    const record: StoredItem = { ...rest, storedPath: target, ...(instructions ? { instructionsFile: instructions } : {}), at: now().toISOString() }
    change((m) => m.stored.push(record))
    if (l.mode === 'json') writeJson(target, value, { ownerOnly: true })
    else copyWhole(source, target)
    return record
  }

  /** Adds key orders (`keyOrders`) the manifest does not have yet; the ones it has stay. */
  function addOrders(orders: Record<string, string[]>): void {
    const fresh = Object.entries(orders).filter(([k]) => !read().keyOrders?.[k])
    if (!fresh.length) return
    change((m) => {
      m.keyOrders = { ...m.keyOrders }
      for (const [k, v] of fresh) if (!m.keyOrders[k]) m.keyOrders[k] = [...v]
    })
  }

  function setProfile(ai: Ai, state: ProfileState | null): void {
    change((m) => {
      if (state) m.profiles[ai] = state
      else delete m.profiles[ai]
    })
  }

  /** `entry`: the item stored or brought back. The state notes it by its identity too, when it has that list. */
  function updateBefore(ai: Ai, id: string, adding: boolean, entry?: StoredItem): void {
    change((m) => {
      const e = m.profiles[ai]
      if (!e) return
      e.before = adding ? [...new Set([...e.before, id])] : e.before.filter((x) => x !== id)
      if (!e.stored || !entry) return
      const ref = storedRef(entry)
      const at = e.stored.some((x) => x.ref === ref) ? e.stored.findIndex((x) => x.ref === ref) : e.stored.findIndex((x) => samePlace(x.lever, entry.lever) && !m.stored.some((g) => storedRef(g) === x.ref))
      if (adding) e.stored = [...e.stored.filter((x) => x.ref !== ref), { ref, lever: entry.lever }]
      else if (at >= 0) e.stored = e.stored.filter((_, n) => n !== at)
    })
  }

  return {
    folder,
    file,
    read,
    /** Checks that the manifest can be read and changed; otherwise stops with the path in the error. */
    check: () => void readStrict(),
    /** The manifest as found: `missing`, `ok`, `unreadable` or `otherVersion` (with the error). Reads only. */
    inspect,
    /** Receives a checked item from a backup: recorded first, then copied whole. */
    importItem: (g: Omit<StoredItem, 'storedPath' | 'at'>, source: string, options?: { value?: unknown; instructionsInCopy?: string }) => operation(() => importItem(g, source, options)),
    /** Adds key orders the manifest does not have yet. */
    addOrders: (orders: Record<string, string[]>) => operation(() => addOrders(orders)),
    operation,
    /** Writes a configuration file of an AI inside the operation (one .sa-bak copy), only over the text `expected`. */
    writeConfigText: (file: string, text: string, expected: string | null) => operation(() => writeConfigText(file, text, expected)),
    /** Deletes a configuration file the controller created, only if it still has the text `expected`. */
    removeConfig: (file: string, expected: string) =>
      operation(() => {
        readTexts.set(file, expected)
        removeCfg(file)
      }),
    store: (item: ContextItem) => operation(() => store(item)),
    unstore: (g: StoredItem) => operation(() => unstore(g)),
    /** The entry with that identity (`storedRef`) now. Stops when it is not there any more. Reads only. */
    entryOf,
    create: (c: CreatedEntry) => operation(() => create(c)),
    /** Writes a server registration of the person's (not recorded in `created`). False when the key already exists. */
    register: (lever: Lever, value: Record<string, unknown>) => operation(() => register(lever, value)),
    /** Removes a server registration of the person's after writing its configuration to `backup`. */
    removeServer: (lever: Lever, backup: string) => operation(() => removeServer(lever, backup)),
    checkCreated: (ai: Ai) => operation(() => checkCreated(ai)),
    removeCreated: (ai: Ai, keep?: readonly CreatedEntry[]) => operation(() => removeCreated(ai, keep)),
    updateServer: (ai: Ai, registration: { lever: Lever; value: Record<string, unknown> }) => operation(() => updateServer(ai, registration)),
    /** Whether `updateServer` would update the registration, reading only. */
    wouldUpdateServer: (ai: Ai, registration: { lever: Lever; value: Record<string, unknown> }) => updateServer(ai, registration, { simulate: true }),
    setProfile: (ai: Ai, state: ProfileState | null) => operation(() => setProfile(ai, state)),
    updateBefore: (ai: Ai, id: string, adding: boolean, entry?: StoredItem) => operation(() => updateBefore(ai, id, adding, entry)),
  }
}

export type Library = ReturnType<typeof createLibrary>
