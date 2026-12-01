// Deleting and copying without the fs.rmSync and fs.cpSync defects on Windows paths with non-ASCII letters.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { copyTree } from '../../src/core/node/controller/copy.ts'
import { remove } from '../../src/core/node/controller/remove.ts'

const tmp = () => mkdtempSync(join(tmpdir(), 'sa-remove-copy-'))
/** Node 24.3's rmSync on Windows with an accent in the path: it returns with no error and deletes nothing. */
const rmThatDoesNotDelete = () => undefined

function tree(root: string) {
  mkdirSync(join(root, 'sub', 'deep'), { recursive: true })
  writeFileSync(join(root, 'a.txt'), 'one')
  writeFileSync(join(root, 'sub', 'b.txt'), 'two')
  writeFileSync(join(root, 'sub', 'deep', 'ç.txt'), 'three')
}

describe('remove', () => {
  it('deletes the whole folder on a path with an accent and a space', () => {
    const p = join(tmp(), 'João Sá', 'folder with space')
    tree(p)
    remove(p)
    expect(existsSync(p)).toBe(false)
  })

  it('with the rmSync that does not delete, it deletes item by item, a read-only file included', () => {
    const p = join(tmp(), 'João Sá')
    tree(p)
    chmodSync(join(p, 'sub', 'b.txt'), 0o444)
    remove(p, { rm: rmThatDoesNotDelete })
    expect(existsSync(p)).toBe(false)
  })

  it('with the rmSync that does not delete, it deletes a single file', () => {
    const base = tmp()
    writeFileSync(join(base, 'file.json'), '{}')
    remove(join(base, 'file.json'), { rm: rmThatDoesNotDelete })
    expect(existsSync(join(base, 'file.json'))).toBe(false)
    expect(existsSync(base)).toBe(true)
  })

  it('a path that does not exist is not an error', () => {
    const base = tmp()
    expect(() => remove(join(base, 'missing'))).not.toThrow()
    expect(() => remove(join(base, 'missing'), { rm: rmThatDoesNotDelete })).not.toThrow()
  })

  it('a link to the outside goes as a link: what is on the other side stays', () => {
    const base = tmp()
    const outside = join(base, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'important.txt'), 'stays')
    const p = join(base, 'João')
    tree(p)
    try {
      // A junction on Windows (no administrator needed); a symbolic link on the other systems.
      symlinkSync(outside, join(p, 'sub', 'link'), process.platform === 'win32' ? 'junction' : undefined)
    } catch {
      return // file system without links
    }
    remove(p, { rm: rmThatDoesNotDelete })
    expect(existsSync(p)).toBe(false)
    expect(readFileSync(join(outside, 'important.txt'), 'utf8')).toBe('stays')
  })
})

describe('copyTree', () => {
  // On Windows, with Node 22.18 or 24.3, fs.cpSync crashes the process on this path: with it, this test does not even end.
  it('copies the whole folder on a path with an accent and a space', () => {
    const base = join(tmp(), 'João Sá')
    const from = join(base, 'source')
    tree(from)
    const to = join(base, 'target with space')
    copyTree(from, to)
    expect(readFileSync(join(to, 'a.txt'), 'utf8')).toBe('one')
    expect(readFileSync(join(to, 'sub', 'b.txt'), 'utf8')).toBe('two')
    expect(readFileSync(join(to, 'sub', 'deep', 'ç.txt'), 'utf8')).toBe('three')
    // The source stays as it was.
    expect(readFileSync(join(from, 'sub', 'deep', 'ç.txt'), 'utf8')).toBe('three')
  })

  it('copies a single file, creating the target folder', () => {
    const base = tmp()
    writeFileSync(join(base, 'LICENSE'), 'MIT')
    copyTree(join(base, 'LICENSE'), join(base, 'new', 'folder', 'LICENSE'))
    expect(readFileSync(join(base, 'new', 'folder', 'LICENSE'), 'utf8')).toBe('MIT')
  })

  it('a target folder that already exists gets the content on top and keeps what only it had', () => {
    const base = tmp()
    mkdirSync(join(base, 'from'))
    mkdirSync(join(base, 'to'))
    writeFileSync(join(base, 'from', 'a.txt'), 'new')
    writeFileSync(join(base, 'to', 'a.txt'), 'old')
    writeFileSync(join(base, 'to', 'only-here.txt'), 'stays')
    copyTree(join(base, 'from'), join(base, 'to'))
    expect(readFileSync(join(base, 'to', 'a.txt'), 'utf8')).toBe('new')
    expect(readFileSync(join(base, 'to', 'only-here.txt'), 'utf8')).toBe('stays')
  })

  it('a link to a folder goes as a link, without copying what is on the other side', () => {
    const base = tmp()
    const target = join(base, 'target')
    mkdirSync(target)
    writeFileSync(join(target, 'inside.txt'), 'x')
    const from = join(base, 'from')
    mkdirSync(from)
    try {
      symlinkSync(target, join(from, 'link'), process.platform === 'win32' ? 'junction' : undefined)
    } catch {
      return // file system without links
    }
    copyTree(from, join(base, 'to'))
    const copy = join(base, 'to', 'link')
    expect(lstatSync(copy).isSymbolicLink()).toBe(true)
    expect(readlinkSync(copy).replace(/[\\/]+$/, '')).toBe(readlinkSync(join(from, 'link')).replace(/[\\/]+$/, ''))
    expect(existsSync(join(copy, 'inside.txt'))).toBe(true)
  })

  it('with fsync, a read-only file is copied and stays read-only', () => {
    const base = tmp()
    const from = join(base, 'from')
    mkdirSync(join(from, 'sub'), { recursive: true })
    writeFileSync(join(from, 'sub', 'locked.txt'), 'x')
    chmodSync(join(from, 'sub', 'locked.txt'), 0o444)
    // On Windows fsync needs a write descriptor: without lifting read-only first, it gives EPERM.
    copyTree(from, join(base, 'to'), { fsync: true })
    const copy = join(base, 'to', 'sub', 'locked.txt')
    expect(readFileSync(copy, 'utf8')).toBe('x')
    expect(statSync(copy).mode & 0o200).toBe(0)
    for (const f of [copy, join(from, 'sub', 'locked.txt')]) chmodSync(f, 0o644)
  })

  it('a source that does not exist is an error and creates no target', () => {
    const base = tmp()
    expect(() => copyTree(join(base, 'missing'), join(base, 'to'))).toThrow(/ENOENT/)
    expect(existsSync(join(base, 'to'))).toBe(false)
  })
})
