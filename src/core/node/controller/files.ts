// Controller files: JSON and text written atomically and durably, moving without deleting and listing folders.
import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, copyFileSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { parseJsonc } from '../../controller/json-edit.ts'
import { t } from '../../texts.ts'
import { copyTree, fsyncFolder } from './copy.ts'
import { remove } from './remove.ts'
import { record, recording, transaction } from './transaction.ts'

export function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

const stripBom = (s: string) => s.replace(/^﻿/, '')

/** The JSON of a file, comments and trailing commas accepted. Absent, unreadable or invalid: the fallback. Only for reading. */
export function readJson<T>(file: string, fallback: T): T {
  const s = readText(file)
  if (s === null) return fallback
  try {
    return parseJsonc(s) as T
  } catch {
    return fallback
  }
}

/** Error of a file that could not be read or that must not be rewritten. The message names the path. */
export class FileError extends Error {
  userInput = true
  constructor(message: string) {
    super(message)
    this.name = 'FileError'
  }
}

/** The file's text. Absent (ENOENT) counts as null; any other read error stops, with the path in the error. */
export function readTextStrict(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new FileError(t().err.cannotRead(file, code || (e as Error).message))
  }
}

/**
 * The JSON of a configuration file that is about to be rewritten. Absent counts as empty ({}). A read error, JSON that
 * JSON.parse rejects (comments and trailing commas included) and a top level that is not an object stop with the path
 * in the error: rewriting from a default would erase the person's configuration. With `text`, it uses the text
 * already read (null: absent).
 */
export function readConfigJson(file: string, text?: string | null): Record<string, unknown> {
  return configObject(file, text, (s) => JSON.parse(stripBom(s)))
}

/**
 * The same for a file changed in place, one member at a time (`setMember`, `removeMember`): comments and trailing commas
 * are accepted, because the change keeps them. Never re-serialize what it returns over the file.
 */
export function readConfigJsonc(file: string, text?: string | null): Record<string, unknown> {
  return configObject(file, text, parseJsonc)
}

function configObject(file: string, text: string | null | undefined, parse: (s: string) => unknown): Record<string, unknown> {
  const s = text === undefined ? readTextStrict(file) : text
  if (s === null) return {}
  let data: unknown
  try {
    data = parse(s)
  } catch (e) {
    throw new FileError(t().err.invalidJson(file, (e as Error).message))
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new FileError(t().err.jsonNotObject(file))
  return data as Record<string, unknown>
}

const withMode = process.platform !== 'win32'

function modeOf(file: string): number | null {
  try {
    return statSync(file).mode & 0o777
  } catch {
    return null
  }
}

export interface WriteOptions {
  mode?: number
  /** The text the file had when it was read (null: it did not exist). If it is no longer that, nothing is written. */
  expected?: string | null
  /**
   * Only the person reads it (a server configuration may carry a secret): mode 600 and, on Windows, where the mode does
   * nothing, an access list with only their account, set on the empty temporary before the content goes in.
   */
  ownerOnly?: boolean
}

const system32 = (exe: string) => join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', exe)

/** The account that runs this process, read once. */
let account: string | null | undefined

/**
 * The account that runs this process, as `icacls` takes it: its SID (`*S-1-5-...`, from `whoami /user`), which does
 * not depend on how the name or the domain is written; without it, `DOMAIN\user`.
 */
function currentAccount(): string | null {
  if (account !== undefined) return account
  try {
    const out = spawnSync(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 }).stdout || ''
    const sid = /S-1-[0-9-]+/.exec(out)?.[0]
    if (sid) return (account = `*${sid}`)
  } catch {
    // no whoami: the name below
  }
  try {
    const user = userInfo().username
    const domain = process.env.USERDOMAIN
    account = user ? (domain ? `${domain}\\${user}` : user) : null
  } catch {
    account = null
  }
  return account
}

/**
 * Well-known accounts and groups an access list may name besides the person: SYSTEM, Administrators, CREATOR OWNER,
 * OWNER RIGHTS, Users, Power Users, Guests, Authenticated Users, INTERACTIVE, Everyone and the app package groups.
 */
const OTHER_PRINCIPALS = ['S-1-5-18', 'S-1-5-32-544', 'S-1-3-0', 'S-1-3-4', 'S-1-5-32-545', 'S-1-5-32-547', 'S-1-5-32-546', 'S-1-5-11', 'S-1-5-4', 'S-1-1-0', 'S-1-15-2-1', 'S-1-15-2-2']

