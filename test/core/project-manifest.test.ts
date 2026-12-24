// The project manifest (specialist.json): reading and checking the file, the comparison with Claude Code (missing,
// extra, other commit), building it from what is installed, and the commit read from a git folder. Fake homes only.
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  analyzedCommit,
  checkProjectManifest,
  diffProjectManifest,
  needsCommit,
  parseProjectManifest,
  projectEntriesFromItems,
  projectManifestText,
  projectManifestToDisk,
  projectProfile,
  type ProjectManifest,
} from '../../src/core/controller/project-manifest.ts'
import type { ContextItem } from '../../src/core/controller/types.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { gitHead, projectFolder, readProjectManifest } from '../../src/core/node/controller/project.ts'
import { remove } from '../../src/core/node/controller/remove.ts'
import type { Catalog } from '../../src/core/types.ts'
import { makeHome, skill, write } from './fake-home.ts'

const roots: string[] = []
afterAll(() => {
  for (const r of roots) remove(r)
})
afterEach(() => {
  process.env.SPECIALIST_LANG = 'en'
})

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const D = 'd'.repeat(40)

const catalog: Catalog = {
  items: [
    { id: 'emil', kind: 'skill', i: { t: 'skilldir', dir: 'emil-design-eng', url: 'https://github.com/x/emil' }, security: { level: 'ok', commit: A } },
    { id: 'frontend-design', kind: 'plugin', i: { t: 'cmd', c: ['claude plugin install frontend-design@claude-plugins-official'] }, security: { level: 'ok', commit: B.slice(0, 12) } },
    { id: 'blender', kind: 'mcp', i: { t: 'cmd', c: ['claude mcp add --scope user blender -- uvx blender-mcp'] } },
    { id: 'comfy', kind: 'mod', i: { t: 'repo', dir: 'ComfyUI', url: 'https://github.com/x/comfy' } },
    { id: 'danger', kind: 'skill', i: { t: 'skilldir', dir: 'danger' }, security: { level: 'ok', commit: A, reviewed: { level: 'risk' } } },
    { id: 'notes', kind: 'skill', i: { t: 'info', msg: 'Read the notes.' } },
    { id: 'studio', kind: 'app', i: { t: 'one', win: 'winget install studio' } },
    { id: 'caveman', kind: 'skill', i: { t: 'cmd', c: ['npx skills add caveman'] } },
    { id: 'nogit', kind: 'skill', i: { t: 'skilldir', dir: 'nogit-skill' } },
  ],
  packs: [],
}

const json = (v: unknown) => JSON.stringify(v)
const codes = (text: string | null) => parseProjectManifest(text, catalog).problems.map((p) => p.code)

describe('needsCommit: items installed from a repository', () => {
  it('repo, skilldir and claude plugin install need a commit; the rest do not', () => {
    const find = (id: string) => catalog.items.find((m) => m.id === id)!
    expect(['emil', 'frontend-design', 'comfy', 'danger', 'nogit'].map((id) => needsCommit(find(id)))).toEqual([true, true, true, true, true])
    expect(['blender', 'notes', 'caveman'].map((id) => needsCommit(find(id)))).toEqual([false, false, false])
    expect(needsCommit(null)).toBe(false)
  })
})

