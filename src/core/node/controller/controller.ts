// The context controller: joins the adapters of the AIs, the library and the profiles.
// The terminal (context, library, profile) and the MCP connector (find_skills, load_skill, activate_profile) use this.
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve as resolvePath } from 'node:path'
import { currentOS } from '../../hardware.ts'
import type { Catalog, OS } from '../../types.ts'
import { createCatalogLinker } from '../../controller/catalog-link.ts'
import { parseFrontmatter } from '../../controller/frontmatter.ts'
import { DEFAULT_PROFILE_IDS, RESERVED_PROFILE_IDS, cleanTools, confidentProfile, defaultProfiles, findProfile, isProfileId, matches, mergeProfiles, pinMatch, suggestProfile } from '../../controller/profiles.ts'
import { type EnabledSecurity, enabledSecurity, filesThatChange } from '../../controller/explain.ts'
import { createIndex, search } from '../../controller/ranking.ts'
import { SERVER_ARGS, SERVER_NAME } from '../../controller/router.ts'
import { AIS, AI_NAME, KIND_SEGMENT, type Ai, type ContextItem, type ItemKind, type Lever, type PluginPart, type Profile, type ProfileState, type ProfilesConfig, type StoredItem } from '../../controller/types.ts'
import { type Adapter, type Env, type Environment, type McpConfig, isProtected, measurementKey } from './adapter.ts'
import { FileError, exists, freePath, listFiles, readConfigJson, readConfigJsonc, readJson, readText, readTextStrict, safeName, writeJson } from './files.ts'
import { type AutoState, inCooldown, readAutoState, withLock, writeAutoState } from './auto.ts'
import { LIBRARY_FOLDER, LibraryError, createLibrary, samePlace, staysInPlace, storedRef } from './library.ts'
import { claudePaths, createClaudeAdapter } from './claude.ts'
import { codexPaths, createCodexAdapter } from './codex.ts'
import { createCursorAdapter, cursorPaths } from './cursor.ts'
import { TABLE_AIS, createTableAdapter } from './table-adapter.ts'
import { MEASUREMENTS_FILE, type MeasureResult, type MeasureTarget, measureAll, readMeasurements } from './measure.ts'
import { profilesConfigFromDisk, withBudget, withPinned, withProfile, withoutProfile } from './store-format.ts'
import { type ToolFilterChange, type WantedFilter, createToolFilters } from './tool-filters.ts'
import { createBackup } from './backup.ts'
import { installedFolder, withFolderCommits } from './project.ts'
import { type InstalledState, type ProjectManifest, diffProjectManifest, projectEntriesFromItems } from '../../controller/project-manifest.ts'
import { t } from '../../texts.ts'
import type { HooksAndPermissions } from '../../controller/hooks-and-permissions.ts'
import { type SecurityReport, buildSecurityReport } from '../../controller/security-report.ts'
import { SETTINGS_STASH_FILE, readHooksAndPermissions, restoreSetting, stashSetting, stashedSettings } from './hooks-and-permissions.ts'

export { LibraryError }

/** The controller's home folder name, inside the user's home. Shared with the manager's controller. */
export const HOME_FOLDER = '.specialist-agent'
/** The person's profiles file, inside the home folder. Shared with the manager. */
export const PROFILES_FILE = 'profiles.json'
/** Where `removeConnector` keeps the copy of a removed server, inside the home folder. Shared with the manager. */
export const REMOVED_FOLDER = 'removed'

export interface ControllerOptions {
  home?: string
  /** The open project's folder (the cwd). null = only what belongs to the user. */
  project?: string | null
  env?: Env
  os?: OS
  catalog?: Catalog | null
  now?: () => Date
  /** Replaced adapters (tests, or a new AI). */
  adapters?: Partial<Record<Ai, (env: Environment) => Adapter>>
  /** The command name shown in messages (the CLI of whoever uses the library). */
  cli?: string
  /** Where the manager's terminal clones `repo` items (the project manifest looks there); defaults to ~/SpecialistAgent. */
  baseFolder?: string
  /** Replaces the Claude Code managed policy files (`managedSettingsPaths`): tests, or another place. */
  managedSettings?: readonly string[]
}

/** Options of `securityReport`. */
export interface SecurityReportOptions {
  /** The AIs read (default: the present ones). */
  ais?: readonly Ai[]
  /** Project folders whose Claude Code settings are read (none by default). */
  projects?: readonly string[]
  /** The Specialist Agent version shown in the header. */
  version: string
  /** The loaded catalog's date, or null. */
  catalogDate?: string | null
}

export interface Summary {
  ai: Ai
  name: string
  folder: string
  items: ContextItem[]
  /** Tokens that load in every conversation. */
  total: number
  library: { items: number; tokens: number }
  profile: string | null
}

export interface Recommendation {
  ai: Ai
  text: string
  command?: string
  savings: number
}

export interface Change {
  ai: Ai
  enable: ContextItem[]
  store: ContextItem[]
  pinned: ContextItem[]
}

export interface ChangeResult extends Change {
  profile?: string
  errors: { id: string; error: string }[]
  router: string[]
  /** Tokens fewer per conversation (negative = more). */
  savings: number
  /** MCP servers, plugins or agents changed: they only count in a new session. */
  restartNeeded: boolean
  simulated: boolean
  /** The tools of the connectors: only when the profile names some (`Profile.tools`), or a profile that did leaves. */
  toolFilters?: ToolFilterChange
}

/** A connector's tools in one AI (`context --tools`). `tools` is missing when the connector was never measured. */
export interface ConnectorTools {
  ai: Ai
  item: ContextItem
  tools?: { name: string; tokens: number; on: boolean }[]
}

/** What automatic mode did with a profile. Only `applied: true` changed the disk. */
export type AutoResult = { applied: true; result: ChangeResult } | { applied: false; reason: 'off' | 'active' | 'cooldown' | 'busy' | 'failed'; error?: string }

export interface Match {
  id: string
  name: string
  kind: string
  ai: Ai
  summary: string
  enabled: boolean
  score: number
}

export interface StoreOptions {
  ai?: Ai | 'all'
  all?: boolean
  simulate?: boolean
  /** Moves only the items: the router and the connector are neither created nor removed (a window that turns single items on and off). */
  noRouter?: boolean
  /** See `ApprovedOptions`. Only for `unstore`. */
  approved?: readonly string[]
}

/**
 * `approved`: the `storedRef` of every item that may come back, taken from the simulation that was checked (a policy, the
 * person's yes). If the library changed since then and anything else would come back, the change stops with nothing done.
 */
export interface ApprovedOptions {
  approved?: readonly string[]
}

/** Which of the servers with one name `removeConnector` takes out: the file it is in, or its exact place (`ContextItem.lever`). */
export interface RemoveConnectorOptions {
  file?: string
  lever?: Lever
}

/** Options of `measure`. */
export interface MeasureRunOptions {
  /** Also return the servers not started (`skipped`: off, remote, untrusted). */
  listSkipped?: boolean
  /**
   * Also start the servers of the project's own files that the person never approved (Cursor's `.cursor/mcp.json`, the
   * `.codex/config.toml` of a project Codex does not trust). Pass it only after showing their commands and getting a yes.
   */
  trustProject?: boolean
  /** Replaces the real measurement (tests). */
  measure?: NonNullable<Parameters<typeof measureAll>[2]>['measure']
  now?: () => Date
}

