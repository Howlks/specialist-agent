// Copying a file or a whole folder, without Node's fs.cpSync.
// On Windows, fs.cpSync of Node 22.18 and 24.3 crashes the process (with no error to catch) when the path has a
// non-ASCII letter, as in C:\Users\João. The copy here uses only mkdir, readdir and copyFile, which do not have it.
import { chmodSync, closeSync, copyFileSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readlinkSync, statSync, symlinkSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

function targetIsDirectory(link: string): boolean {
  try {
    return statSync(link).isDirectory()
  } catch {
    return false
  }
}

/**
 * Recreates the link `from` at `to`, with the same target, without following it. On Windows, a link to a folder
 * becomes a junction when the target is absolute (a junction needs no administrator rights). A relative target first
 * tries a folder link, which keeps the relative path; without the right, it becomes a junction to the same place as
 * seen from the copy.
 */
function copyLink(from: string, to: string): void {
  const target = readlinkSync(from)
  mkdirSync(dirname(to), { recursive: true })
  if (process.platform !== 'win32') return symlinkSync(target, to)
  if (!targetIsDirectory(from)) return symlinkSync(target, to, 'file')
  if (isAbsolute(target)) return symlinkSync(target, to, 'junction')
  try {
    symlinkSync(target, to, 'dir')
  } catch {
    symlinkSync(resolve(dirname(to), target), to, 'junction')
  }
}

const code = (e: unknown) => (e as NodeJS.ErrnoException).code

function fsyncBy(path: string, flags: string): void {
  const fd = openSync(path, flags)
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/**
 * Sends the file's content to the disk (`fsync`). On Windows `fsync` only works through a write descriptor: a
 * read-only file loses the attribute during the `fsync` and gets it back right after.
 */
export function fsyncFile(file: string): void {
  if (process.platform !== 'win32') return fsyncBy(file, 'r')
  try {
    return fsyncBy(file, 'r+')
  } catch (e) {
    if (code(e) !== 'EPERM' && code(e) !== 'EACCES') throw e
  }
  const mode = statSync(file).mode
  chmodSync(file, mode | 0o200)
  try {
    fsyncBy(file, 'r+')
  } finally {
    chmodSync(file, mode)
  }
}

/**
 * Sends the folder's list of names to the disk (the files created in it and the renames). Only on Mac and Linux:
 * Windows does not fsync a folder. A file system that does not fsync folders (EINVAL, ENOTSUP, EISDIR, EPERM) goes
 * without.
 */
export function fsyncFolder(dir: string): void {
  if (process.platform === 'win32') return
  try {
    fsyncBy(dir, 'r')
  } catch (e) {
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(code(e) || '')) throw e
  }
}

export interface CopyOptions {
  /** Sends each copied file and each created folder to the disk (`fsync`) before going on. */
  fsync?: boolean
}

/**
 * Copies `from` to `to`: a file, a folder with everything inside, or a link (which goes as a link, without following
 * it). `to` must not exist when `from` is a file or a link; a folder that already exists gets the content on top. An
 * error in the middle goes up and leaves what was already copied: the caller decides whether to delete it.
 */
export function copyTree(from: string, to: string, options: CopyOptions = {}): void {
  const st = lstatSync(from)
  if (st.isSymbolicLink()) return copyLink(from, to)
  if (!st.isDirectory()) {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    if (options.fsync) fsyncFile(to)
    return
  }
  mkdirSync(to, { recursive: true })
  for (const d of readdirSync(from)) copyTree(join(from, d), join(to, d), options)
  if (options.fsync) fsyncFolder(to)
}