/**
 * Windows: replaces the access list of a file (or a folder, with `folder`: inherited by everything created in it) with
 * full control for the current account only, with nothing inherited from above. Runs `icacls` from the system folder
 * (never from the PATH). Returns whether it worked; anywhere else, false.
 */
export function restrictToOwner(path: string, { folder = false }: { folder?: boolean } = {}): boolean {
  if (process.platform !== 'win32') return false
  const who = currentAccount()
  if (!who) return false
  try {
    // The entries a new file may get written on itself (not inherited) from the process's default access list, or from
    // a folder that has them, go too: /inheritance:r only takes out the inherited ones.
    const others = OTHER_PRINCIPALS.filter((sid) => `*${sid}` !== who).map((sid) => `*${sid}`)
    const r = spawnSync(system32('icacls.exe'), [path, '/inheritance:r', '/grant:r', `${who}:${folder ? '(OI)(CI)F' : 'F'}`, '/remove:g', ...others], { stdio: 'ignore', windowsHide: true, timeout: 15_000 })
    return r.status === 0
  } catch {
    return false
  }
}

/** The folders this process already made owner-only (path and file index: a folder deleted and created again counts anew). */
const ownerOnlyFolders = new Set<string>()

/**
 * Windows: makes the folder owner-only once per process (one `icacls`, not one per file). Every file created in it then
 * inherits only the person's access, and so do the files already there. Returns whether `icacls` worked.
 */
function ownerOnlyFolder(dir: string): boolean {
  let key: string
  try {
    key = `${dir}|${statSync(dir).ino}`
  } catch {
    return false
  }
  if (ownerOnlyFolders.has(key)) return true
  if (!restrictToOwner(dir, { folder: true })) return false
  ownerOnlyFolders.add(key)
  return true
}

/** A temporary file older than this belongs to a process that died before renaming: a write takes milliseconds. */
const STALE_TEMP_MS = 60_000

/** Deletes a file's orphan temporaries: `<file>.<pid>.sa-tmp` and `<file>.<pid>.tmp` (the name the manager used). */
function cleanTemporaries(file: string): void {
  const dir = dirname(file)
  const base = basename(file) + '.'
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const n of names) {
    if (!n.startsWith(base) || !/^\d+\.(?:sa-)?tmp$/.test(n.slice(base.length))) continue
    try {
      const p = join(dir, n)
      if (Date.now() - statSync(p).mtimeMs > STALE_TEMP_MS) remove(p)
    } catch {
      // in use or already deleted by another process: left for the next write
    }
  }
}

/**
 * Writes to a temporary file, sends it to the disk (fsync) and renames it: the file is never left half written, not
 * even on a power cut. On Mac and Linux the folder goes to the disk after the rename too, so the rename itself
 * survives a power cut. Keeps the file's mode (or uses the one asked). If writing fails, the temporary file goes. A
 * temporary left by a dead process goes on the file's next write. With `expected`, it checks right before the rename
 * that the file still has the text that was read (`ChangedMeanwhileError` if not). With `ownerOnly`, only the person
 * can read it (see `WriteOptions`); on Windows, if `icacls` fails, the file keeps the folder's permissions.
 */
export function writeText(file: string, text: string, options: WriteOptions = {}): void {
  changing(file, Buffer.from(text), options.ownerOnly, () => writeBytes(file, text, options))
}

function writeBytes(file: string, text: string | Buffer, { mode, expected, ownerOnly = false }: WriteOptions = {}): void {
  mkdirSync(dirname(file), { recursive: true })
  cleanTemporaries(file)
  const tmp = `${file}.${process.pid}.sa-tmp`
  const m = ownerOnly ? 0o600 : (mode ?? modeOf(file))
  try {
    let fd: number
    // Windows: the folder is made owner-only once per process, so the temporary is born with only the person's access
    // (and the copies written before get it too). If the folder cannot be changed, the access list goes on the empty
    // temporary, before the secret; the rename keeps it.
    if (ownerOnly && !withMode && !ownerOnlyFolder(dirname(file))) {
      closeSync(openSync(tmp, 'w'))
      restrictToOwner(tmp)
      fd = openSync(tmp, 'r+')
    } else {
      // The mode holds from creation: a file with a secret is never open to others, not even for an instant.
      fd = openSync(tmp, 'w', m !== null && withMode ? m : 0o666)
    }
    try {
      writeFileSync(fd, text)
      // The text goes to the disk before the rename: on a power cut, the new file does not show up empty.
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (m !== null && withMode) chmodSync(tmp, m)
    if (expected !== undefined) checkUnchanged(file, expected)
    renameSync(tmp, file)
  } catch (e) {
    remove(tmp)
    throw e
  }
  try {
    fsyncFolder(dirname(file))
  } catch {
    // The file is already whole under its name: a folder that cannot be flushed does not undo the write.
  }
}

/** The file's bytes; null when it is not there. */
function bytesOf(file: string): Buffer | null {
  try {
    return readFileSync(file)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new FileError(t().err.cannotRead(file, code || (e as Error).message))
  }
}
const sameBytes = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b))