/** What an item costs when on, in every conversation. */
const costOf = (i: ContextItem) => i.cost ?? i.tokens
const USER_ERROR = (msg: string) => Object.assign(new Error(msg), { userInput: true })
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const IS_REF = /^stored:[0-9a-f]{16}$/
const baseId = (id: string) => id.replace(/#\d+$/, '')

/** A profile object from a caller: a valid id, and every list as strings. */
function profileObject(p: Profile): Profile {
  if (!p || typeof p !== 'object' || !isProfileId(p.id)) throw USER_ERROR(t().err.invalidProfileId(String((p as Partial<Profile> | null)?.id ?? '')))
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])
  return {
    id: p.id,
    name: typeof p.name === 'string' && p.name ? p.name : p.id,
    description: typeof p.description === 'string' ? p.description : '',
    keywords: list(p.keywords),
    categories: list(p.categories),
    catalogItems: list(p.catalogItems),
    include: list(p.include),
    exclude: list(p.exclude),
    // undefined keeps what profiles.json has; an empty object removes it on save.
    ...(p.tools !== undefined ? { tools: cleanTools(p.tools) ?? {} } : {}),
  }
}

export interface SaveProfileOptions {
  /** Write over a default profile or one of the person's with the same id. Without it, that id is refused. */
  replace?: boolean
}

/** What `explainProfile` returns: it reads only. */
export interface ProfileExplanation {
  profile: Profile
  /** The simulated change: what it enables and stores, the pinned ones and the savings. */
  change: ChangeResult
  /** The files and folders the change touches, then the library folder. */
  files: string[]
  /** The seals of what it enables (what is already on is not counted). */
  security: EnabledSecurity
  /** A catalog was given: without one, every item counts as `none`. */
  catalogLoaded: boolean
}