describe('parseProjectManifest: R7, the format', () => {
  it('reads a valid manifest item by item, with the profile and the budget; an unknown top-level key is ignored', () => {
    const text = '﻿' + json({ version: 1, items: [`emil@${A}`, `frontend-design@${B}`, 'blender', 'notes'], profile: { include: ['caveman'], categories: ['video'] }, budget: { claude: 5000, codex: 1200 }, other: true })
    const r = parseProjectManifest(text, catalog)
    expect(r.problems).toEqual([])
    expect(r.manifest).toEqual<ProjectManifest>({
      version: 1,
      items: [{ id: 'emil', commit: A }, { id: 'frontend-design', commit: B }, { id: 'blender' }, { id: 'notes' }],
      profile: { include: ['caveman'], exclude: [], categories: ['video'] },
      budget: { claude: 5000, codex: 1200 },
    })
    expect(projectManifestToDisk(r.manifest!)).toEqual({
      version: 1,
      items: [`emil@${A}`, `frontend-design@${B}`, 'blender', 'notes'],
      profile: { include: ['caveman'], exclude: [], categories: ['video'] },
      budget: { claude: 5000, codex: 1200 },
    })
  })

  it('without profile and budget, the manifest has neither', () => {
    expect(parseProjectManifest(json({ version: 1, items: [] }), catalog).manifest).toEqual({ version: 1, items: [] })
  })
})

describe('parseProjectManifest: R18, every problem', () => {
  const one = (items: unknown, more: Record<string, unknown> = {}) => codes(json({ version: 1, items, ...more }))
  it('the file: missing, not JSON, not an object', () => {
    expect(codes(null)).toEqual(['missingFile'])
    expect(codes('{ "version": 1,')).toEqual(['notJson'])
    expect(codes('[]')).toEqual(['notObject'])
    expect(parseProjectManifest(null, catalog).problems[0]!.message).toContain('specialist.json')
  })
  it('version other than 1, also a higher one', () => {
    expect(codes(json({ version: 2, items: [] }))).toEqual(['version'])
    expect(codes(json({ items: [] }))).toEqual(['version'])
  })
  it('items that is not a list, and an item that is not text', () => {
    expect(one('emil')).toEqual(['itemsNotList'])
    expect(one([5])).toEqual(['itemNotText'])
  })
  it('an id outside the pattern, repeated, outside the catalog (the message suggests --update), of another kind', () => {
    expect(one(['Emil'])).toEqual(['badId'])
    expect(one(['-x'])).toEqual(['badId'])
    expect(one(['x'.repeat(65)])).toEqual(['badId'])
    expect(one(['blender', 'blender'])).toEqual(['repeated'])
    expect(one(['nope'])).toEqual(['notInCatalog'])
    expect(parseProjectManifest(json({ version: 1, items: ['nope'] }), catalog).problems[0]!.message).toContain('--update')
    expect(codes(json({ version: 1, items: ['blender'] }))).toEqual([])
    expect(parseProjectManifest(json({ version: 1, items: ['blender'] }), null).problems.map((p) => p.code)).toEqual(['notInCatalog'])
    expect(one(['studio'])).toEqual(['otherKind'])
  })
  it('the English messages: the first character of an id, the kind without an article, a known AI', () => {
    process.env.SPECIALIST_LANG = 'en'
    const message = (items: unknown, more: Record<string, unknown> = {}) => parseProjectManifest(json({ version: 1, items, ...more }), catalog).problems[0]!.message
    expect(message(['-x'])).toContain('starting with a lowercase letter or digit')
    expect(message(['studio'])).toBe('"studio" has kind app: "items" takes only skills, plugins, mods and MCP servers.')
    expect(message([], { budget: { chatgpt: 100 } })).toBe('"budget" has "chatgpt", which is not a known AI: use claude, cursor, codex, antigravity, vscode, gemini-cli, windsurf, opencode.')
  })
  it('a skilldir without a commit, a commit with 39 hex or an uppercase letter, an @ on an info item', () => {
    expect(one(['emil'])).toEqual(['commitMissing'])
    expect(one([`emil@${A.slice(1)}`])).toEqual(['badCommit'])
    expect(one([`emil@${A.toUpperCase()}`])).toEqual(['badCommit'])
    expect(one([`frontend-design@${B}x`])).toEqual(['badCommit'])
    expect(one([`notes@${A}`])).toEqual(['commitNotAllowed'])
    expect(one(['blender@'])).toEqual(['commitNotAllowed'])
  })
  it('profile not an object, with an odd key or a list that is not of texts', () => {
    expect(one([], { profile: [] })).toEqual(['profileNotObject'])
    expect(one([], { profile: { include: [], odd: [] } })).toEqual(['profileKey'])
    expect(one([], { profile: { include: [1] } })).toEqual(['profileList'])
    expect(one([], { profile: { categories: 'video' } })).toEqual(['profileList'])
  })
  it('budget not an object, with chatgpt, with 0 or a fraction', () => {
    expect(one([], { budget: 5 })).toEqual(['budgetNotObject'])
    expect(one([], { budget: { chatgpt: 100 } })).toEqual(['budgetKey'])
    expect(one([], { budget: { claude: 0 } })).toEqual(['budgetValue'])
    expect(one([], { budget: { claude: 1.5 } })).toEqual(['budgetValue'])
    expect(one([], { budget: { claude: '100' } })).toEqual(['budgetValue'])
  })
  it('all together, in a single list, with no manifest', () => {
    const r = parseProjectManifest(
      json({ version: 2, items: [5, 'Emil', 'blender', 'blender', 'nope', 'studio', 'emil', `notes@${A}`, `comfy@${A.slice(1)}`], profile: { odd: [] }, budget: { chatgpt: 1, claude: 0 } }),
      catalog,
    )
    expect(r.manifest).toBeNull()
    expect(r.problems.map((p) => p.code)).toEqual(['version', 'itemNotText', 'badId', 'repeated', 'notInCatalog', 'otherKind', 'commitMissing', 'commitNotAllowed', 'badCommit', 'profileKey', 'budgetKey', 'budgetValue'])
    expect(r.problems.find((p) => p.code === 'budgetKey')!.message).toContain('claude, cursor, codex')
  })
  it('the messages exist in Portuguese', () => {
    process.env.SPECIALIST_LANG = 'pt'
    const r = parseProjectManifest(json({ version: 1, items: ['nope', 'emil'] }), catalog)
    expect(r.problems.map((p) => p.message)).toEqual([
      '"nope" não está no catálogo. Se for novo, atualize o catálogo com --update.',
      '"emil" é instalado de um repositório: escreva emil@<commit>, com o commit inteiro (40 caracteres hexadecimais).',
    ])
  })
})