/** The folders above the path that do not exist yet, the deepest first. */
function missingFolders(path: string): string[] {
  const out: string[] = []
  for (let d = dirname(path); !exists(d) && dirname(d) !== d; d = dirname(d)) out.push(d)
  return out
}

/** Deletes the folders a change made, while they are empty. */
function removeEmpty(folders: readonly string[]): void {
  try {
    for (const d of folders) if (exists(d)) rmdirSync(d)
  } catch {
    // Something else is in it: it stays.
  }
}

/**
 * Runs `act`, which leaves `file` with the bytes `after` (null: deleted), noting the way back when a change is open. The
 * way back only replaces what `act` wrote: a file another program wrote to later stays as that program left it.
 */
function changing(file: string, after: Buffer | null, ownerOnly: boolean | undefined, act: () => void, onUndo?: () => void): void {
  if (!recording()) return act()
  const before = bytesOf(file)
  const mode = modeOf(file) ?? undefined
  const folders = missingFolders(file)
  let done = false
  const isBack = () => sameBytes(bytesOf(file), before)
  const undo = () => {
    if (done && !isBack()) {
      const put = () => {
        if (!sameBytes(bytesOf(file), after)) return false
        if (before === null) remove(file)
        else writeBytes(file, before, { mode, ownerOnly })
        return true
      }
      if (!withOwnerLock(file, put)) return false
    }
    removeEmpty(folders)
    onUndo?.()
    return true
  }
  record({ paths: [file], undo, isBack })
  try {
    act()
    done = true
  } catch (e) {
    // A removal may stop with the file already gone.
    done = after === null && !exists(file)
    throw e
  }
}

/** Deletes one file. `ownerOnly`: if the change is undone, the file comes back with only the person's access. */
export function removeFile(file: string, { ownerOnly }: Pick<WriteOptions, 'ownerOnly'> = {}): void {
  changing(file, null, ownerOnly, () => remove(file))
}

/** The files that already got their .sa-bak copy in the current operation. */
export type OperationBackups = Set<string>

/**
 * Writes another tool's configuration file. On the file's first write in the operation, keeps <file>.sa-bak with the
 * previous content and the same mode, replacing the copy of the previous operation. A file that did not exist has no
 * copy. With `expected` (the text that was read), a file another program rewrote in the meantime is not touched. If the
 * file cannot be written, the copy goes back to what it was too.
 */
export function writeConfig(file: string, text: string, backups: OperationBackups, { expected }: Pick<WriteOptions, 'expected'> = {}): void {
  transaction(() =>
    withOwnerLock(file, () => {
      if (expected !== undefined) checkUnchanged(file, expected)
      if (!backups.has(file)) {
        const mode = modeOf(file)
        if (mode !== null) {
          const bak = file + '.sa-bak'
          const copy = () => {
            copyFileSync(file, bak)
            if (withMode) chmodSync(bak, mode)
          }
          changing(bak, bytesOf(file), false, copy, () => void backups.delete(file))
        }
        backups.add(file)
      }
      writeText(file, text, { expected })
    }),
  )
}

/** Claude Code's lock on a file it saves: a `<file>.lock` folder (proper-lockfile), refreshed while held. */
export const OWNER_LOCK_STALE_MS = 10_000
/** How long a write waits for the lock before giving up without writing. */
export const OWNER_LOCK_WAIT_MS = 2_000

/** Files another program saves under a `<file>.lock` folder: Claude Code's `.claude.json`. */
const savedUnderLock = (file: string) => basename(file) === '.claude.json'

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** The file is being saved by its program (Claude Code holds its lock). Nothing was written. */
export class FileBusyError extends FileError {
  constructor(file: string) {
    super(t().err.fileBusy(file))
    this.name = 'FileBusyError'
  }
}

/**
 * Runs `fn` holding the lock the file's own program uses when it saves it (Claude Code: `~/.claude.json.lock`, a folder
 * created with mkdir). Claude Code reads the file, applies its change and writes it while holding that lock, so with it
 * held neither write lands in the middle of the other. A lock younger than 10 seconds is waited for, up to `wait`, then
 * `FileBusyError`; an older one belongs to a process that died and is taken over. Other files run `fn` directly.
 */
