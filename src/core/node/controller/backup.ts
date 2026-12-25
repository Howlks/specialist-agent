// Export and import of the library and the profiles, for the manager's backup (a Git repository of the person's). The
// manager runs Git, shows the plan, checks for secrets and asks; this module gives what a backup sends and receives a
// backup safely. A received backup is untrusted input: every path is checked before anything is written.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { AIS, KIND_SEGMENT, type Ai, type ItemKind, type Lever, type StoredItem } from '../../controller/types.ts'
import { t } from '../../texts.ts'
import { FileError, exists, existsStrict, readConfigJsonc, readJson, readTextStrict, writeText } from './files.ts'
import { type Library, samePlace, storedRef } from './library.ts'
import { backupManifestFromDisk, backupManifestToDisk } from './store-format.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** A file of an exported item: its path relative to the library folder (with `/`), its size and whether it is a link. */
export interface ExportedFile {
  path: string
  size: number
  link: boolean
}

/** An item a backup carries: `path` is its copy relative to the library folder, `source` the absolute path to read. */
export interface ExportedItem {
  id: string
  ai: Ai
  kind: ItemKind
  name: string
  path: string
  source: string
  files: ExportedFile[]
}

/** Why an item does not go: it stays in the AI's file (`inPlace`), points outside the home folder, or its copy is gone. */
export type LeftOutReason = 'inPlace' | 'outsideHome' | 'missing'

export interface LibraryExport {
  /** The backup's `manifest.json`, in the disk format: `version: 1`, `stored` and `keyOrders`, with portable paths. */
  manifest: Record<string, unknown>
  items: ExportedItem[]
  leftOut: { id: string; ai: Ai; reason: LeftOutReason }[]
  /** The text of `profiles.json` as it is, or null when there is none. */
  profiles: string | null
}

/** A backup to receive: its parsed `manifest.json`, the folder its `storedPath` paths are relative to, and `profiles.json`. */
export interface LibraryImport {
  manifest: unknown
  folder: string
  profiles?: string | null
}

export type ImportStatus = 'imported' | 'exists' | 'aiMissing' | 'refused' | 'failed'

export interface ImportedItem {
  id: string
  ai: string
  status: ImportStatus
  error?: string
  /** Which record of the backup it is: its `storedPath` there. Two records may have one id. */
  from?: string
  /** The library copy (`imported`, not simulated). */
  path?: string
  /** The new entry of the library (`imported`, not simulated): see `ContextItem.storedRef`. */
  storedRef?: string
}

export interface ImportResult {
  items: ImportedItem[]
  /**
   * `written`: there was no local profiles.json; `kept`: the local one stays; `invalid`: not a JSON object; `none`: none
   * came; `failed`: the local profiles.json could not be read, or changed while it was written (see `profilesError`).
   */
  profiles: 'written' | 'kept' | 'invalid' | 'none' | 'failed'
  /** Why `profiles` is `failed`, with the path. The items were received anyway. */
  profilesError?: string
  /** What ensuring the router created in the AIs that got items. */
  router: string[]
  /** The router could not be ensured (the items are in the library anyway). */
  routerError?: string
  simulated: boolean
}

export interface ImportOptions {
  simulate?: boolean
  /** Neither the router nor the connector are created (a program that keeps its own router). */
  noRouter?: boolean
}

export interface BackupContext {
  home: string
  lib: Library
  profilesFile: string
  present: () => Ai[]
  /** The folders where the AI keeps items of that kind: a file lever must point inside one of them. */
  itemFolders: (ai: Ai, kind: ItemKind) => string[]
  /** Where the AI keeps a user server registration. */
  serverLever: (ai: Ai, name: string) => Lever
  /** Every place the AI reads a user server from (some read two files). Without it: only `serverLever`. */
  serverLevers?: (ai: Ai, name: string) => Lever[]
  ensureRouter: (ai: Ai) => string[]
}

/** Folders a backup never carries inside an item. */
const SKIPPED = new Set(['.git', 'node_modules'])

const parts = (p: string) => p.split(/[\\/]/)
/** `p` is strictly inside `parent`. */
const inside = (parent: string, p: string) => {
  const r = relative(parent, p)
  return !!r && !isAbsolute(r) && parts(r)[0] !== '..'
}
const samePath = (a: string, b: string) => relative(a, b) === ''

