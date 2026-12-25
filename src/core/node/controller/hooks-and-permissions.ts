// Claude Code hooks and permission rules on disk: the settings files (managed policy, user, and the project and local
// settings of the project folders the caller passes), the plugins' hook files and the `hooks` of skill and subagent
// front matter. Reading changes nothing. `stashSetting` takes one user, project or local entry out of its settings file
// and `restoreSetting` puts it back, byte for byte when the file did not change in between.
import { createHash } from 'node:crypto'
import { join, relative, resolve, sep } from 'node:path'
import type { OS } from '../../types.ts'
import {
  type EntrySource,
  type HookEntry,
  type HooksAndPermissions,
  type PermissionList,
  type PermissionRule,
  type SettingsSource,
  hooksFrom,
  permissionsFrom,
  shortHash,
} from '../../controller/hooks-and-permissions.ts'
import { type JsonNode, jsonSpans, nodeAt, textChange, undoTextChange, withoutChild } from '../../controller/json-edit.ts'
import { frontmatterText, frontmatterYaml } from '../../controller/yaml.ts'
import { itemId } from '../../controller/types.ts'
import { t } from '../../texts.ts'
import type { Environment } from './adapter.ts'
import { claudePaths, claudePluginRecords } from './claude.ts'
import { FileError, listFiles, listFolders, readConfigJson, readTextStrict, writeConfig, writeText } from './files.ts'
import { jsonLike } from './library.ts'
import { type StashedSetting, type SettingsStash, SETTINGS_STASH_VERSION, settingsStashFromDisk, settingsStashToDisk } from './store-format.ts'
import { transaction } from './transaction.ts'

/** The stash of hooks and permission rules taken out of their files, inside ~/.specialist-agent. Shared with the manager. */
export const SETTINGS_STASH_FILE = 'saved-settings.json'

/** Where Claude Code reads the managed policy on each system. */
export function managedSettingsPaths(os: OS): string[] {
  if (os === 'mac') return ['/Library/Application Support/ClaudeCode/managed-settings.json']
  if (os === 'win') return ['C:\\Program Files\\ClaudeCode\\managed-settings.json', 'C:\\ProgramData\\ClaudeCode\\managed-settings.json']
  return ['/etc/claude-code/managed-settings.json']
}