export function withOwnerLock<T>(file: string, fn: () => T, { wait = OWNER_LOCK_WAIT_MS }: { wait?: number } = {}): T {
  if (!savedUnderLock(file)) return fn()
  const lock = `${file}.lock`
  const until = Date.now() + wait
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      // The file's folder does not exist yet: no program saves there.
      if (code === 'ENOENT') return fn()
      if (code !== 'EEXIST') throw e
    }
    let age: number | null = null
    try {
      age = Date.now() - statSync(lock).mtimeMs
    } catch {
      // released in the meantime: try again at once
      if (Date.now() >= until) throw new FileBusyError(file)
      continue
    }
    if (age > OWNER_LOCK_STALE_MS) {
      try {
        rmdirSync(lock)
        continue
      } catch {
        // another process took it over first, or it is not empty: wait like a held lock
      }
    }
    if (Date.now() >= until) throw new FileBusyError(file)
    pause(50)
  }
  try {
    return fn()
  } finally {
    try {
      rmdirSync(lock)
    } catch {
      // already gone
    }
  }
}

export const writeJson = (file: string, data: unknown, options?: WriteOptions) => writeText(file, JSON.stringify(data, null, 2) + '\n', options)

/** The file changed between reading and writing: another program wrote to it. Nothing was written. */
export class ChangedMeanwhileError extends FileError {
  constructor(file: string) {
    super(t().err.changedMeanwhile(file))
    this.name = 'ChangedMeanwhileError'
  }
}

/** Stops if the file no longer has the text that was read (`expected`; null: it did not exist). */
export function checkUnchanged(file: string, expected: string | null): void {
  if (readTextStrict(file) !== expected) throw new ChangedMeanwhileError(file)
}

export function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function exists(p: string): boolean {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

/**
 * Whether the path exists, for a decision that must not take an unreadable path as absent (a backup of it would carry
 * nothing). Only ENOENT and ENOTDIR count as absent; any other error (EACCES, EPERM on a folder above) stops with the
 * path in the error.
 */
export function existsStrict(p: string): boolean {
  try {
    lstatSync(p)
    return true
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw new FileError(t().err.cannotRead(p, code || (e as Error).message))
  }
}

/** Folders (and links to folders) inside dir, without the hidden ones. */
export function listFolders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && isDirectory(join(dir, d.name)))))
      .map((d) => d.name)
      .sort()
  } catch {
    return []
  }
}

/** Files with the extension, searching the subfolders (full paths). */
export function listFiles(dir: string, ext: string, recursive = true, level = 0): string[] {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const d of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (d.name.startsWith('.')) continue
    const p = join(dir, d.name)
    if (d.isFile() && extname(d.name).toLowerCase() === ext) out.push(p)
    else if (recursive && level < 4 && (d.isDirectory() || (d.isSymbolicLink() && isDirectory(p)))) out.push(...listFiles(p, ext, true, level + 1))
  }
  return out
}

/** A path that does not exist yet: itself, or with -2, -3... before the extension. */
export function freePath(p: string): string {
  if (!exists(p)) return p
  const ext = extname(p)
  const base = p.slice(0, p.length - ext.length)
  for (let n = 2; ; n++) if (!exists(`${base}-${n}${ext}`)) return `${base}-${n}${ext}`
}

/** The disk operations of `move`. Tests replace them to simulate another disk, a failing copy and a stuck source. */
export interface MoveOps {
  rename?: (from: string, to: string) => void
  copy?: (from: string, to: string) => void
  /** Deletes the source, once the target is complete. */
  removeSource?: (from: string) => void
}

/**
 * The move to another disk happened (the target is complete), but the source did not go entirely: another program
 * uses the folder (a terminal open in it, for example). What could not be deleted is left at `source`, to delete by hand.
 */
export class SourceLeftError extends FileError {
  /** The item is whole at the target: the change is not undone (transaction.ts). */
  readonly settled = true
  readonly source: string
  readonly target: string
  readonly cause: string
  constructor(source: string, target: string, cause: string) {
    super(t().err.sourceLeft(source, target, cause))
    this.name = 'SourceLeftError'
    this.source = source
    this.target = target
    this.cause = cause
  }
}

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM: the process exists, it is just not ours
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Counts this process's copies: each `move` to another disk has its own partial folder. */
let partialCopies = 0

/**
 * Deletes the partial copies (`.<name>.<pid>.<n>.sa-movendo`) a process left when it died in the middle of a `move`
 * to this target. The one of a process that still exists stays: it may be a copy in progress.
 */
