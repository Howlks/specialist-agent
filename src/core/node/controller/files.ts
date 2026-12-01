// Controller files: JSON and text written atomically, moving without deleting and listing folders.
import { chmodSync, copyFileSync, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { t } from '../../texts.ts'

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
 * in the error: rewriting from a default would erase the person's configuration.
 */
export function readConfigJson(file: string): Record<string, unknown> {
  const text = readTextStrict(file)
  if (text === null) return {}
  let data: unknown
  try {
    data = JSON.parse(stripBom(text))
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

/** Writes to a temporary file and renames it: never leaves the file half written. Keeps the file's mode (or uses the one asked). */
export function writeText(file: string, text: string, { mode }: { mode?: number } = {}): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.sa-tmp`
  const m = mode ?? modeOf(file)
  writeFileSync(tmp, text)
  if (m !== null && withMode) chmodSync(tmp, m)
  renameSync(tmp, file)
}

/** The files that already got their .sa-bak copy in the current operation. */
export type OperationBackups = Set<string>

/**
 * Writes another tool's configuration file. On the file's first write in the operation, keeps <file>.sa-bak with the
 * previous content and the same mode, replacing the copy of the previous operation. A file that did not exist has
 * no copy.
 */
export function writeConfig(file: string, text: string, backups: OperationBackups): void {
  if (!backups.has(file)) {
    backups.add(file)
    const mode = modeOf(file)
    if (mode !== null) {
      const bak = file + '.sa-bak'
      copyFileSync(file, bak)
      if (withMode) chmodSync(bak, mode)
    }
  }
  writeText(file, text)
}

export const writeJson = (file: string, data: unknown, options?: { mode?: number }) => writeText(file, JSON.stringify(data, null, 2) + '\n', options)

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

/** Moves a file or folder (a link moves as a link). On another disk, copies and only then removes the source. */
export function move(from: string, to: string): void {
  if (exists(to)) throw new Error(t().err.alreadyExists(to))
  mkdirSync(dirname(to), { recursive: true })
  try {
    renameSync(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    cpSync(from, to, { recursive: true, verbatimSymlinks: true })
    rmSync(from, { recursive: true, force: true })
  }
}

export const safeName = (s: string) => basename(s).replace(/[^\w.@-]+/g, '_').slice(0, 120) || 'item'