export interface HooksReadOptions {
  /** The project folders whose `.claude/settings.json` and `.claude/settings.local.json` are read (none by default). */
  projects?: readonly string[]
  /** Replaces the managed policy files (tests, or another place). */
  managedSettings?: readonly string[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

/** A settings or hook file: missing, unreadable (with the reason) or its JSON object and text. */
type Read = { state: 'missing' } | { state: 'unreadable'; error: string } | { state: 'ok'; data: Obj; text: string }

function readSettingsFile(file: string): Read {
  try {
    const text = readTextStrict(file)
    if (text === null) return { state: 'missing' }
    return { state: 'ok', data: readConfigJson(file, text), text }
  } catch (e) {
    return { state: 'unreadable', error: errorText(e) }
  }
}

/** The settings files Claude Code reads, with their source, in the order it applies them. */
function settingsFiles(env: Environment, { projects = [], managedSettings }: HooksReadOptions): (EntrySource & { source: SettingsSource })[] {
  const out: (EntrySource & { source: SettingsSource })[] = (managedSettings ?? managedSettingsPaths(env.os)).map((file) => ({ source: 'managed' as const, file }))
  out.push({ source: 'user', file: claudePaths(env).settings })
  for (const project of projects) {
    out.push({ source: 'project', file: join(project, '.claude', 'settings.json'), project })
    out.push({ source: 'local', file: join(project, '.claude', 'settings.local.json'), project })
  }
  return out
}

/** A path inside the plugin folder (`./hooks/x.json`, `${CLAUDE_PLUGIN_ROOT}/x.json`), or null when it leaves it. */
function insidePlugin(root: string, p: string): string | null {
  const full = resolve(root, p.replace(/\$\{CLAUDE_PLUGIN_ROOT\}[\\/]?/g, ''))
  const rel = relative(resolve(root), full)
  return rel && !rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-z]:/i.test(rel) ? full : null
}

/** The `.md` files with front matter that may declare hooks: skills (`<dir>/<name>/SKILL.md`) and subagents (`<dir>/**.md`). */
function frontmatterFiles(skills: string, agents: string): { kind: 'skill' | 'agent'; file: string; name: string }[] {
  const out: { kind: 'skill' | 'agent'; file: string; name: string }[] = []
  for (const folder of listFolders(skills)) out.push({ kind: 'skill', file: join(skills, folder, 'SKILL.md'), name: folder })
  for (const file of listFiles(agents, '.md')) out.push({ kind: 'agent', file, name: relative(agents, file).replace(/\\/g, '/').replace(/\.md$/i, '').replace(/\//g, ':') })
  return out
}

/**
 * Reads, without changing anything, every Claude Code hook and permission rule with where it comes from. A file that
 * exists and cannot be read goes to `unreadable`, and nothing of it is read.
 */
export function readHooksAndPermissions(env: Environment, op: HooksReadOptions = {}): HooksAndPermissions {
  const projects = [...new Set((op.projects || []).map((p) => resolve(p)))]
  const result: HooksAndPermissions = { hooks: [], permissions: [], modes: [], unreadable: [] }
  const unreadable = (file: string, error: string) => result.unreadable.push({ file, error })
  // disableAllHooks and allowManagedHooksOnly, per file.
  let managedOnly = false
  let allOff = false
  const offIn = new Set<string>()

  for (const from of settingsFiles(env, { ...op, projects })) {
    const r = readSettingsFile(from.file)
    if (r.state === 'missing') continue
    if (r.state === 'unreadable') {
      unreadable(from.file, r.error)
      continue
    }
    result.hooks.push(...hooksFrom(r.data.hooks, from))
    const { rules, mode } = permissionsFrom(r.data, from)
    result.permissions.push(...rules)
    if (mode) result.modes.push(mode)
    if (r.data.disableAllHooks === true) {
      if (from.source === 'managed') allOff = true
      else if (from.source === 'user') offIn.add('*')
      else offIn.add(from.project!)
    }
    if (from.source === 'managed' && r.data.allowManagedHooksOnly === true) managedOnly = true
  }

  // Plugins: the user's, then those of each project passed. A plugin hook runs only while its plugin is on.
  const plugins = new Map<string, { id: string; root: string; enabled: boolean; project?: string }>()
  for (const r of claudePluginRecords({ ...env, project: null })) plugins.set(`${r.id}\n${r.root}`, { id: r.id, root: r.root, enabled: r.enabled })
  for (const project of projects) {
    for (const r of claudePluginRecords({ ...env, project })) {
      if (!r.user && !plugins.has(`${r.id}\n${r.root}`)) plugins.set(`${r.id}\n${r.root}`, { id: r.id, root: r.root, enabled: r.enabled, project })
    }
  }
  for (const pl of plugins.values()) {
    const from = { source: 'plugin' as const, item: pl.id, enabled: pl.enabled, ...(pl.project ? { project: pl.project } : {}) }
    const hookFile = (file: string) => {
      const r = readSettingsFile(file)
      if (r.state === 'unreadable') unreadable(file, r.error)
      else if (r.state === 'ok') result.hooks.push(...hooksFrom(r.data.hooks, { ...from, file }))
    }
    hookFile(join(pl.root, 'hooks', 'hooks.json'))
    const manifestFile = join(pl.root, '.claude-plugin', 'plugin.json')
    const manifest = readSettingsFile(manifestFile)
    if (manifest.state === 'unreadable') unreadable(manifestFile, manifest.error)
    else if (manifest.state === 'ok') {
      const declared = manifest.data.hooks
      const list = Array.isArray(declared) ? declared : declared === undefined ? [] : [declared]
      list.forEach((h, i) => {
        if (isObj(h)) result.hooks.push(...hooksFrom(h, { ...from, file: manifestFile }, Array.isArray(declared) ? ['hooks', i] : ['hooks']))
        else if (typeof h === 'string') {
          const file = insidePlugin(pl.root, h)
          if (file && file !== join(pl.root, 'hooks', 'hooks.json')) hookFile(file)
        }
      })
    }
    // The plugin's skills and subagents: they go off with the plugin.
    for (const f of frontmatterFiles(join(pl.root, 'skills'), join(pl.root, 'agents'))) frontmatterHooks(f.file, { ...from, source: f.kind })
  }

  // Skills and subagents of the user and of each project passed: they go off by turning the item off.
  const p = claudePaths(env)
  const places: { skills: string; agents: string; project?: string }[] = [{ skills: p.skills, agents: p.agents }, ...projects.map((project) => ({ skills: join(project, '.claude', 'skills'), agents: join(project, '.claude', 'agents'), project }))]
  for (const place of places) {
    const scope = place.project ? 'project' : 'user'
    for (const f of frontmatterFiles(place.skills, place.agents)) {
      frontmatterHooks(f.file, { source: f.kind, item: itemId('claude', f.kind, f.name, scope), ...(place.project ? { project: place.project } : {}) })
    }
  }

  function frontmatterHooks(file: string, from: Omit<EntrySource, 'file'>): void {
    let text: string | null
    try {
      text = readTextStrict(file)
    } catch (e) {
      unreadable(file, errorText(e))
      return
    }
    if (text === null || !/^\uFEFF?---/.test(text)) return
    const fields = frontmatterYaml(text)
    if (isObj(fields) && fields.hooks !== undefined) result.hooks.push(...hooksFrom(fields.hooks, { ...from, file }))
    // A top-level `hooks` key the YAML subset did not read: the file is listed, so no hook hides that way.
    else if (/^hooks[ \t]*:/m.test(frontmatterText(text) ?? '')) unreadable(file, ERR().frontmatterHooksUnread(file))
  }

  // disableAllHooks in the managed policy: every hook off; in the user's settings: every hook that is not managed; in a
  // project's settings: that project's hooks that are not managed. allowManagedHooksOnly: only the managed ones run.
  for (const h of result.hooks) {
    if (allOff || (h.source !== 'managed' && (managedOnly || offIn.has('*') || (h.project !== undefined && offIn.has(h.project))))) h.enabled = false
  }
  return result
}

// --- stash and restore

const ERR = () => t().err

/** The stash in ~/.specialist-agent: missing is empty; unreadable or of another version stops (it is never rewritten). */
function readStash(file: string): SettingsStash {
  const text = readTextStrict(file)
  if (text === null) return { version: SETTINGS_STASH_VERSION, stashed: [] }
  const stash = settingsStashFromDisk(readConfigJson(file, text))
  if (!stash) throw new FileError(ERR().stashOtherVersion(file))
  return stash
}

const writeStash = (file: string, stash: SettingsStash) => writeText(file, JSON.stringify(settingsStashToDisk(stash), null, 2) + '\n', { ownerOnly: true })

/** What a stash or a restore did. */
export interface SettingResult {
  id: string
  kind: 'hook' | 'permission'
  file: string
  /** restore: the file got back exactly the text it had before the stash. */
  exact?: boolean
  /** restore: the entry was already there again, so it was not added twice. */
  exists?: boolean
}

/**
 * The `.sa-bak` copy only for the user's settings. A project or local settings file gets none: the copy would sit in the
 * project folder, outside its ignore entry (`settings.local.json` is the git-ignored personal file and may hold a token),
 * where `git add .` could commit it. The stash note already keeps the text that left and the exact undo.
 */
const backupsFor = (source: string, file: string): Set<string> => new Set(source === 'user' ? [] : [file])

/** The index of the member with that key (the last one, as JSON.parse keeps it). */
const memberIndex = (n: JsonNode, key: string) => (n.kind === 'object' ? n.members.map((m) => m.key).lastIndexOf(key) : -1)

/**
 * Takes one user, project or local hook handler or permission rule out of its settings file (see the controller doc,
 * "Hooks and permissions"). The note goes to the stash first; the file is written only if it still has the text read. If
 * one of the two cannot be written, both stay as they were.
 */
export function stashSetting(env: Environment, stashFile: string, id: string, op: HooksReadOptions & { now?: () => Date } = {}): SettingResult {
  return transaction(() => stashNow(env, stashFile, id, op))
}

function stashNow(env: Environment, stashFile: string, id: string, op: HooksReadOptions & { now?: () => Date }): SettingResult {
  const all = readHooksAndPermissions(env, op)
  const entry: HookEntry | PermissionRule | undefined = [...all.hooks, ...all.permissions].find((e) => e.id === id)
  if (!entry) {
    // The entry's file could not be read: say so (with its path) instead of "not found".
    const bad = all.unreadable.find((u) => id.includes(`:${shortHash(u.file)}:`))
    if (bad) throw new FileError(bad.error)
    throw new FileError(ERR().settingNotFound(id))
  }
  if (!entry.stashable || (entry.source !== 'user' && entry.source !== 'project' && entry.source !== 'local')) throw new FileError(ERR().settingNotStashable(id))
  const file = entry.file
  const before = readTextStrict(file)
  if (before === null) throw new FileError(ERR().settingNotFound(id))
  const data = readConfigJson(file, before)
  const kind: 'hook' | 'permission' = 'event' in entry ? 'hook' : 'permission'
  // The text read now must still hold the same entry at the same place (another program may have written meanwhile).
  const from = { source: entry.source, file, ...(entry.project ? { project: entry.project } : {}) }
  const again = kind === 'hook' ? hooksFrom(data.hooks, from) : permissionsFrom(data, from).rules
  if (!again.some((e) => e.id === id)) throw new FileError(ERR().settingNotFound(id))
  const root = jsonSpans(before)
  let after: string
  let group: Obj | undefined
  let wholeGroup = false
  const at = (path: readonly (string | number)[]) => {
    const n = nodeAt(root, path)
    if (!n) throw new FileError(ERR().settingNotFound(id))
    return n
  }
  if (kind === 'hook') {
    const [, event, gi, , hi] = entry.path as [string, string, number, string, number]
    const groupValue = ((data.hooks as Obj)[event] as unknown[])[gi] as Obj
    group = Object.fromEntries(Object.entries(groupValue).filter(([k]) => k !== 'hooks'))
    const handlers = at(['hooks', event, gi, 'hooks'])
    const groups = at(['hooks', event])
    if (handlers.kind === 'array' && handlers.items.length > 1) after = withoutChild(before, handlers, hi)
    else if (groups.kind === 'array' && groups.items.length > 1) {
      wholeGroup = true
      after = withoutChild(before, groups, gi)
    } else {
      wholeGroup = true
      const hooks = at(['hooks'])
      after = withoutChild(before, hooks, memberIndex(hooks, event))
    }
  } else {
    const [, list, i] = entry.path as [string, PermissionList, number]
    after = withoutChild(before, at(['permissions', list]), i)
  }
  JSON.parse(after.replace(/^\uFEFF/, ''))
  const value = JSON.stringify(valueAt(data, entry.path))
  const change = textChange(before, after)
  const note: StashedSetting = {
    id,
    kind,
    source: entry.source,
    file,
    ...(entry.project ? { project: entry.project } : {}),
    path: entry.path,
    value,
    ...(group ? { group } : {}),
    ...(wholeGroup ? { wholeGroup } : {}),
    change,
    afterHash: sha256(after),
    at: (op.now || (() => new Date()))().toISOString(),
  }
  const stash = readStash(stashFile)
  writeStash(stashFile, { ...stash, stashed: [...stash.stashed, note] })
  writeConfig(file, after, backupsFor(entry.source, file), { expected: before })
  return { id, kind, file }
}

function valueAt(data: unknown, path: readonly (string | number)[]): unknown {
  let v: unknown = data
  for (const k of path) v = Array.isArray(v) ? v[k as number] : isObj(v) ? v[k as string] : undefined
  return v
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const groupKeys = (g: Obj) => Object.fromEntries(Object.entries(g).filter(([k]) => k !== 'hooks'))

/** The entry put back into the parsed settings; false when it is already there. */
function putBack(data: Obj, note: StashedSetting): boolean {
  const value = JSON.parse(note.value) as unknown
  if (note.kind === 'permission') {
    const [, list, i] = note.path as [string, string, number]
    const perms = isObj(data.permissions) ? data.permissions : (data.permissions = {})
    const rules = Array.isArray(perms[list]) ? (perms[list] as unknown[]) : (perms[list] = [])
    if (rules.some((r) => same(r, value))) return false
    rules.splice(Math.min(i, rules.length), 0, value)
    return true
  }
  const [, event, gi, , hi] = note.path as [string, string, number, string, number]
  const hooks = isObj(data.hooks) ? data.hooks : (data.hooks = {})
  const groups = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : (hooks[event] = [])
  const keys = note.group || {}
  const matching = groups.map((g, n) => ({ g, n })).filter(({ g }) => isObj(g) && Array.isArray(g.hooks) && same(groupKeys(g), keys))
  if (matching.some(({ g }) => ((g as Obj).hooks as unknown[]).some((h) => same(h, value)))) return false
  const target = note.wholeGroup ? undefined : (matching.find(({ n }) => n === gi) || matching[0])?.g
  if (target) {
    const list = (target as Obj).hooks as unknown[]
    list.splice(Math.min(hi, list.length), 0, value)
  } else groups.splice(Math.min(gi, groups.length), 0, { ...keys, hooks: [value] })
  return true
}

/**
 * Puts a stashed entry back. The file still as the stash left it gets its old text back, byte for byte; otherwise the
 * entry goes back to its place and the file keeps its layout. A missing or unreadable file stops, and the entry stays
 * stashed. The note goes after the write; if it cannot go, the file goes back too.
 */
export function restoreSetting(stashFile: string, id: string): SettingResult {
  return transaction(() => restoreNow(stashFile, id))
}

function restoreNow(stashFile: string, id: string): SettingResult {
  const stash = readStash(stashFile)
  const note = [...stash.stashed].reverse().find((s) => s.id === id)
  if (!note) throw new FileError(ERR().settingNotStashed(id))
  const text = readTextStrict(note.file)
  if (text === null) throw new FileError(ERR().settingFileMissing(note.file))
  let exact = false
  let exists = false
  const backups = backupsFor(note.source, note.file)
  const back = sha256(text) === note.afterHash ? undoTextChange(text, note.change) : null
  if (back !== null) {
    exact = true
    writeConfig(note.file, back, backups, { expected: text })
  } else {
    const data = readConfigJson(note.file, text)
    if (putBack(data, note)) writeConfig(note.file, jsonLike(text, data), backups, { expected: text })
    else exists = true
  }
  const now = readStash(stashFile)
  const i = now.stashed.map((s) => s.id).lastIndexOf(id)
  writeStash(stashFile, { ...now, stashed: now.stashed.filter((_, n) => n !== i) })
  return { id, kind: note.kind, file: note.file, ...(exact ? { exact } : {}), ...(exists ? { exists } : {}) }
}

/** An entry stashed now, without its text (a hook command may carry a secret). */
export type StashedSettingInfo = Omit<StashedSetting, 'value' | 'change' | 'group' | 'extra'>

/** The entries stashed now, oldest first (a note this version cannot read is not listed, and stays in the file). */
export function stashedSettings(stashFile: string): StashedSettingInfo[] {
  return readStash(stashFile).stashed.map(({ value: _v, change: _c, group: _g, extra: _e, ...rest }) => rest)
}
