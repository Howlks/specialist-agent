// Deleting a file or a whole folder, checking afterwards that it is gone.
// On Windows, Node 24's fs.rmSync does not delete a path with a non-ASCII letter (C:\Users\João) and reports no error,
// not even without `force`. So after rmSync the path is checked: if it still exists, it goes item by item, with
// unlink and rmdir, which work on that path.
import { chmodSync, lstatSync, readdirSync, rmdirSync, rmSync, unlinkSync, type Stats } from 'node:fs'
import { join } from 'node:path'

const code = (e: unknown) => (e as NodeJS.ErrnoException).code

function stat(p: string): Stats | null {
  try {
    return lstatSync(p)
  } catch (e) {
    if (code(e) === 'ENOENT' || code(e) === 'ENOTDIR') return null
    throw e
  }
}

/** Deletes item by item. A link or junction goes as a link: what is on the other side stays. */
function removeItem(p: string): void {
  const st = stat(p)
  if (!st) return
  if (st.isDirectory()) {
    for (const n of readdirSync(p)) removeItem(join(p, n))
    rmdirSync(p)
    return
  }
  try {
    unlinkSync(p)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    // A junction or folder link on Windows: it goes as an empty folder, without entering it.
    if (st.isSymbolicLink()) return rmdirSync(p)
    // A read-only file on Windows.
    if (code(e) === 'EPERM' || code(e) === 'EACCES') {
      chmodSync(p, 0o666)
      return unlinkSync(p)
    }
    throw e
  }
}

/**
 * Deletes the file or the whole folder, like `rmSync(p, { recursive: true, force: true })`: a path that does not exist
 * is not an error, and a link goes as a link. Unlike it, it checks that the path is gone; an error that prevents
 * deleting (a file in use) goes up. `rm` changes only in tests, to simulate the rmSync that does not delete.
 */
export function remove(p: string, { rm = rmSync }: { rm?: typeof rmSync } = {}): void {
  rm(p, { recursive: true, force: true })
  if (stat(p)) removeItem(p)
}
