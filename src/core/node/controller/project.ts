// The disk side of the project manifest: specialist.json in the project folder, where a catalog item installed into a
// folder lives, and the commit of a git folder read from its files (fast, without running git).
import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Catalog, CatalogItem } from '../../types.ts'
import { PROJECT_MANIFEST_FILE, parseProjectManifest } from '../../controller/project-manifest.ts'
import type { ContextItem } from '../../controller/types.ts'
import type { InstalledFolder } from '../../controller/project-manifest.ts'
import { exists, isDirectory, readText } from './files.ts'

/** The manager terminal's base folder, inside the user's home: where `repo` items are cloned. */
export const BASE_FOLDER = 'SpecialistAgent'

const COMMIT = /^[0-9a-f]{40}$/i

const readTrimmed = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return null
  }
}

/** The git folder of a work folder: `.git` itself, or the one a `.git` file points to (`gitdir:`). Null without one. */
function gitDirOf(folder: string): string | null {
  const dotGit = join(folder, '.git')
  try {
    if (statSync(dotGit).isDirectory()) return dotGit
  } catch {
    return null
  }
  const m = /gitdir:\s*(.+)/.exec(readTrimmed(dotGit) || '')
  // A submodule writes a relative path; a linked worktree and --separate-git-dir, an absolute one.
  return m ? resolve(folder, m[1]!.trim()) : null
}

/**
 * The commit a folder's checkout is at (40 lowercase hex), read from the files: a detached `HEAD`, or the branch it
 * points to, loose or in `packed-refs` (in a linked worktree, from the common git folder). Null when there is no git
 * folder or nothing reads as a full commit.
 */
export function gitHead(folder: string): string | null {
  const gitDir = gitDirOf(folder)
  if (!gitDir) return null
  const head = readTrimmed(join(gitDir, 'HEAD'))
  if (!head) return null
  if (COMMIT.test(head)) return head.toLowerCase()
  const ref = /^ref:\s*(\S+)$/.exec(head)?.[1]
  if (!ref) return null
  const common = readTrimmed(join(gitDir, 'commondir'))
  const dirs = common ? [gitDir, resolve(gitDir, common)] : [gitDir]
  for (const dir of dirs) {
    const loose = readTrimmed(join(dir, ...ref.split('/')))
    if (loose && COMMIT.test(loose)) return loose.toLowerCase()
  }
  for (const dir of dirs) {
    const packed = readTrimmed(join(dir, 'packed-refs'))
    const line = packed?.split(/\r?\n/).find((l) => l.endsWith(` ${ref}`))
    const sha = line?.split(' ')[0]
    if (sha && COMMIT.test(sha)) return sha.toLowerCase()
  }
  return null
}

export interface ProjectFolders {
  home: string
  /** Where `repo` items are cloned; defaults to `<home>/SpecialistAgent`. */
  baseFolder?: string
  /** Claude Code's skills folder, where `skilldir` items are cloned; defaults to `<home>/.claude/skills`. */
  claudeSkills?: string
}

/**
 * The folder a catalog item is installed into: `repo` in the base folder, `skilldir` in Claude Code's skills folder
 * (where the manager's install plan clones them). Null for any other item, or one without a plain folder name.
 */
export function projectFolder(item: CatalogItem, folders: ProjectFolders): string | null {
  const dir = item.i?.dir
  if (typeof dir !== 'string' || !dir || dir.includes('..') || /[\\/]/.test(dir)) return null
  if (item.i.t === 'repo') return join(folders.baseFolder || join(folders.home, BASE_FOLDER), dir)
  if (item.i.t === 'skilldir') return join(folders.claudeSkills || join(folders.home, '.claude', 'skills'), dir)
  return null
}

/** What the comparison needs of an item's folder: whether it is there and its commit. */
export function installedFolder(item: CatalogItem, folders: ProjectFolders): InstalledFolder | null {
  const folder = projectFolder(item, folders)
  if (!folder) return null
  return isDirectory(folder) ? { exists: true, commit: gitHead(folder) } : { exists: exists(folder), commit: null }
}

/** A skill linked to the catalog without a known commit takes its folder's (also one stored in the library). */
export function withFolderCommits(items: readonly ContextItem[]): ContextItem[] {
  return items.map((i) => {
    if (i.commit || !i.catalogId || i.kind !== 'skill' || !isDirectory(i.path)) return i
    const commit = gitHead(i.path)
    return commit ? { ...i, commit } : i
  })
}

/** Reads `<folder>/specialist.json` (see `parseProjectManifest`); a missing file is a problem. */
export function readProjectManifest(folder: string, catalog: Catalog | null | undefined) {
  return parseProjectManifest(readText(join(folder, PROJECT_MANIFEST_FILE)), catalog)
}