export function createController(op: ControllerOptions = {}) {
  const home = op.home || homedir()
  const environment: Environment = { home, project: op.project === undefined ? process.cwd() : op.project, env: op.env || process.env, os: op.os || currentOS(process.platform) }
  const cli = op.cli || SERVER_NAME
  const table = Object.fromEntries(TABLE_AIS.map((ai) => [ai, (env: Environment) => createTableAdapter(ai, env)])) as Record<(typeof TABLE_AIS)[number], (env: Environment) => Adapter>
  const factories: Record<Ai, (env: Environment) => Adapter> = { claude: createClaudeAdapter, cursor: createCursorAdapter, codex: createCodexAdapter, ...table, ...op.adapters }
  const adapters = Object.fromEntries(AIS.map((ai) => [ai, factories[ai](environment)])) as Record<Ai, Adapter>
  const root = join(home, HOME_FOLDER)
  const now = op.now || (() => new Date())
  const lib = createLibrary({ root, now })
  const measurementsFile = join(root, MEASUREMENTS_FILE)
  const filters = createToolFilters({ root, environment, lib, now })
  const profilesFile = join(root, PROFILES_FILE)
  const link = createCatalogLinker(op.catalog)

  const present = (): Ai[] => AIS.filter((ai) => adapters[ai].present())
  const profilesConfig = (): ProfilesConfig => profilesConfigFromDisk(readJson<unknown>(profilesFile, {}))
  const profiles = (): Profile[] => mergeProfiles(defaultProfiles(op.catalog), profilesConfig())
  /** A profile by name, or a profile object given as is (one received in a code, not saved yet). */
  const profile = (name: string | Profile): Profile => {
    if (typeof name !== 'string') return profileObject(name)
    const all = profiles()
    const p = findProfile(all, name)
    if (!p) throw USER_ERROR(t().err.unknownProfile(name, all.map((x) => x.id).join(', ')))
    return p
  }

  function tag(item: ContextItem): ContextItem {
    const e = link(item.name) || link(basename(item.path).replace(/\.mdc?$/, ''))
    if (e) {
      item.catalogId = e.id
      item.tags = [...new Set([...item.tags, ...e.cats, ...e.themes])]
    }
    return item
  }

  const fromStored = (g: StoredItem): ContextItem => ({
    id: g.id,
    ai: g.ai,
    kind: g.kind,
    name: g.name,
    description: g.description,
    scope: 'user',
    path: g.storedPath || (g.lever.mode === 'file' ? g.lever.path : g.lever.file),
    enabled: false,
    tokens: 0,
    cost: g.tokens,
    fullTokens: g.fullTokens,
    tags: g.tags,
    manageable: true,
    inLibrary: true,
    storedRef: storedRef(g),
    lever: g.lever,
    instructionsFile: g.instructionsFile,
    catalogId: g.catalogId,
  })

  /** Everything the AI loads, plus what is stored in the library. */
  function items(ai: Ai): ContextItem[] {
    const measurements = readMeasurements(measurementsFile)
    const inv = filters.weigh(ai, adapters[ai], adapters[ai].inventory(measurements), measurements).map(tag)
    const stored = lib.read().stored.filter((g) => g.ai === ai)
    // In place, the item is told by its place in the file; the last record is the one that has its previous value.
    const inPlace = stored.filter((g) => staysInPlace(g.lever))
    for (const it of inv) {
      const g = it.enabled ? undefined : inPlace.findLast((x) => samePlace(x.lever, it.lever))
      if (g) Object.assign(it, { inLibrary: true, storedRef: storedRef(g) })
    }
    const all = [...inv, ...stored.filter((g) => !staysInPlace(g.lever)).map(fromStored)]
    // Every id is of one item only: an entry stored as `x#2` is already taken when a second `x` comes.
    const seen = new Set<string>()
    for (const it of all) {
      const id = it.id
      for (let n = 2; seen.has(it.id); n++) it.id = `${id}#${n}`
      seen.add(it.id)
    }
    return all
  }

  function context(ais: readonly Ai[] = present()): Summary[] {
    const state = lib.read().profiles
    return ais.map((ai) => {
      const list = items(ai).sort((a, b) => b.tokens - a.tokens || costOf(b) - costOf(a) || a.id.localeCompare(b.id))
      const stored = list.filter((i) => i.inLibrary)
      return {
        ai,
        name: AI_NAME[ai],
        folder: adapters[ai].folder,
        items: list,
        total: list.reduce((s, i) => s + (i.enabled ? i.tokens : 0), 0),
        library: { items: stored.length, tokens: stored.reduce((s, i) => s + costOf(i), 0) },
        profile: state[ai]?.active || null,
      }
    })
  }

  /** Where to save: heavy servers outside the active profile, the connector without --compact and tool search. */
  function recommendations(summaries: readonly Summary[]): Recommendation[] {
    const out: Recommendation[] = []
    for (const r of summaries) {
      const active = r.profile ? profiles().find((p) => p.id === r.profile) : null
      for (const i of r.items) {
        if (i.kind !== 'mcp' || !i.enabled || !i.manageable || i.inLibrary || i.tokens < 300) continue
        if (active && matches(active, i)) continue
        out.push({ ai: r.ai, text: t().rec.serverCosts(i.name, i.tokens, !!i.estimated, active?.id), command: `library store ${i.id}`, savings: i.tokens })
      }
      // The server description does not keep the arguments (they may carry secrets): the configuration tells.
      const server = r.items.find((i) => i.kind === 'mcp' && i.name === SERVER_NAME && i.enabled)
      const config = server ? adapters[r.ai].servers().find((c) => c.name === SERVER_NAME)?.config : undefined
      const line = config ? [config.command, ...(config.args || [])].filter(Boolean).join(' ') : ''
      if (server && !/--compact\b/.test(line) && new RegExp(`${SERVER_NAME}\\b.*\\bmcp\\b`).test(line)) out.push({ ai: r.ai, text: t().rec.notCompact, command: undefined, savings: 0 })
      // The same reading as the cost: the environment, or the env of Claude Code's settings.json.
      const toolSearch = r.ai === 'claude' ? (environment.env.ENABLE_TOOL_SEARCH ?? readJson<{ env?: Record<string, string> }>(claudePaths(environment).settings, {}).env?.ENABLE_TOOL_SEARCH) : undefined
      if (r.ai === 'claude' && toolSearch && toolSearch !== 'true' && toolSearch !== '1' && r.items.some((i) => i.kind === 'mcp' && i.enabled)) {
        out.push({ ai: r.ai, text: t().rec.toolSearch(toolSearch), savings: 0 })
      }
    }
    return out.sort((a, b) => b.savings - a.savings)
  }

  const isPinned = (i: ContextItem, pinned: ReadonlySet<string>) => (i.kind === 'plugin' && !!i.hasHooks) || pinMatch(pinned)(i)
  const partsAsItems = (i: ContextItem) => (i.parts || []).map((p) => ({ id: p.id, name: p.name, description: p.description, tags: i.tags }))

  function profilePlan(name: string | Profile, ai: Ai): Change & { profile: Profile } {
    const p = profile(name)
    const pinned = new Set(profilesConfig().pinned)
    const m: Change & { profile: Profile } = { ai, profile: p, enable: [], store: [], pinned: [] }
    for (const i of items(ai)) {
      if (!i.manageable) continue
      const fixed = isPinned(i, pinned)
      const wanted = fixed || matches(p, i) || partsAsItems(i).some((x) => matches(p, x))
      if (fixed && (i.enabled || i.inLibrary)) m.pinned.push(i)
      if (wanted && i.inLibrary) m.enable.push(i)
      // Only stores what costs: a manual skill (cost 0) stays in the person's / menu.
      else if (!wanted && i.enabled && !i.inLibrary && i.tokens > 0) m.store.push(i)
    }
    return m
  }

  /**
   * Makes sure the router (and the connector registration) is in the AI. Returns what it created. With `simulate`, it
   * changes nothing and returns the lines the real run would: the router and connector it would create and the
   * registration it would update.
   */
  function ensureRouter(ai: Ai, { project = false, simulate = false }: { project?: boolean; simulate?: boolean } = {}): string[] {
    if (simulate) return createCurrent(ai, { project, simulate: true })
    return lib.operation(() => createCurrent(ai, { project }))
  }

  /** Creates the current router and connector of the AI, unless profiles.json has `router: false`. With `simulate`, it only reads and returns what it would do. */
  function createCurrent(ai: Ai, { project, simulate = false }: { project: boolean; simulate?: boolean }): string[] {
    if (profilesConfig().router === false) return []
    const plan = adapters[ai].router({ project })
    const created: string[] = []
    if (!plan.alreadyVisible && (simulate ? !exists(plan.file) : lib.create({ ai, lever: { mode: 'file', path: plan.file }, value: plan.text }))) created.push(plan.file)
    if (plan.server && (simulate || lib.create({ ai, lever: plan.server.lever, value: plan.server.value }))) created.push(`${SERVER_NAME} (MCP)`)
    // On Windows, the npx registration the controller created before becomes cmd /c npx.
    else if (environment.os === 'win' && (simulate ? lib.wouldUpdateServer(ai, plan.registration) : lib.updateServer(ai, plan.registration))) created.push(`${SERVER_NAME} (MCP, cmd /c npx)`)
    return created
  }

  /**
   * The router lines of a change. An AI that uses the library (something stored, or an active profile) gets the router and
   * the connector, and they stay when it stops using it. With `router: false` in profiles.json, what was created before
   * leaves ("- path"), and what the person changed stays ("= path").
   */
  function routerAfterChange(ai: Ai): string[] {
    if (profilesConfig().router === false) {
      const { removed, kept } = lib.removeCreated(ai)
      return [...removed.map((x) => `- ${x}`), ...kept.map((x) => `= ${x}`)]
    }
    const man = lib.read()
    return man.profiles[ai] || man.stored.some((g) => g.ai === ai) ? ensureRouter(ai) : []
  }

  /**
   * Moves the items. Each one moves whole or stays as it was, with its error in `errors` (`beforeStore` is part of the
   * item's move); an error outside the items goes up, and the operation puts everything back.
   */
  function execute(m: Change, { simulate = false, profile: profileName, noRouter = false, beforeStore, onMoved, approved }: { simulate?: boolean; profile?: string; noRouter?: boolean; beforeStore?: (i: ContextItem) => void; onMoved?: (i: ContextItem, g: StoredItem) => void } & ApprovedOptions = {}): ChangeResult {
    const errors: ChangeResult['errors'] = []
    const other = approved && m.enable.find((i) => !i.storedRef || !approved.includes(i.storedRef))
    if (other) throw USER_ERROR(t().err.storedChanged(other.name))
    // A manifest that cannot be read: stop before touching any item.
    if (!simulate) lib.check()
    const doneEnable: ContextItem[] = []
    const doneStore: ContextItem[] = []
    const moved: [ContextItem, StoredItem][] = []
    if (!simulate) {
      for (const i of m.enable) {
        try {
          if (!i.storedRef) throw new LibraryError(t().err.notInLibrary)
          const g = lib.entryOf(i.storedRef, i.name)
          lib.unstore(g)
          doneEnable.push(i)
          moved.push([i, g])
        } catch (e) {
          errors.push({ id: i.id, error: errorText(e) })
        }
      }
      for (const i of m.store) {
        try {
          const g = lib.operation(() => {
            beforeStore?.(i)
            return lib.store(i)
          })
          doneStore.push(i)
          moved.push([i, g])
        } catch (e) {
          errors.push({ id: i.id, error: errorText(e) })
        }
      }
      for (const [i, g] of moved) onMoved?.(i, g)
    }
    const enabled = simulate ? m.enable : doneEnable
    const stored = simulate ? m.store : doneStore
    const router = simulate || noRouter ? [] : routerAfterChange(m.ai)
    return {
      ...m,
      enable: enabled,
      store: stored,
      profile: profileName,
      errors,
      router,
      savings: stored.reduce((s, i) => s + i.tokens, 0) - enabled.reduce((s, i) => s + costOf(i), 0),
      restartNeeded: [...enabled, ...stored].some((i) => i.kind === 'mcp' || i.kind === 'plugin' || i.kind === 'agent'),
      simulated: simulate,
    }
  }

  /**
   * What a change does to the tools of the connectors, worked out before anything moves; null when the profile names no
   * tools and no filter is on. `result` gives the change with it, over what was really done: the filters written, and
   * the savings as what the inventory counts before minus after.
   */
  function toolPlan(m: Change, p: Profile | null) {
    const { ai } = m
    if (!p?.tools && !filters.current(ai)) return null
    const all = items(ai)
    const from = filters.reader(ai, adapters[ai], readMeasurements(measurementsFile), lib.read().stored.filter((g) => g.ai === ai), all)
    const onAfter = (r: Change) => {
      const on = new Set(r.enable.map((i) => i.id))
      const off = new Set(r.store.map((i) => i.id))
      return (i: ContextItem) => on.has(i.id) || (i.enabled && !i.inLibrary && !off.has(i.id))
    }
    const { change, wanted } = filters.plan({ ai, profile: p, items: all, isOn: onAfter(m), isPinned: pinMatch(profilesConfig().pinned), from })
    /** `left`: the new filter was not written, and these are the connectors the last one left whole. */
    const result = (r: ChangeResult, written: readonly WantedFilter[], left?: string[]): ChangeResult => {
      const isOn = onAfter(r)
      const keep = new Map(written.map((w) => [w.item.id, w.enabled]))
      const others = r.store.filter((i) => i.kind !== 'mcp').reduce((s, i) => s + i.tokens, 0) - r.enable.filter((i) => i.kind !== 'mcp').reduce((s, i) => s + costOf(i), 0)
      const connectors = all.filter((i) => i.kind === 'mcp').reduce((s, i) => s + (i.enabled && !i.inLibrary ? i.tokens : 0) - (isOn(i) ? from.after(i, keep.get(i.id)) : 0), 0)
      const filtered = change.filtered.filter((x) => keep.has(x.id))
      const released = left ?? change.released
      const file = left && !left.length ? null : change.file
      return { ...r, savings: others + connectors, restartNeeded: r.restartNeeded || filtered.length > 0 || released.length > 0, toolFilters: { ...change, filtered, released, file } }
    }
    return { wanted, result }
  }

  /**
   * Runs a change with the tool filters around it: the last filter leaves first (a file that cannot be read stops here,
   * with nothing changed), then the items move, then the new filter is written. If `run` stops, the operation puts
   * everything back, the last filter too; a new filter that cannot be written is an error of the result, the last one is
   * in `released` and the rest of the change stays.
   */
  function withToolFilters(ai: Ai, tools: ReturnType<typeof toolPlan>, simulate: boolean, run: () => ChangeResult): ChangeResult {
    if (!tools) return run()
    if (simulate) return tools.result(run(), tools.wanted)
    const last = filters.current(ai)?.connectors.map((c) => c.connector) ?? []
    filters.release(ai)
    const done = run()
    const failed = new Set(done.errors.map((e) => e.id))
    const wanted = tools.wanted.filter((w) => !failed.has(w.item.id))
    try {
      filters.write(ai, wanted)
      return tools.result(done, wanted)
    } catch (e) {
      return tools.result({ ...done, errors: [...done.errors, { id: `${ai}:mcp`, error: errorText(e) }] }, [], last)
    }
  }

  function applyProfile(name: string | Profile, ai: Ai, { simulate = false, approved }: { simulate?: boolean } & ApprovedOptions = {}): ChangeResult {
    return lib.operation(() => applyProfileNow(name, ai, simulate, approved))
  }

  /**
   * A profile object applied for real has its id noted as the active profile: that id must not be a reserved word nor
   * name a default or saved profile with other lists (automatic mode and the recommendations would read that one).
   */
  function checkUnsavedId(p: Profile): void {
    if (RESERVED_PROFILE_IDS.includes(p.id)) throw USER_ERROR(t().err.reservedProfileId(p.id))
    const known = profiles().find((x) => x.id === p.id)
    const lists = (x: Profile) => JSON.stringify([x.keywords, x.categories, x.catalogItems, x.include, x.exclude])
    // Without `tools`, an object received from elsewhere says nothing about them.
    const tools = (x: Profile) => JSON.stringify(Object.entries(cleanTools(x.tools) ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)))
    if (known && (lists(known) !== lists(p) || (p.tools !== undefined && tools(known) !== tools(p)))) throw USER_ERROR(t().err.profileExists(p.id))
  }

  function applyProfileNow(name: string | Profile, ai: Ai, simulate: boolean, approved?: readonly string[]): ChangeResult {
    if (!simulate) lib.check()
    const plan = profilePlan(name, ai)
    if (!simulate && typeof name !== 'string') checkUnsavedId(plan.profile)
    return withToolFilters(ai, toolPlan(plan, plan.profile), simulate, () => {
      if (!simulate) {
        const { profiles: states, stored } = lib.read()
        const mine = stored.filter((g) => g.ai === ai)
        const { before, stored: entries } = states[ai] ?? { before: mine.map((g) => g.id), stored: mine.map((g) => ({ ref: storedRef(g), lever: g.lever })) }
        lib.setProfile(ai, { active: plan.profile.id, before, ...(entries ? { stored: entries } : {}), at: now().toISOString() })
      }
      // Read again: with the last filter out, a connector that is stored notes what all of its tools cost.
      return execute(simulate ? plan : profilePlan(name, ai), { simulate, profile: plan.profile.id, approved })
    })
  }

  const autoState = (): AutoState => readAutoState(root)

  /** Turns automatic mode on (confirming is the caller's job). Already on: nothing changes, not even the `since` date. */
  function enableAuto(): AutoState {
    const current = autoState()
    if (current.enabled) return current
    const next = { enabled: true, since: now().toISOString() }
    writeAutoState(root, next)
    return next
  }

  /** Turns automatic mode off. The applied profile stays: `profile --restore` undoes it. */
  function disableAuto(): AutoState {
    const next = { enabled: false }
    writeAutoState(root, next)
    return next
  }

  /**
   * Applies the profile by itself, only with automatic mode on, the same way as the `profile` command (stores what
   * goes out, brings back what comes in, user items only, without touching pinned ones). It does not switch if the
   * profile is already active or if the last switch (or failure) was less than 10 minutes ago. If any item fails, it
   * puts every file back and returns `failed`: it never stays half done nor says it applied. A path that could not be put
   * back is named in `error`.
   * A lock between processes (controller.lock) allows one switch at a time; whoever does not get the lock returns
   * `busy` and does not switch. The checks are redone with the lock held, and controller.json is read again after
   * applying: if the person turned it off in the middle, what was done is undone and nothing is noted over their choice.
   */
  function applyAuto(name: string, ai: Ai): AutoResult {
    const prior = autoState()
    if (!prior.enabled) return { applied: false, reason: 'off' }
    const p = profile(name)
    if (lib.read().profiles[ai]?.active === p.id) return { applied: false, reason: 'active' }
    if (inCooldown(prior, now())) return { applied: false, reason: 'cooldown' }
    const locked = withLock(root, () => lib.operation(() => switchAuto(p, ai)))
    return locked ? locked.done : { applied: false, reason: 'busy' }
  }

  function switchAuto(p: Profile, ai: Ai): AutoResult {
    // With the lock in hand, what another process did until now counts: everything is read again.
    const state = autoState()
    if (!state.enabled) return { applied: false, reason: 'off' }
    if (lib.read().profiles[ai]?.active === p.id) return { applied: false, reason: 'active' }
    if (inCooldown(state, now())) return { applied: false, reason: 'cooldown' }
    // The switch mark goes before touching the folders: if not even that can be written, nothing moves (without a
    // mark, the cooldown would not hold and every message would switch the profile again).
    try {
      writeAutoState(root, { ...state, lastSwitch: now().toISOString() })
    } catch (e) {
      return { applied: false, reason: 'failed', error: errorText(e) }
    }
    let error = ''
    try {
      const result = lib.operation(() => {
        const done = applyProfileNow(p.id, ai, false)
        if (done.errors.length) throw new LibraryError(done.errors.map((e) => `${e.id}: ${e.error}`).join('; '))
        // Turning it off in the middle counts: read the file again and, if the person already turned it off, undo and note nothing.
        if (!autoState().enabled) throw new LibraryError('')
        return done
      })
      return { applied: true, result }
    } catch (e) {
      error = errorText(e).trim()
    }
    const current = autoState()
    if (!current.enabled) return { applied: false, reason: 'off', ...(error ? { error } : {}) }
    try {
      // A switch that did not count: put back the previous switch date and note the failure. If not even that writes, the previous mark stays and the cooldown holds.
      writeAutoState(root, { ...current, lastSwitch: state.lastSwitch, lastFailure: now().toISOString() })
    } catch {
      // no way to note the failure: the profile was already undone
    }
    return { applied: false, reason: 'failed', error }
  }

  /** Goes back to the state before the first profile. */
  function restore(ai: Ai, { simulate = false, approved }: { simulate?: boolean } & ApprovedOptions = {}): ChangeResult | null {
    return lib.operation(() => restoreNow(ai, simulate, approved))
  }

  /**
   * The items that were stored before the first profile. By the entry itself; one that came back and was stored again is a
   * new entry, told by its place, as an item that is on is. A state without that list (another version wrote it) has only
   * the ids: a repeated id then counts for each of them, so what may have been stored by hand stays stored.
   */
  function storedBefore(state: ProfileState, list: readonly ContextItem[]): (i: ContextItem) => boolean {
    if (!state.stored) {
      const ids = new Set(state.before)
      return (i) => ids.has(i.id) || ids.has(baseId(i.id))
    }
    const was = new Set<ContextItem>()
    const gone = state.stored.filter((x) => {
      const i = list.find((y) => y.storedRef === x.ref)
      if (i) was.add(i)
      return !i
    })
    for (const x of gone) {
      const i = list.find((y) => !was.has(y) && samePlace(y.lever, x.lever))
      if (i) was.add(i)
    }
    return (i) => was.has(i)
  }

  function restoreNow(ai: Ai, simulate: boolean, approved?: readonly string[]): ChangeResult | null {
    if (!simulate) lib.check()
    const state = lib.read().profiles[ai]
    const m: Change = { ai, enable: [], store: [], pinned: [] }
    if (!state) {
      // No profile, but its tool filter is still there (another program took the profile out): only the filter leaves.
      const tools = toolPlan(m, null)
      return tools && withToolFilters(ai, tools, simulate, () => ({ ...m, errors: [], router: [], savings: 0, restartNeeded: false, simulated: simulate }))
    }
    const change = (): Change => {
      const m: Change = { ai, enable: [], store: [], pinned: [] }
      const list = items(ai)
      const was = storedBefore(state, list)
      for (const i of list) {
        if (i.inLibrary && !was(i)) m.enable.push(i)
        else if (!i.inLibrary && i.enabled && i.manageable && was(i)) m.store.push(i)
      }
      return m
    }
    return withToolFilters(ai, toolPlan(change(), null), simulate, () => {
      if (!simulate) lib.setProfile(ai, null)
      return execute(change(), { simulate, approved })
    })
  }

  /** The items a target (whole id, name or end of the id) points to. */
  function candidates(target: string, list: readonly ContextItem[]): ContextItem[] {
    const a = String(target).trim().toLowerCase()
    // A `storedRef` names one entry of the library, whatever its id is now.
    if (IS_REF.test(a)) return list.filter((i) => i.storedRef === a)
    const exact = list.filter((i) => i.id.toLowerCase() === a)
    return exact.length ? exact : list.filter((i) => i.name.toLowerCase() === a || i.id.toLowerCase().endsWith(':' + a))
  }
  const NOT_FOUND = (target: string) => USER_ERROR(IS_REF.test(target.trim().toLowerCase()) ? t().err.storedChanged(target) : t().err.notFound(target, cli))
  const AMBIGUOUS = (target: string, found: readonly ContextItem[]) => USER_ERROR(t().err.ambiguous(target, found.map((i) => i.id).sort().join(', ')))

  function resolve(targets: readonly string[], list: readonly ContextItem[]): ContextItem[] {
    return targets.map((target) => {
      const found = candidates(target, list)
      if (found.length === 1) return found[0]!
      throw found.length ? AMBIGUOUS(target, found) : NOT_FOUND(target)
    })
  }

  /** The tools of the connector a name points to (the whole id, the name or the end of the id) in each AI that has it. Reads only. */
  function connectorTools(name: string, ais: readonly Ai[] = present()): ConnectorTools[] {
    const found = ais.flatMap((ai) => {
      const hits = candidates(name, items(ai).filter((i) => i.kind === 'mcp'))
      if (hits.length > 1) throw AMBIGUOUS(name, hits)
      return hits.map((item): ConnectorTools => ({ ai, item, ...(item.costPerTool ? { tools: Object.entries(item.costPerTool).map(([tool, tokens]) => ({ name: tool, tokens, on: !!item.enabledTools?.includes(tool) })) } : {}) }))
    })
    if (!found.length) throw NOT_FOUND(name)
    return found
  }

  const aisOf = (ai?: Ai | 'all') => (!ai || ai === 'all' ? present() : [ai])

  /** Stores items (by id or name) in the library. With all, stores everything it can, except the pinned ones. */
  function store(targets: readonly string[], options: StoreOptions = {}): ChangeResult[] {
    return lib.operation(() => storeNow(targets, options))
  }

  function storeNow(targets: readonly string[], { ai, all = false, simulate = false, noRouter = false }: StoreOptions): ChangeResult[] {
    const pinned = new Set(profilesConfig().pinned)
    const can = new Map(aisOf(ai).map((x) => [x, items(x).filter((i) => i.manageable && i.enabled && !i.inLibrary)] as const))
    // Every target is checked before anything changes.
    const chosen = all || !targets.length ? null : resolveAcross(targets, can, ai)
    return [...can].flatMap(([x, list]) => {
      const picked = all ? list.filter((i) => !isPinned(i, pinned) && i.tokens > 0) : chosen?.get(x) || []
      if (!picked.length) return []
      // A connector leaves the last filter together with its move: one that cannot be stored keeps the filter it had.
      const beforeStore = (i: ContextItem) => {
        if (i.kind === 'mcp') filters.releaseStored(x, [i])
      }
      return [execute({ ai: x, enable: [], store: picked, pinned: [] }, { simulate, noRouter, beforeStore, onMoved: (i, g) => lib.updateBefore(x, i.id, true, g) })]
    })
  }

  /**
   * Resolves the targets of every AI before changing anything. With --ai of one AI, each target must exist in it.
   * Without --ai (or with all), each target counts where it exists: not existing in any present AI, or being ambiguous
   * inside one of them, is an error, and nothing changes, not even the other targets.
   */
  function resolveAcross(targets: readonly string[], byAi: ReadonlyMap<Ai, readonly ContextItem[]>, asked?: Ai | 'all'): Map<Ai, ContextItem[]> {
    const out = new Map<Ai, ContextItem[]>([...byAi.keys()].map((ai) => [ai, []]))
    if (asked && asked !== 'all') {
      for (const [ai, list] of byAi) out.set(ai, resolve(targets, list))
      return out
    }
    for (const target of targets) {
      const a = String(target).trim().toLowerCase()
      const ofOneAi = AIS.some((x) => a.startsWith(x + ':'))
      let foundCount = 0
      for (const [ai, list] of byAi) {
        if (ofOneAi && !a.startsWith(ai + ':')) continue
        const found = candidates(a, list)
        if (found.length > 1) throw AMBIGUOUS(target, found)
        if (found.length === 1 && !out.get(ai)!.includes(found[0]!)) out.get(ai)!.push(found[0]!)
        foundCount += found.length
      }
      if (!foundCount) throw NOT_FOUND(target)
    }
    return out
  }

  /** Puts stored items (by id or name) back where they were. With all, everything. */
  function unstore(targets: readonly string[], options: StoreOptions = {}): ChangeResult[] {
    return lib.operation(() => unstoreNow(targets, options))
  }

  function unstoreNow(targets: readonly string[], { ai, all = false, simulate = false, noRouter = false, approved }: StoreOptions): ChangeResult[] {
    const storedByAi = new Map(aisOf(ai).map((x) => [x, items(x).filter((i) => i.inLibrary)] as const))
    const chosen = all || !targets.length ? null : resolveAcross(targets, storedByAi, ai)
    return [...storedByAi].flatMap(([x, stored]) => {
      const picked = all ? stored : chosen?.get(x) || []
      if (!picked.length) return []
      const onMoved = (i: ContextItem, g: StoredItem) => {
        lib.updateBefore(x, i.id, false, g)
        if (baseId(i.id) !== i.id) lib.updateBefore(x, baseId(i.id), false)
      }
      return [execute({ ai: x, enable: picked, store: [], pinned: [] }, { simulate, noRouter, onMoved, approved })]
    })
  }

  /** The items that best fit the task. By default only the ones not loaded (the AI already sees the rest). */
  function find(task: string, { ai, limit = 5, all = false }: { ai: Ai; limit?: number; all?: boolean }) {
    type Doc = { id: string; name: string; description: string; tags: string[]; kind: string; enabled: boolean }
    const docs: Doc[] = []
    for (const i of items(ai)) {
      // A project server waiting for approval is the person's decision in Claude Code, not something to load.
      if (isProtected(i.kind, i.name) || i.kind === 'instructions' || i.pendingApproval) continue
      const out = !i.enabled || !!i.inLibrary
      if (all || out) docs.push({ id: i.id, name: i.name, description: i.description, tags: i.tags, kind: i.kind, enabled: !out })
      if (i.kind === 'plugin' && (all || out)) for (const p of i.parts || []) docs.push({ id: p.id, name: p.name, description: p.description, tags: i.tags, kind: p.kind, enabled: !out })
    }
    const found: Match[] = search(createIndex(docs), task, { limit: Math.min(10, Math.max(1, limit)) }).map(({ doc, score }) => ({
      id: doc.id,
      name: doc.name,
      kind: doc.kind,
      ai,
      summary: doc.description.length > 160 ? doc.description.slice(0, 157) + '...' : doc.description,
      enabled: doc.enabled,
      score,
    }))
    const p = suggestProfile(profiles(), task)
    return { items: found, profile: p ? { id: p.id, name: p.name } : null }
  }

  function findPart(id: string, list: readonly ContextItem[]): { part: PluginPart; plugin: ContextItem } | null {
    for (const i of list) for (const part of i.parts || []) if (part.id.toLowerCase() === id) return { part, plugin: i }
    return null
  }

  /** Where the person turns on a plugin or server that is off outside the library (in the AI's own settings). */
  function howToEnableOff(item: ContextItem): string {
    const x = t().mcp.enableOff
    if (item.kind === 'plugin') return x.plugin(item.name)
    if (item.ai === 'claude') return x.claude(item.name)
    return item.ai === 'codex' ? x.codex(item.name, item.path) : item.ai === 'cursor' ? x.cursor(item.name) : x.other(item.name, AI_NAME[item.ai], item.path)
  }

  /** An item's instructions, on demand. */
  function load(id: string, { ai }: { ai: Ai }): Record<string, unknown> {
    const target = String(id || '').trim().toLowerCase()
    const list = items(ai)
    const part = findPart(target, list)
    const item = part ? null : list.find((i) => i.id.toLowerCase() === target) || list.find((i) => i.name.toLowerCase() === target)
    if (!part && !item) return { error: t().mcp.notFoundLoad(id) }
    if (item && (item.kind === 'mcp' || item.kind === 'plugin') && !part) {
      return {
        id: item.id,
        name: item.name,
        kind: item.kind,
        enabled: item.enabled && !item.inLibrary,
        ...(item.parts?.length ? { parts: item.parts.map((p) => ({ id: p.id, name: p.name, kind: p.kind })) } : {}),
        howToEnable: item.inLibrary ? t().mcp.howToEnable(item.id, cli, autoState().enabled) : item.enabled ? null : howToEnableOff(item),
      }
    }
    const file = part ? part.part.file : item!.instructionsFile
    const text = file ? readText(file) : null
    if (text === null) return { error: t().mcp.cannotReadInstructions(id) }
    const { body } = parseFrontmatter(text)
    const kind = part ? part.part.kind : item!.kind
    const folder = kind === 'skill' ? dirname(file!) : null
    const files = folder ? listAll(folder).filter((f) => f !== file).slice(0, 40).map((f) => relative(folder, f).replace(/\\/g, '/')) : []
    const LIMIT = 60000
    return {
      id: part ? part.part.id : item!.id,
      name: part ? part.part.name : item!.name,
      kind,
      instructions: body.length > LIMIT ? body.slice(0, LIMIT) + '\n[...]' : body.trim(),
      ...(folder ? { folder, files } : {}),
      ...(kind === 'agent' ? { note: autoState().enabled ? t().mcp.agentNote : t().mcp.agentNoteManual } : {}),
    }
  }

  function listAll(folder: string): string[] {
    const exts = ['.md', '.txt', '.py', '.js', '.mjs', '.ts', '.sh', '.ps1', '.json', '.yaml', '.yml', '.html', '.css', '.csv']
    return exts.flatMap((e) => listFiles(folder, e)).sort()
  }

  /**
   * Rewrites the pinned list of profiles.json, keeping every other key. The file is the person's: one that cannot be
   * read (bad JSON, not an object, a read error) stops with the path in the error and stays as it is.
   */
  function changePinned(ids: readonly string[], pin: boolean): string[] {
    return editProfiles((raw) => {
      const set = new Set(profilesConfigFromDisk(raw).pinned)
      for (const id of ids) pin ? set.add(id) : set.delete(id)
      return { data: withPinned(raw, [...set]), result: [...set] }
    })
  }

  /**
   * Every change of profiles.json: reads it strictly (an unreadable file stops with its path and stays as it is), lets
   * `fn` build the new content from it, and writes only if the file still has the text that was read (another program,
   * such as the manager's window, may have written to it in between). `data: null` writes nothing.
   */
  function editProfiles<T>(fn: (raw: Record<string, unknown>) => { data: Record<string, unknown> | null; result: T }): T {
    const text = readTextStrict(profilesFile)
    const { data, result } = fn(readConfigJson(profilesFile, text))
    if (data) writeJson(profilesFile, data, { expected: text })
    return result
  }

  const isObject = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)

  /**
   * Takes the person's entry of the profile out of profiles.json: a profile of their own disappears (`removed`), a changed
   * default goes back to the default (`reset`). Refuses an invalid id, an unchanged default, an unknown id and a profile
   * active in some AI. The file stays as it is when it cannot be read.
   */
  function deleteProfile(id: string): { file: string; result: 'removed' | 'reset' } {
    if (!isProfileId(id)) throw USER_ERROR(t().err.invalidProfileId(String(id)))
    lib.check()
    const state = lib.read().profiles
    const active = AIS.filter((ai) => state[ai]?.active === id)
    if (active.length) throw USER_ERROR(t().err.profileActive(id, active.map((ai) => AI_NAME[ai]).join(', ')))
    const isDefault = (DEFAULT_PROFILE_IDS as readonly string[]).includes(id)
    return editProfiles((raw) => {
      if (raw.profiles !== undefined && !isObject(raw.profiles)) throw new FileError(t().err.profilesNotObject(profilesFile))
      if (!isObject(raw.profiles) || !Object.hasOwn(raw.profiles as object, id)) throw USER_ERROR(isDefault ? t().err.defaultUnchanged(id) : t().err.profileNotFound(id))
      return { data: withoutProfile(raw, id), result: { file: profilesFile, result: isDefault ? ('reset' as const) : ('removed' as const) } }
    })
  }

  /**
   * Writes the always-on limit of the AI (`budget.<ai>`): a whole number greater than 0, or null to remove it. Any
   * other value, an unknown AI and a `budget` that is not an object are refused, with nothing written.
   */
  function setBudget(ai: Ai, tokens: number | null): { file: string; budget: Partial<Record<Ai, number>> } {
    if (!(AIS as readonly string[]).includes(ai)) throw USER_ERROR(t().err.unknownAi(String(ai), AIS.join(', ')))
    if (tokens !== null && !(typeof tokens === 'number' && Number.isInteger(tokens) && tokens > 0)) throw USER_ERROR(t().err.invalidBudget(String(tokens)))
    return editProfiles((raw) => {
      if (raw.budget !== undefined && !isObject(raw.budget)) throw new FileError(t().err.budgetNotObject(profilesFile))
      const unchanged = tokens === null && !(isObject(raw.budget) && Object.hasOwn(raw.budget as object, ai))
      const data = unchanged ? null : withBudget(raw, ai, tokens)
      return { data, result: { file: profilesFile, budget: profilesConfigFromDisk(data ?? raw).budget ?? {} } }
    })
  }

  /**
   * Writes the profile in profiles.json under its id, keeping every other key and profile. Refuses an invalid id, a
   * reserved word, and, without `replace`, an id that is already a default profile or one of the person's. The file is
   * the person's: one that cannot be read stops with the path in the error and stays as it is.
   */
  function saveProfile(p: Profile, { replace = false }: SaveProfileOptions = {}): { file: string; profile: Profile } {
    const clean = profileObject(p)
    if (RESERVED_PROFILE_IDS.includes(clean.id)) throw USER_ERROR(t().err.reservedProfileId(clean.id))
    return editProfiles((raw) => {
      // A `profiles` that is not an object would be replaced by one: the person's content would go without a word.
      if (raw.profiles !== undefined && !isObject(raw.profiles)) throw new FileError(t().err.profilesNotObject(profilesFile))
      const taken = new Set([...DEFAULT_PROFILE_IDS, ...Object.keys(profilesConfigFromDisk(raw).profiles)])
      if (!replace && taken.has(clean.id)) throw USER_ERROR(t().err.profileExists(clean.id))
      // Over a default, only what differs is written: the default's name and description keep following the language.
      const base = defaultProfiles(op.catalog).find((x) => x.id === clean.id) ?? null
      return { data: withProfile(raw, clean, base), result: { file: profilesFile, profile: clean } }
    })
  }

  /** What applying the profile would do, the files it touches and the seals of what it enables. Reads only. */
  function explainProfile(name: string | Profile, ai: Ai): ProfileExplanation {
    const p = profile(name)
    const change = applyProfile(p, ai, { simulate: true })
    return {
      profile: p,
      change,
      files: filesThatChange(change, join(root, LIBRARY_FOLDER)),
      security: enabledSecurity(change.enable, op.catalog),
      catalogLoaded: !!op.catalog,
    }
  }

  /** Where the AI keeps a user server registration: `mcpServers.<name>` in JSON, `[mcp_servers.<name>]` in the Codex config.toml, or the adapter's own place. */
  function serverLever(ai: Ai, name: string): Lever {
    const own = adapters[ai].serverLever?.(name)
    if (own) return own
    if (ai === 'codex') return { mode: 'toml', file: codexPaths(environment).config, table: ['mcp_servers', name] }
    return { mode: 'json', file: ai === 'cursor' ? cursorPaths(environment).mcp : claudePaths(environment).json, key: ['mcpServers', name] }
  }

  /** Every place the AI reads a user server of that name from. */
  const serverLevers = (ai: Ai, name: string): Lever[] => adapters[ai].serverLevers?.(name) ?? [serverLever(ai, name)]

  const leverFile = (l: Lever) => (l.mode === 'file' ? l.path : l.file)

  /**
   * Registers a server of the person's in the AI's user configuration (the manager's install step), in the shape that
   * AI reads (`serverValue`). Writes only that key, creating the file when missing, and does not record it in `created`. A key that already exists is not touched
   * (`exists`), nor a server of that AI with the same name in the library (`stored`). Refuses an AI that is not on
   * this computer, the controller's own connector name and a configuration without a `command` or `url`.
   */
  function register(ai: Ai, name: string, config: McpConfig): { status: 'created' | 'exists' | 'stored'; file: string } {
    const n = String(name ?? '').trim()
    if (!n || /[\u0000-\u001f]/.test(n)) throw USER_ERROR(t().err.invalidServerName(String(name)))
    // The controller's own connector is created by the router, recorded in the manifest and removed with it.
    if (n === SERVER_NAME) throw USER_ERROR(t().err.reservedServerName(n))
    const filled = (v: unknown) => typeof v === 'string' && v.trim() !== ''
    if (!config || typeof config !== 'object' || (!filled(config.command) && !filled(config.url))) throw USER_ERROR(t().err.invalidServer(n))
    // An AI that is not on this computer: creating its folder would make it count as present.
    if (!adapters[ai].present()) throw USER_ERROR(t().err.aiNotFound(AI_NAME[ai], adapters[ai].folder))
    const lever = serverLever(ai, n)
    const file = leverFile(lever)
    const value = adapters[ai].serverValue?.(config) ?? config
    return lib.operation(() => {
      if (lib.read().stored.some((g) => g.ai === ai && g.kind === 'mcp' && g.name === n)) return { status: 'stored' as const, file }
      // Some AIs read a second file too (Windsurf's old folder, VS Code's profile): a name there is taken as well.
      const elsewhere = adapters[ai].serverLever ? adapters[ai].servers().find((s) => s.name === n && s.file !== file) : undefined
      if (elsewhere) return { status: 'exists' as const, file: elsewhere.file ?? file }
      return { status: lib.register(lever, value) ? ('created' as const) : ('exists' as const), file }
    })
  }

  /** `<name>-<yyyymmdd-hhmmss>.json` in local time. */
  const stamp = (d: Date) => {
    const p = (x: number) => String(x).padStart(2, '0')
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  }

  /**
   * Removes a user server of the AI, writing its configuration to `~/.specialist-agent/removed/<ai>/mcp/` first.
   * `target` is its name or its id. Some AIs read two files, and one name may be in both: `file` or `lever` (from the
   * listed item) says which one. Without them, such a name is refused with the list.
   * Refuses (nothing changes) a server that is not there, one in the library, a project one, the controller's own
   * connector and a Codex server written as an inline table or with dotted keys. The copy is never restored here.
   */
  function removeConnector(ai: Ai, target: string, { file, lever: place }: RemoveConnectorOptions = {}): { file: string; backup: string } {
    return lib.operation(() => {
      const asked = String(target ?? '').trim()
      const inFile = (f: string) => (!file || relative(f, file) === '') && (!place || relative(f, leverFile(place)) === '')
      const levers = serverLevers(ai, asked).filter((l) => inFile(leverFile(l)))
      // An unreadable configuration file stops here with its path (the inventory would read it as empty).
      for (const l of levers) {
        if (l.mode === 'json') readConfigJsonc(l.file)
        else readTextStrict(leverFile(l))
      }
      const found = items(ai).filter((i) => i.kind === 'mcp' && i.scope === 'user' && (i.name === asked || i.id === asked) && inFile(i.lever ? leverFile(i.lever) : i.path) && (!place || samePlace(i.lever, place)))
      const live = found.filter((i) => !i.inLibrary)
      if (live.length > 1) throw USER_ERROR(t().err.serverInTwoPlaces(asked, live.map((i) => `${i.id} (${i.lever ? leverFile(i.lever) : i.path}${i.lever && 'key' in i.lever ? `, ${i.lever.key.join('.')}` : ''})`).join(', ')))
      const item = live[0] ?? found[0]
      if (!item) throw USER_ERROR(t().err.serverNotFound(asked, [...new Set(levers.map(leverFile))].join(', ') || leverFile(place ?? serverLever(ai, asked))))
      if (item.inLibrary) throw USER_ERROR(t().err.serverInLibrary(item.id, cli))
      if (!item.manageable || !item.lever || item.lever.mode === 'file' || item.lever.mode === 'flag') throw USER_ERROR(t().err.cannotRemove(item.id, item.reason))
      const backup = freePath(join(root, REMOVED_FOLDER, ai, KIND_SEGMENT.mcp, `${safeName(item.name)}-${stamp(now())}.json`))
      lib.removeServer(item.lever, backup)
      return { file: leverFile(item.lever), backup }
    })
  }

  /**
   * Measures every local server the AIs load: the user's, the open project's and the plugins'. Never starts the
   * controller's own connector (nor the manager's), a server the person turned off, a remote one, or one that comes
   * from the project's own files without the person's approval (Cursor's `.cursor/mcp.json`, the `.codex/config.toml`
   * of a project Codex does not trust) unless `trustProject`. Those come back as `skipped` only with `listSkipped`. A
   * server started the same way in two places is started once; the others come back with `sameAs` and its answer.
   */
  async function measure(ais: readonly Ai[] = present(), options: MeasureRunOptions = {}): Promise<MeasureResult[]> {
    const { listSkipped = false, trustProject = false, ...run } = options
    const targets: MeasureTarget[] = []
    const keys: string[] = []
    const skipped: MeasureResult[] = []
    const invalid: MeasureResult[] = []
    const copies: { who: { name: string; plugin?: string }; key: string }[] = []
    for (const ai of ais) {
      const adapter = adapters[ai]
      for (const s of adapter.allServers ? adapter.allServers() : adapter.servers()) {
        if (isProtected('mcp', s.name)) continue
        const who = s.plugin ? { name: s.name, plugin: s.plugin.id } : { name: s.name }
        const filled = (v: unknown) => typeof v === 'string' && v.trim() !== ''
        if (s.enabled === false) skipped.push({ ...who, skipped: 'off' })
        else if (!filled(s.config.command)) {
          if (filled(s.config.url)) skipped.push({ ...who, skipped: 'remote' })
          else invalid.push({ ...who, error: t().err.invalidServer(s.name) })
        } else if (s.trusted === false && !trustProject) skipped.push({ ...who, skipped: 'untrusted' })
        else {
          const key = measurementKey(s.config, s.launch)
          if (keys.includes(key)) copies.push({ who, key })
          else {
            keys.push(key)
            targets.push({ ...who, config: s.config, ...(s.launch?.pluginRoot ? { pluginRoot: s.launch.pluginRoot } : {}), ...(s.launch?.cwd ? { cwd: s.launch.cwd } : {}) })
          }
        }
      }
    }
    const measured = await measureAll(targets, measurementsFile, { now, ...run })
    const same = copies.map(({ who, key }): MeasureResult => {
      const first = measured[keys.indexOf(key)]!
      return { ...who, ...(first.error !== undefined ? { error: first.error } : { tools: first.tools }), sameAs: first.plugin ? `${first.plugin} › ${first.name}` : first.name }
    })
    return [...measured, ...same, ...invalid, ...(listSkipped ? skipped : [])]
  }

  /** Claude Code's inventory (library included) with the folder commits, and where catalog items live. Reads only. */
  function projectState(): InstalledState {
    const folders = { home, baseFolder: op.baseFolder, claudeSkills: claudePaths(environment).skills }
    return { items: withFolderCommits(items('claude')), folder: (m) => installedFolder(m, folders) }
  }

  /** The project manifest against Claude Code: missing, extra and other-commit items (see `diffProjectManifest`). Reads only. */
  const projectStatus = (manifest: Pick<ProjectManifest, 'items'>) => diffProjectManifest(manifest, projectState(), op.catalog)

  /** `project --write`: the manifest entries of what is installed in Claude Code (see `projectEntriesFromItems`). Reads only. */
  const projectEntries = () => projectEntriesFromItems(projectState(), op.catalog)

  /** The folder name an item of that kind lives in, inside the AI's folder (a file lever of a received backup must be there). */
  const KIND_FOLDER: Partial<Record<ItemKind, string>> = { skill: 'skills', agent: 'agents', command: 'commands', rule: 'rules' }
  const backup = createBackup({
    home,
    lib,
    profilesFile,
    present,
    itemFolders: (ai, kind) => {
      const own = adapters[ai].itemFolders?.(kind)
      if (own) return own
      const f = KIND_FOLDER[kind]
      // ~/.agents/skills: the skills folder Codex and Cursor also read.
      return f ? [join(adapters[ai].folder, f), ...(kind === 'skill' ? [join(home, '.agents', 'skills')] : [])] : []
    },
    serverLever,
    serverLevers,
    ensureRouter: (ai) => ensureRouter(ai),
  })

  // --- Claude Code hooks and permissions, and the security report
  const stashFile = join(root, SETTINGS_STASH_FILE)
  const hooksOptions = (projects: readonly string[] = []) => ({ projects, ...(op.managedSettings ? { managedSettings: op.managedSettings } : {}) })

  /** Claude Code's hooks and permission rules with their source; project settings only of the folders passed. Reads only. */
  const hooksAndPermissions = ({ projects }: { projects?: readonly string[] } = {}): HooksAndPermissions => readHooksAndPermissions(environment, hooksOptions(projects))

  /** Takes one user, project or local hook or permission rule out of its settings file (`projects`: as in the read). */
  const stashSettingEntry = (id: string, { projects }: { projects?: readonly string[] } = {}) => stashSetting(environment, stashFile, id, { ...hooksOptions(projects), now })

  /** The security report of the AIs read (see `buildSecurityReport`). Reads only. */
  function securityReport({ ais, projects = [], version, catalogDate = null }: SecurityReportOptions): SecurityReport {
    const read = (ais ? AIS.filter((ai) => ais.includes(ai)) : AIS).filter((ai) => adapters[ai].present())
    // The same absolute folders for the read and for the masking: a relative or untidy folder (`.`, `../x/`) would
    // otherwise come out of the read resolved and miss the mask.
    const folders = [...new Set(projects.map((p) => resolvePath(p)))]
    return buildSecurityReport({
      date: now().toISOString().slice(0, 10),
      version,
      catalogDate,
      catalog: op.catalog,
      items: read.flatMap((ai) => items(ai)),
      servers: read.flatMap((ai) => (adapters[ai].allServers?.() ?? adapters[ai].servers()).map((s) => ({ ai, name: s.name, config: s.config, ...(s.file ? { file: s.file } : {}), ...(s.plugin ? { plugin: s.plugin.id } : {}) }))),
      hooks: read.includes('claude') ? hooksAndPermissions({ projects: folders }) : null,
      home,
      projects: [...new Set([...folders, ...(environment.project ? [resolvePath(environment.project)] : [])])],
    })
  }

  return {
    environment,
    adapters,
    library: lib,
    /** The controller's home folder (~/.specialist-agent). */
    root,
    present,
    profiles,
    profilesConfig,
    items,
    context,
    /** A connector's tools with what each one costs and whether it is on, in each AI that has it. Reads only. */
    connectorTools,
    recommendations,
    profilePlan,
    applyProfile,
    explainProfile,
    saveProfile,
    deleteProfile,
    setBudget,
    /** What a backup sends: the library (portable manifest, items and their files) and profiles.json. Reads only. */
    exportLibrary: backup.exportLibrary,
    /** Receives a backup into the library, checking every item; profiles.json only where there is none. */
    importLibrary: backup.importLibrary,
    autoState,
    enableAuto,
    disableAuto,
    applyAuto,
    /** The profile there is high confidence about for the task (see `confidentProfile`), or null. */
    confidentProfile: (task: string) => confidentProfile(profiles(), task),
    restore,
    store,
    unstore,
    ensureRouter,
    find,
    load,
    pin: (ids: readonly string[]) => changePinned(ids, true),
    unpin: (ids: readonly string[]) => changePinned(ids, false),
    /** The pin targets that point to no item of any present AI (they still go on the list: the item may come later). */
    unmatchedPins: (ids: readonly string[]): string[] => {
      const all = present().flatMap((ai) => items(ai))
      return ids.filter((p) => !all.some(pinMatch([p])))
    },
    measure,
    register,
    removeConnector,
    projectStatus,
    projectEntries,
    hooksAndPermissions,
    stashSetting: stashSettingEntry,
    /** Puts a stashed hook or permission rule back (byte for byte when the file did not change). */
    restoreSetting: (id: string) => restoreSetting(stashFile, id),
    /** The hooks and permission rules stashed now, without their text. */
    stashedSettings: () => stashedSettings(stashFile),
    securityReport,
    serverArgs: SERVER_ARGS,
  }
}

export type Controller = ReturnType<typeof createController>