/** Path segments a received backup may use: no empty, `.`, `..`, separator, drive colon or control character. */
const safeParts = (list: readonly string[]) => list.length > 0 && list.every((x) => x !== '' && x !== '.' && x !== '..' && !/[\\:\u0000-\u001f]/.test(x))

/** A received server name: 1 to 200 characters, none of them a control character. */
const SERVER_NAME = /^[^\u0000-\u001f\u007f]{1,200}$/
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** An item that is already here: whose it is, where it goes back to and its copy (in the library, or in this backup). */
interface Known {
  ai: string
  lever: Lever
  copy: string
}

/** The same configuration, whatever the order of the keys. */
const sameValue = (a: unknown, b: unknown) => a !== undefined && b !== undefined && isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)))

/** The same bytes; in a text, the line break does not count (Git may change it on the way). */
function sameFile(a: string, b: string): boolean {
  const [x, y] = [readFileSync(a), readFileSync(b)]
  if (x.equals(y)) return true
  if (x.includes(0) || y.includes(0)) return false
  const text = (v: Buffer) => v.toString('latin1').replace(/\r\n/g, '\n')
  return text(x) === text(y)
}

function getAt(o: unknown, key: readonly string[]): unknown {
  let x = o
  for (const k of key) x = isObj(x) && Object.hasOwn(x, k) ? x[k] : undefined
  return x
}