function cleanPartialCopies(to: string): void {
  const dir = dirname(to)
  const base = `.${basename(to)}.`
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const n of names) {
    const m = n.startsWith(base) ? /^([1-9]\d*)\.\d+\.sa-movendo$/.exec(n.slice(base.length)) : null
    if (!m || processAlive(Number(m[1]))) continue
    try {
      remove(join(dir, n))
    } catch {
      // in use or already deleted by another process: left for the next attempt
    }
  }
}

/**
 * Moves a file or folder (a link moves as a link). On another disk, it copies to `.<name>.<pid>.<n>.sa-movendo` in
 * the target's folder, renames it to the target and only then removes the source: the target never shows up half
 * done. The partial copy's name belongs to each process (two processes on the same target do not touch each other's
 * copy) and starts with a dot (folder listings do not show it). If the copy fails, the copied part goes and the source
 * stays whole; the leftover of a process that died in the middle goes on the next attempt for the same target. The
 * copy goes to the disk (`fsync`) before the source goes: on a power cut, the item is not empty on both disks. If the
 * source does not go (a folder in use), the move counts and the error is SourceLeftError.
 */
export function move(from: string, to: string, ops: MoveOps = {}): void {
  if (exists(to)) throw new Error(t().err.alreadyExists(to))
  arriving(to, (arrived) => moveNow(from, to, ops, arrived), from)
}

/**
 * Runs `act`, which puts a file or folder at `to` and calls `arrived` once it is whole there, noting the way back: it
 * returns to `from`, or is deleted when it was a copy.
 */
function arriving(to: string, act: (arrived: () => void) => void, from?: string): void {
  let there = false
  const folders = missingFolders(to)
  const isBack = (p: string) => !there || exists(p) === (p === from)
  const undo = () => {
    if (there) {
      if (!exists(to) || (from !== undefined && exists(from))) return false
      if (from === undefined) remove(to)
      else moveNow(to, from, {}, () => undefined)
    }
    removeEmpty(folders)
    return true
  }
  record({ paths: from === undefined ? [to] : [from, to], undo, isBack })
  act(() => void (there = true))
}

function moveNow(from: string, to: string, ops: MoveOps, arrived: () => void): void {
  mkdirSync(dirname(to), { recursive: true })
  const rename = ops.rename ?? renameSync
  try {
    rename(from, to)
    arrived()
    return
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
  }
  cleanPartialCopies(to)
  const partial = join(dirname(to), `.${basename(to)}.${process.pid}.${++partialCopies}.sa-movendo`)
  try {
    if (ops.copy) ops.copy(from, partial)
    else copyTree(from, partial, { fsync: true })
    // Another process may have finished the same move while this one copied: its target is not replaced.
    if (exists(to)) throw new Error(t().err.alreadyExists(to))
    rename(partial, to)
    arrived()
  } catch (e) {
    remove(partial)
    throw e
  }
  try {
    // The rename goes to the disk too before the source goes (on Windows, only the files do).
    fsyncFolder(dirname(to))
    if (ops.removeSource) ops.removeSource(from)
    else remove(from)
  } catch (e) {
    throw new SourceLeftError(from, to, (e as NodeJS.ErrnoException).code || (e as Error).message)
  }
}

/**
 * Copies a file or folder to a target that does not exist, whole or not at all: the copy goes to a hidden
 * `.<name>.<pid>.<n>.sa-movendo` next to the target, to the disk (`fsync`), and is renamed to the target when complete.
 * If the copy fails, the partial copy goes and the error goes up. The source stays as it is.
 */
export function copyWhole(from: string, to: string): void {
  if (exists(to)) throw new Error(t().err.alreadyExists(to))
  arriving(to, (arrived) => copyNow(from, to, arrived))
}

function copyNow(from: string, to: string, arrived: () => void): void {
  mkdirSync(dirname(to), { recursive: true })
  cleanPartialCopies(to)
  const partial = join(dirname(to), `.${basename(to)}.${process.pid}.${++partialCopies}.sa-movendo`)
  try {
    copyTree(from, partial, { fsync: true })
    if (exists(to)) throw new Error(t().err.alreadyExists(to))
    renameSync(partial, to)
    arrived()
  } catch (e) {
    remove(partial)
    throw e
  }
  try {
    fsyncFolder(dirname(to))
  } catch {
    // The copy is already whole under its name: a folder that cannot be flushed does not undo it.
  }
}

export const safeName = (s: string) => basename(s).replace(/[^\w.@-]+/g, '_').slice(0, 120) || 'item'