describe('checkProjectManifest: R9, R10 and R21 without reading the machine', () => {
  it('the risk seal and a commit other than the analyzed one are problems; no analyzed commit is a warning', () => {
    const r = checkProjectManifest(json({ version: 1, items: [`danger@${A}`, `frontend-design@${C}`, `comfy@${D}`, `emil@${A}`, 'blender'] }), catalog)
    expect(r.manifest).toBeNull()
    expect(r.problems.map((p) => [p.code, p.item])).toEqual([
      ['risk', 'danger'],
      ['otherCommit', 'frontend-design'],
    ])
    expect(r.problems[1]!.message).toBe(`frontend-design: manifest asks for ccccccc, analyzed bbbbbbb`)
    expect(r.problems[0]!.message).toContain('has the risk seal')
    expect(r.warnings.map((p) => [p.code, p.item])).toEqual([['unanalyzed', 'comfy']])
  })
  it('the problems of the file come first, and the valid items are still checked', () => {
    const r = checkProjectManifest(json({ version: 1, items: ['nope', `danger@${A}`] }), catalog)
    expect(r.problems.map((p) => p.code)).toEqual(['notInCatalog', 'risk'])
    expect(checkProjectManifest(null, catalog).problems.map((p) => p.code)).toEqual(['missingFile'])
  })
  it('with no problem, the manifest comes back', () => {
    const r = checkProjectManifest(json({ version: 1, items: [`emil@${A}`, `frontend-design@${B}`] }), catalog)
    expect(r.problems).toEqual([])
    expect(r.manifest?.items).toEqual([{ id: 'emil', commit: A }, { id: 'frontend-design', commit: B }])
  })
  it('analyzedCommit: the plan notes, in English and Portuguese', () => {
    expect(analyzedCommit({ id: 'emil', commit: A }, catalog)).toEqual({ state: 'match', asked: 'aaaaaaa', analyzed: 'aaaaaaa' })
    expect(analyzedCommit({ id: 'blender' }, catalog)).toEqual({ state: 'none' })
    process.env.SPECIALIST_LANG = 'pt'
    expect(analyzedCommit({ id: 'emil', commit: D }, catalog).note).toBe('manifesto pede ddddddd, analisado aaaaaaa')
    expect(analyzedCommit({ id: 'comfy', commit: D }, catalog)).toEqual({ state: 'unanalyzed', asked: 'ddddddd', note: 'sem commit analisado' })
  })
})