export function createBackup(ctx: BackupContext) {
  const { home, lib } = ctx

  /** A path under the home folder as `~/...` with `/`; null when it is outside. */
  const toPortable = (p: string): string | null => (inside(home, p) ? '~/' + parts(relative(home, p)).join('/') : null)

  /** A received `~/...` path on this computer; null when it is not `~/` or has an unsafe segment. */
  const fromPortable = (v: unknown): string | null => {
    if (typeof v !== 'string' || !v.startsWith('~/')) return null
    const list = v.slice(2).split('/')
    return safeParts(list) ? join(home, ...list) : null
  }

  /** A received `storedPath`: relative, with `/`, no drive letter and no unsafe segment. */
  const relativeStored = (v: unknown): string[] | null => {
    if (typeof v !== 'string' || isAbsolute(v) || /^[a-zA-Z]:/.test(v) || v.startsWith('/')) return null
    const list = v.split('/')
    return safeParts(list) ? list : null
  }

  /** The library folder as a portable path, as the exporting computer wrote it (`~/.specialist-agent/library`). */
  const libraryPortable = toPortable(lib.folder)

  function listFilesOf(abs: string, rel: string, out: ExportedFile[]): void {
    let st: ReturnType<typeof lstatSync>
    try {
      st = lstatSync(abs)
    } catch (e) {
      throw new FileError(t().err.cannotRead(abs, (e as NodeJS.ErrnoException).code || (e as Error).message))
    }
    if (st.isSymbolicLink()) out.push({ path: rel, size: 0, link: true })
    else if (st.isDirectory()) {
      let names: string[]
      try {
        names = readdirSync(abs)
      } catch (e) {
        throw new FileError(t().err.cannotRead(abs, (e as NodeJS.ErrnoException).code || (e as Error).message))
      }
      for (const n of names.sort()) if (!SKIPPED.has(n)) listFilesOf(join(abs, n), `${rel}/${n}`, out)
    } else out.push({ path: rel, size: st.size, link: false })
  }

  /**
   * What a backup sends, reading only. An unreadable manifest, or one of another version, stops with the path in the
   * error: a backup of it would carry an empty library. So does a library copy that cannot be read (only one that is
   * not there is left out as `missing`). Only `file` and `json` items go, with portable paths.
   */
  function exportLibrary(): LibraryExport {
    const found = lib.inspect()
    if (!found.manifest) throw new FileError(found.error)
    const items: ExportedItem[] = []
    const leftOut: LibraryExport['leftOut'] = []
    const stored: StoredItem[] = []
    const byId = (a: StoredItem, b: StoredItem) => a.id.localeCompare(b.id) || a.ai.localeCompare(b.ai)
    for (const g of [...found.manifest.stored].sort(byId)) {
      const l = g.lever
      if (l.mode !== 'file' && l.mode !== 'json') {
        leftOut.push({ id: g.id, ai: g.ai, reason: 'inPlace' })
        continue
      }
      const leverPath = toPortable(l.mode === 'file' ? l.path : l.file)
      const instructions = g.instructionsFile === undefined ? undefined : toPortable(g.instructionsFile)
      if (!leverPath || instructions === null) {
        leftOut.push({ id: g.id, ai: g.ai, reason: 'outsideHome' })
        continue
      }
      if (!g.storedPath || !inside(lib.folder, g.storedPath) || !existsStrict(g.storedPath)) {
        leftOut.push({ id: g.id, ai: g.ai, reason: 'missing' })
        continue
      }
      const copyPath = parts(relative(lib.folder, g.storedPath)).join('/')
      const files: ExportedFile[] = []
      listFilesOf(g.storedPath, copyPath, files)
      const lever: Lever = l.mode === 'file' ? { mode: 'file', path: leverPath } : { mode: 'json', file: leverPath, key: [...l.key] }
      const { instructionsFile: _, ...rest } = g
      stored.push({ ...rest, lever, storedPath: copyPath, ...(instructions ? { instructionsFile: instructions } : {}) })
      items.push({ id: g.id, ai: g.ai, kind: g.kind, name: g.name, path: copyPath, source: g.storedPath, files })
    }
    // The key order of a configuration object goes with the servers taken out of it ("~/.claude.json#mcpServers").
    const orders: Record<string, string[]> = {}
    for (const [k, v] of Object.entries(found.manifest.keyOrders ?? {})) {
      const at = k.lastIndexOf('#')
      const file = at > 0 ? toPortable(k.slice(0, at)) : null
      if (file && stored.some((g) => g.lever.mode === 'json' && g.lever.file === file)) orders[file + k.slice(at)] = [...v]
    }
    return { manifest: backupManifestToDisk(stored, orders), items, leftOut, profiles: readTextStrict(ctx.profilesFile) }
  }

  /**
   * The same files with the same content, in two copies of an item. What a backup never carries does not count, and neither
   * does an empty folder. `mine` may be a link to the item; a link inside it cannot come from a backup: not the same.
   */
  function sameCopy(mine: string, received: string): boolean {
    const [a, b]: [ExportedFile[], ExportedFile[]] = [[], []]
    const real = realpathSync(mine)
    listFilesOf(real, '', a)
    listFilesOf(received, '', b)
    return a.length === b.length && a.every((x, n) => !x.link && x.path === b[n]!.path && sameFile(real + x.path, received + x.path))
  }

  /** Whether the received item, checked, is one that is already here: the same place and the same content. */
  function isHere(ai: Ai, lever: Lever, source: string, value: unknown, known: readonly Known[]): boolean {
    const equal = (copy: string) => (lever.mode === 'json' ? sameValue(readJson<unknown>(copy, undefined), value) : sameCopy(copy, source))
    if (known.some((k) => k.ai === ai && samePlace(k.lever, lever) && existsStrict(k.copy) && equal(k.copy))) return true
    if (lever.mode === 'json') return sameValue(getAt(readConfigJsonc(lever.file), lever.key), value)
    return lever.mode === 'file' && exists(lever.path) && sameCopy(lever.path, source)
  }

  type Checked = { status: Exclude<ImportStatus, 'imported'>; error?: string } | { status: 'imported'; record: Omit<StoredItem, 'storedPath' | 'at'>; source: string; value?: unknown; instructionsInCopy?: string }

  /** Whether the folder (or file) has a link anywhere inside. */
  function hasLink(abs: string): boolean {
    const st = lstatSync(abs)
    if (st.isSymbolicLink()) return true
    return st.isDirectory() && readdirSync(abs).some((n) => hasLink(join(abs, n)))
  }

  /** Checks one received item: every path, the place it goes back to, the AI and whether it is already here. */
  function check(g: StoredItem, folder: string, known: readonly Known[]): Checked {
    const refused = (error: string): Checked => ({ status: 'refused', error })
    if (!(AIS as readonly string[]).includes(g.ai)) return refused(t().err.importAi(String(g.ai)))
    if (!Object.hasOwn(KIND_SEGMENT, g.kind)) return refused(t().err.importKind(String(g.kind)))
    const l = g.lever
    if (l.mode !== 'file' && l.mode !== 'json') return refused(t().err.importLever(l.mode))
    const copyPath = relativeStored(g.storedPath)
    if (!copyPath) return refused(t().err.importPath('storedPath', String(g.storedPath)))
    const leverRaw = l.mode === 'file' ? l.path : l.file
    const target = fromPortable(leverRaw)
    if (!target) return refused(t().err.importPath('lever', leverRaw))
    // The instructions file: inside the library copy (as the library writes it) or inside the item's own place.
    let instructionsInCopy: string | undefined
    let instructionsFile: string | undefined
    if (g.instructionsFile !== undefined) {
      const abs = fromPortable(g.instructionsFile)
      const copy = libraryPortable ? `${libraryPortable}/${copyPath.join('/')}` : null
      if (abs && copy && (g.instructionsFile === copy || g.instructionsFile.startsWith(copy + '/'))) instructionsInCopy = g.instructionsFile.slice(copy.length + 1)
      else if (abs && l.mode === 'file' && (samePath(target, abs) || inside(target, abs))) instructionsFile = abs
      else return refused(t().err.importPath('instructionsFile', g.instructionsFile))
    }
    // Only the AI's own place for that kind: a backup must not put a file anywhere in the home folder.
    let lever: Lever
    if (l.mode === 'file') {
      if (!ctx.itemFolders(g.ai, g.kind).some((f) => inside(f, target))) return refused(t().err.importPlace(leverRaw))
      lever = { mode: 'file', path: target }
    } else {
      // A server name the object model treats as special (`__proto__`, `constructor`) could never come back cleanly.
      const name = l.key[l.key.length - 1]
      if (typeof name !== 'string' || !SERVER_NAME.test(name) || UNSAFE_KEYS.has(name)) return refused(t().err.importPath('key', String(name)))
      const places = g.kind === 'mcp' ? (ctx.serverLevers?.(g.ai, name) ?? [ctx.serverLever(g.ai, name)]) : []
      const own = places.find((x) => samePlace(x, { mode: 'json', file: target, key: l.key }))
      if (own?.mode !== 'json') return refused(t().err.importPlace(leverRaw))
      lever = { mode: 'json', file: own.file, key: [...l.key] }
    }
    if (!ctx.present().includes(g.ai)) return { status: 'aiMissing' }
    // Every folder between the backup folder and the copy, too: a linked `claude` or `claude/skill` would bring files
    // from elsewhere on this computer into the library.
    for (let i = 1; i < copyPath.length; i++) {
      const p = join(folder, ...copyPath.slice(0, i))
      if (!exists(p)) return refused(t().err.importMissing(copyPath.join('/')))
      if (lstatSync(p).isSymbolicLink()) return refused(t().err.importLink(copyPath.slice(0, i).join('/')))
    }
    const source = join(folder, ...copyPath)
    if (!exists(source)) return refused(t().err.importMissing(copyPath.join('/')))
    if (hasLink(source)) return refused(t().err.importLink(copyPath.join('/')))
    let value: unknown
    if (lever.mode === 'json') {
      value = readJson<unknown>(source, undefined)
      if (!isObj(value)) return refused(t().err.importNotJson(copyPath.join('/')))
    }
    // Already here: only the same item (its place and its content), in the library, in use or earlier in this backup. A
    // different one with the same name comes in as an entry of its own. What cannot be read cannot be compared.
    try {
      if (isHere(g.ai, lever, source, value, known)) return { status: 'exists' }
    } catch (e) {
      return { status: 'failed', error: (e as Error).message }
    }
    const { instructionsFile: _, storedPath: __, at: ___, ...rest } = g
    const record = { ...rest, lever, ...(instructionsFile ? { instructionsFile } : {}) }
    return { status: 'imported', record, source, value, ...(instructionsInCopy !== undefined ? { instructionsInCopy } : {}) }
  }

  /**
   * Receives a backup into the library. The manifest must be an object of `version` 1. Each item is checked on its own
   * (see `check`); the ones that pass are recorded and copied whole, and the others are listed with their status. Then
   * the router is ensured in each AI that got items, and `profiles.json` is written only where there is none. With
   * `simulate`, nothing changes and the statuses are the same. An error outside the items (the key orders) puts back
   * everything it received.
   */
  const importLibrary = (input: LibraryImport, options: ImportOptions = {}): ImportResult => lib.operation(() => importNow(input, options))

  function importNow(input: LibraryImport, { simulate = false, noRouter = false }: ImportOptions): ImportResult {
    const parsed = backupManifestFromDisk(input?.manifest)
    if (!parsed || typeof input.folder !== 'string' || !input.folder) throw new FileError(t().err.backupManifest)
    // A simulation too: an unreadable local manifest would make the plan say `imported` where the real run stops.
    lib.check()
    const items: ImportedItem[] = []
    for (const o of parsed.opaque) items.push({ id: isObj(o) && typeof o.id === 'string' ? o.id : '', ai: isObj(o) && typeof o.ai === 'string' ? o.ai : '', status: 'refused', error: t().err.importUnknown })
    // What is already here, read once: the local library's items, then each item this backup brings.
    const known: Known[] = lib.read().stored.flatMap((x) => (x.storedPath ? [{ ai: x.ai, lever: x.lever, copy: x.storedPath }] : []))
    const got = new Set<Ai>()
    const jsonFiles = new Set<string>()
    const byId = (a: StoredItem, b: StoredItem) => a.id.localeCompare(b.id) || String(a.ai).localeCompare(String(b.ai))
    for (const g of [...parsed.stored].sort(byId)) {
      const c = check(g, input.folder, known)
      const item = { id: g.id, ai: g.ai, ...(typeof g.storedPath === 'string' ? { from: g.storedPath } : {}) }
      if (c.status !== 'imported') {
        items.push({ ...item, status: c.status, ...(c.error ? { error: c.error } : {}) })
        continue
      }
      const here: Known = { ai: g.ai, lever: c.record.lever, copy: c.source }
      if (simulate) {
        known.push(here)
        items.push({ ...item, status: 'imported' })
        continue
      }
      try {
        const done = lib.importItem(c.record, c.source, { value: c.value, ...(c.instructionsInCopy !== undefined ? { instructionsInCopy: c.instructionsInCopy } : {}) })
        known.push(here)
        items.push({ ...item, status: 'imported', path: done.storedPath!, storedRef: storedRef(done) })
        got.add(g.ai)
        if (done.lever.mode === 'json') jsonFiles.add(done.lever.file)
      } catch (e) {
        items.push({ ...item, status: 'failed', error: (e as Error).message })
      }
    }
    // The key order of each configuration object that got servers, when this computer does not have one.
    if (jsonFiles.size) {
      const orders: Record<string, string[]> = {}
      for (const [k, v] of Object.entries(parsed.orders)) {
        const at = k.lastIndexOf('#')
        const file = at > 0 ? fromPortable(k.slice(0, at)) : null
        const own = file ? [...jsonFiles].find((f) => samePath(f, file)) : undefined
        if (own) orders[own + k.slice(at)] = v
      }
      if (Object.keys(orders).length) lib.addOrders(orders)
    }
    // The items are already in the library: a profiles.json that cannot be read or written is reported, not thrown.
    // Before the router: the backup's `router: false` counts.
    let profiles: ImportResult['profiles']
    let profilesError: string | undefined
    try {
      profiles = receiveProfiles(input.profiles, simulate)
    } catch (e) {
      profiles = 'failed'
      profilesError = (e as Error).message
    }
    const router: string[] = []
    let routerError: string | undefined
    if (!simulate && !noRouter) {
      for (const ai of AIS.filter((x) => got.has(x))) {
        try {
          router.push(...ctx.ensureRouter(ai))
        } catch (e) {
          routerError = [routerError, (e as Error).message].filter(Boolean).join(' ')
        }
      }
    }
    return { items, profiles, ...(profilesError ? { profilesError } : {}), router, ...(routerError ? { routerError } : {}), simulated: simulate }
  }

  /** The backup's profiles.json goes in only where there is none, as it is, and only if it reads as a JSON object. */
  function receiveProfiles(text: string | null | undefined, simulate: boolean): ImportResult['profiles'] {
    if (typeof text !== 'string') return 'none'
    if (readTextStrict(ctx.profilesFile) !== null) return 'kept'
    let parsed: unknown
    try {
      parsed = JSON.parse(text.replace(/^﻿/, ''))
    } catch {
      return 'invalid'
    }
    if (!isObj(parsed)) return 'invalid'
    if (!simulate) writeText(ctx.profilesFile, text, { expected: null })
    return 'written'
  }

  return { exportLibrary, importLibrary }
}
