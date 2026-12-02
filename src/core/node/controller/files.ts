// Controller files: JSON and text written atomically and durably, moving without deleting and listing folders.
import { chmodSync, closeSync, copyFileSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { t } from '../../texts.ts'
import { copyTree, fsyncFolder } from './copy.ts'
import { remove } from './remove.ts'

export function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

const stripBom = (s: string) => s.replace(/^﻿/, '')

export function readJson<T>(file: string, fallback: T): T {
  const s = readText(file)
  if (s === null) return fallback
  try {
    return JSON.parse(stripBom(s)) as T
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
  const s = text === undefined ? readTextStrict(file) : text
  if (s === null) return {}
  let data: unknown
  try {
    data = JSON.parse(stripBom(s))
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
 * that the file still has the text that was read (`ChangedMeanwhileError` if not).
 */
export function writeText(file: string, text: string, { mode, expected }: WriteOptions = {}): void {
  mkdirSync(dirname(file), { recursive: true })
  cleanTemporaries(file)
  const tmp = `${file}.${process.pid}.sa-tmp`
  const m = mode ?? modeOf(file)
  try {
    // The mode holds from creation: a file with a secret is never open to others, not even for an instant.
    const fd = openSync(tmp, 'w', m !== null && withMode ? m : 0o666)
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

/** The files that already got their .sa-bak copy in the current operation. */
export type OperationBackups = Set<string>

/**
 * Writes another tool's configuration file. On the file's first write in the operation, keeps <file>.sa-bak with the
 * previous content and the same mode, replacing the copy of the previous operation. A file that did not exist has no
 * copy. With `expected` (the text that was read), a file another program rewrote in the meantime is not touched.
 */
export function writeConfig(file: string, text: string, backups: OperationBackups, { expected }: Pick<WriteOptions, 'expected'> = {}): void {
  if (expected !== undefined) checkUnchanged(file, expected)
  if (!backups.has(file)) {
    backups.add(file)
    const mode = modeOf(file)
    if (mode !== null) {
      const bak = file + '.sa-bak'
      copyFileSync(file, bak)
      if (withMode) chmodSync(bak, mode)
    }
  }
  writeText(file, text, { expected })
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
  mkdirSync(dirname(to), { recursive: true })
  const rename = ops.rename ?? renameSync
  try {
    rename(from, to)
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

export const safeName = (s: string) => basename(s).replace(/[^\w.@-]+/g, '_').slice(0, 120) || 'item'