describe('gitHead: the commit read from the files', () => {
  const folder = () => {
    const r = mkdtempSync(join(tmpdir(), 'sa-git-'))
    roots.push(r)
    return r
  }
  it('a detached HEAD, a loose branch, packed-refs, a gitdir file and a linked worktree', () => {
    const detached = folder()
    write(join(detached, '.git', 'HEAD'), `${A.toUpperCase()}\n`)
    expect(gitHead(detached)).toBe(A)

    const loose = folder()
    write(join(loose, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    write(join(loose, '.git', 'refs', 'heads', 'main'), `${B}\n`)
    expect(gitHead(loose)).toBe(B)

    const packed = folder()
    write(join(packed, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    write(join(packed, '.git', 'packed-refs'), `# pack-refs with: peeled fully-peeled sorted\r\n${D} refs/heads/dev\r\n${C} refs/heads/main\r\n`)
    expect(gitHead(packed)).toBe(C)

    const sub = folder()
    write(join(sub, 'modules', 'x', 'HEAD'), `${D}\n`)
    write(join(sub, 'work', '.git'), 'gitdir: ../modules/x\n')
    expect(gitHead(join(sub, 'work'))).toBe(D)

    const wt = folder()
    write(join(wt, 'main', '.git', 'packed-refs'), `${A} refs/heads/feature\n`)
    write(join(wt, 'main', '.git', 'worktrees', 'w', 'HEAD'), 'ref: refs/heads/feature\n')
    write(join(wt, 'main', '.git', 'worktrees', 'w', 'commondir'), '../..\n')
    write(join(wt, 'w', '.git'), `gitdir: ${join(wt, 'main', '.git', 'worktrees', 'w')}\n`)
    expect(gitHead(join(wt, 'w'))).toBe(A)
  })
  it('no git folder, a branch with no commit yet or a short HEAD: null', () => {
    const none = folder()
    expect(gitHead(none)).toBeNull()
    write(join(none, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    expect(gitHead(none)).toBeNull()
    write(join(none, '.git', 'HEAD'), 'abc1234\n')
    expect(gitHead(none)).toBeNull()
    expect(gitHead(join(none, 'missing'))).toBeNull()
  })
})

describe('projectFolder: where a catalog item is installed', () => {
  it('repo in the base folder, skilldir in ~/.claude/skills, nothing else; an odd dir is refused', () => {
    const home = join(tmpdir(), 'h')
    const find = (id: string) => catalog.items.find((m) => m.id === id)!
    expect(projectFolder(find('comfy'), { home })).toBe(join(home, 'SpecialistAgent', 'ComfyUI'))
    expect(projectFolder(find('comfy'), { home, baseFolder: join(home, 'base') })).toBe(join(home, 'base', 'ComfyUI'))
    expect(projectFolder(find('emil'), { home })).toBe(join(home, '.claude', 'skills', 'emil-design-eng'))
    expect(projectFolder(find('emil'), { home, claudeSkills: join(home, 'cfg', 'skills') })).toBe(join(home, 'cfg', 'skills', 'emil-design-eng'))
    expect(projectFolder(find('blender'), { home })).toBeNull()
    expect(projectFolder({ id: 'x', kind: 'mod', i: { t: 'repo', dir: '../x' } }, { home })).toBeNull()
    expect(projectFolder({ id: 'x', kind: 'mod', i: { t: 'repo', dir: 'a/b' } }, { home })).toBeNull()
  })
})

/** A fake home with Claude Code items from the catalog: emil (a git skill folder), a plugin with its commit, caveman and a skill without git. */
function projectHome() {
  const h = makeHome()
  roots.push(h.root)
  const emil = join(h.home, '.claude', 'skills', 'emil-design-eng')
  write(join(emil, 'SKILL.md'), skill('emil-design-eng', 'UI polish and animation decisions.'))
  write(join(emil, '.git', 'HEAD'), `${A}\n`)
  write(join(h.home, '.claude', 'skills', 'nogit-skill', 'SKILL.md'), skill('nogit-skill', 'A skill cloned without its git folder.'))
  const plugins = join(h.home, '.claude', 'plugins', 'installed_plugins.json')
  write(plugins, {
    version: 2,
    plugins: {
      'vid@mkt': [{ scope: 'user', installPath: join(h.cache, 'vid'), version: '1.0.0' }],
      'hooky@mkt': [{ scope: 'user', installPath: join(h.cache, 'hooky'), version: '2.0.0' }],
      'frontend-design@claude-plugins-official': [{ scope: 'user', installPath: join(h.cache, 'fd'), version: '1.0.0', gitCommitSha: C.toUpperCase() }],
    },
  })
  write(join(h.cache, 'fd', '.claude-plugin', 'plugin.json'), { name: 'frontend-design', description: 'Frontend design' })
  write(join(h.cache, 'fd', 'skills', 'fd', 'SKILL.md'), skill('fd', 'Distinctive frontend design.'))
  const ctl = createController({ home: h.home, project: null, env: {}, os: 'linux', catalog })
  return { ...h, emil, ctl }
}

describe('projectStatus: R8, the manifest against Claude Code', () => {
  it('the plugin item carries its gitCommitSha, lowercased', () => {
    const { ctl } = projectHome()
    const fd = ctl.items('claude').find((i) => i.name === 'frontend-design@claude-plugins-official')!
    expect(fd.catalogId).toBe('frontend-design')
    expect(fd.commit).toBe(C)
    expect(ctl.items('claude').find((i) => i.name === 'vid@mkt')!.commit).toBeUndefined()
  })

  it('missing, extra and other commit; the unlinked items only counted', () => {
    const { ctl, home } = projectHome()
    write(join(home, 'SpecialistAgent', 'ComfyUI', '.git', 'HEAD'), 'ref: refs/heads/master\n')
    write(join(home, 'SpecialistAgent', 'ComfyUI', '.git', 'packed-refs'), `${D} refs/heads/master\n`)
    const manifest = parseProjectManifest(json({ version: 1, items: [`emil@${A}`, `frontend-design@${B}`, `comfy@${D}`, 'notes', 'blender', `nogit@${A}`] }), catalog).manifest!
    const diff = ctl.projectStatus(manifest)
    expect(diff.missing).toEqual([{ id: 'notes' }, { id: 'blender' }])
    expect(diff.extra.map((e) => [e.id, e.items.map((i) => i.name)])).toEqual([['caveman', ['caveman']]])
    expect(diff.otherCommit).toEqual([{ id: 'frontend-design', wanted: B, installed: C }])
    expect(diff.unknownCommit).toEqual(['nogit'])
    const unlinked = ctl.items('claude').filter((i) => !i.catalogId && i.kind !== 'instructions')
    expect(unlinked.length).toBeGreaterThan(5)
    expect(diff.unlinked).toBe(unlinked.length)
  })

  it('a repo item whose folder is gone, and a different folder commit', () => {
    const { ctl, emil } = projectHome()
    write(join(emil, '.git', 'HEAD'), `${D}\n`)
    const diff = ctl.projectStatus({ items: [{ id: 'emil', commit: A }, { id: 'comfy', commit: D }] })
    expect(diff.missing).toEqual([{ id: 'comfy', commit: D }])
    expect(diff.otherCommit).toEqual([{ id: 'emil', wanted: A, installed: D }])
  })

  it('an item in the library is not missing, and its commit is still read', () => {
    const { ctl } = projectHome()
    const [r] = ctl.store(['emil-design-eng'], { ai: 'claude' })
    expect(r!.errors).toEqual([])
    const stored = ctl.items('claude').find((i) => i.name === 'emil-design-eng')!
    expect(stored.inLibrary).toBe(true)
    const diff = ctl.projectStatus({ items: [{ id: 'emil', commit: B }] })
    expect(diff.missing).toEqual([])
    expect(diff.otherCommit).toEqual([{ id: 'emil', wanted: B, installed: A }])
  })

  it('the base folder option moves where repo items are looked for', () => {
    const h = projectHome()
    write(join(h.root, 'base', 'ComfyUI', '.git', 'HEAD'), `${D}\n`)
    const ctl = createController({ home: h.home, project: null, env: {}, os: 'linux', catalog, baseFolder: join(h.root, 'base') })
    expect(ctl.projectStatus({ items: [{ id: 'comfy', commit: D }] })).toMatchObject({ missing: [], otherCommit: [], unknownCommit: [] })
  })

  it('with CLAUDE_CONFIG_DIR, a skilldir item is looked for in that skills folder, where the inventory reads', () => {
    const h = projectHome()
    const config = join(h.root, 'claude-config')
    write(join(config, 'skills', 'nogit-skill', '.git', 'HEAD'), `${D}\n`)
    const ctl = createController({ home: h.home, project: null, env: { CLAUDE_CONFIG_DIR: config }, os: 'linux', catalog })
    expect(ctl.projectStatus({ items: [{ id: 'nogit', commit: D }] })).toMatchObject({ missing: [], otherCommit: [], unknownCommit: [] })
    expect(ctl.projectStatus({ items: [{ id: 'emil', commit: A }] }).missing).toEqual([{ id: 'emil', commit: A }])
  })

  it('pure: an empty inventory makes every item missing and nothing extra', () => {
    const diff = diffProjectManifest({ items: [{ id: 'blender' }, { id: 'emil', commit: A }] }, { items: [] }, catalog)
    expect(diff).toEqual({ missing: [{ id: 'blender' }, { id: 'emil', commit: A }], extra: [], otherCommit: [], unknownCommit: [], unlinked: 0 })
  })

  it('pure: the router, the connector and instructions are not counted as unlinked; an app item is never extra', () => {
    const item = (name: string, kind: ContextItem['kind'], catalogId?: string): ContextItem => ({ id: `claude:${kind}:${name}`, ai: 'claude', kind, name, description: '', scope: 'user', path: name, enabled: true, tokens: 1, tags: [], manageable: true, ...(catalogId ? { catalogId } : {}) })
    const diff = diffProjectManifest(
      { items: [] },
      { items: [item('specialist-context-router', 'skill'), item('specialist-context', 'mcp'), item('specialist-context@specialist-context', 'plugin'), item('CLAUDE.md', 'instructions'), item('mine', 'skill'), item('studio', 'skill', 'studio')] },
      catalog,
    )
    expect(diff.unlinked).toBe(1)
    expect(diff.extra).toEqual([])
  })
})

describe('projectEntries and projectManifestText: R24, --write', () => {
  it('the Claude Code items of the catalog, in id order, with the installed commit; an unreadable commit is left out', () => {
    const { ctl } = projectHome()
    expect(ctl.projectEntries()).toEqual({
      entries: [{ id: 'caveman' }, { id: 'emil', commit: A }, { id: 'frontend-design', commit: C }],
      leftOut: ['nogit'],
    })
  })

  it('pure: each id once, also with two linked items', () => {
    const one = (name: string, catalogId: string, commit?: string): ContextItem => ({ id: `claude:skill:${name}`, ai: 'claude', kind: 'skill', name, description: '', scope: 'user', path: name, enabled: true, tokens: 1, tags: [], manageable: true, catalogId, ...(commit ? { commit } : {}) })
    expect(projectEntriesFromItems({ items: [one('b', 'emil'), one('a', 'emil', B), one('c', 'blender'), one('d', 'studio')] }, catalog)).toEqual({ entries: [{ id: 'blender' }, { id: 'emil', commit: B }], leftOut: [] })
  })

  it('a new file has version and items; an existing one keeps profile, budget and every other key, in its order', () => {
    const entries = [{ id: 'blender' }, { id: 'emil', commit: A }]
    expect(JSON.parse(projectManifestText(entries, null))).toEqual({ version: 1, items: ['blender', `emil@${A}`] })
    expect(projectManifestText(entries, null).endsWith('}\n')).toBe(true)
    const previous = json({ note: 'mine', profile: { include: ['x'] }, version: 1, items: ['old'], budget: { claude: 9000 } })
    const text = projectManifestText(entries, previous)
    expect(Object.keys(JSON.parse(text))).toEqual(['note', 'profile', 'version', 'items', 'budget'])
    expect(JSON.parse(text)).toEqual({ note: 'mine', profile: { include: ['x'] }, version: 1, items: ['blender', `emil@${A}`], budget: { claude: 9000 } })
    expect(JSON.parse(projectManifestText(entries, json({ profile: {} })))).toEqual({ version: 1, profile: {}, items: ['blender', `emil@${A}`] })
  })

  it('a previous file that is not a JSON object is not rewritten', () => {
    expect(() => projectManifestText([], '{ not json')).toThrow('specialist.json is not a JSON object')
    expect(() => projectManifestText([], '[]')).toThrow('I did not rewrite it')
  })
})

describe('projectProfile: R23, the manifest profile', () => {
  it('id project, catalogItems from items, the lists of profile; null without profile', () => {
    const m = parseProjectManifest(json({ version: 1, items: ['blender', `emil@${A}`], profile: { include: ['caveman'], exclude: ['vid'], categories: ['3d'] } }), catalog).manifest!
    expect(projectProfile(m)).toEqual({ id: 'project', name: 'Project', description: '', keywords: [], categories: ['3d'], catalogItems: ['blender', 'emil'], include: ['caveman'], exclude: ['vid'] })
    expect(projectProfile({ version: 1, items: [] })).toBeNull()
  })

  it('the controller plans it as a profile object, without writing profiles.json', () => {
    const { ctl } = projectHome()
    const profiles = join(ctl.root, 'profiles.json')
    const before = existsSync(profiles) ? readFileSync(profiles, 'utf8') : null
    const m = parseProjectManifest(json({ version: 1, items: ['caveman'], profile: { categories: [] } }), catalog).manifest!
    const plan = ctl.profilePlan(projectProfile(m)!, 'claude')
    expect(plan.store.some((i) => i.name === 'caveman')).toBe(false)
    expect(plan.store.length).toBeGreaterThan(0)
    expect(existsSync(profiles) ? readFileSync(profiles, 'utf8') : null).toBe(before)
    expect(before).toBeNull()
  })
})

describe('readProjectManifest: the file in a folder', () => {
  it('reads specialist.json from the folder', () => {
    const { project } = projectHome()
    write(join(project, 'specialist.json'), { version: 1, items: ['blender'] })
    expect(readProjectManifest(project, catalog)).toEqual({ manifest: { version: 1, items: [{ id: 'blender' }] }, problems: [] })
  })
})
