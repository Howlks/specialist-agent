// Profiles: item sets per task (video, web, data, games...). The defaults come from the catalog themes; the person
// changes them or creates others in ~/.specialist-agent/profiles.json.
import type { Catalog } from '../types.ts'
import { t } from '../texts.ts'
import { createIndex, search, terms } from './ranking.ts'
import type { ContextItem, ItemKind, Profile, ProfilesConfig } from './types.ts'

interface Base {
  theme?: string
  categories: string
  keywords: string
}

// Catalog theme → profile. The ids are part of the shared state (profiles.json, the manifest).
// "data" has no catalog theme and comes in by its keywords. Keywords are in Portuguese and English on purpose.
// One keyword in an item's name or tags is worth 2 points, which already reaches the 2-point rule: so the keywords are
// only precise words. Generic ones (code, test, web, data, model, image, git, token, edit, design...) would pull in
// items of every area; the categories and the catalog link still use them.
const BASE: Record<string, Base> = {
  video: {
    theme: 'media',
    categories: 'video anim img voice dub captions avatar music youtube',
    keywords: 'video animacao animation remotion ffmpeg voz voice tts legenda subtitle caption musica music youtube shorts',
  },
  web: {
    theme: 'design',
    categories: 'design sites',
    keywords: 'website frontend react nextjs vue svelte css tailwind html figma landing navegador browser playwright',
  },
  data: {
    categories: 'docs',
    keywords: 'sql database postgres mysql sqlite supabase csv excel xlsx planilha spreadsheet pandas analytics grafico dashboard bigquery etl jupyter',
  },
  games: {
    theme: 'games',
    categories: 'games pixel',
    keywords: 'jogo game gamedev godot unity unreal roblox sprite tilemap blender',
  },
  dev: {
    theme: 'dev',
    categories: 'code',
    keywords: 'programacao refactor github typescript python deploy commit lint',
  },
  terminal: {
    theme: 'terminal',
    categories: 'mods',
    keywords: 'terminal shell statusline hud tmux',
  },
  local: {
    theme: 'local',
    categories: 'local auto',
    keywords: 'ollama llm gpu n8n',
  },
  reverse: {
    theme: 'reverse',
    categories: '',
    keywords: 'reversa ghidra ida disassembler decompiler apk frida firmware ctf malware exploit',
  },
}

/** The default profile ids, in their fixed order (the catalog themes may reorder `defaultProfiles`). */
export const DEFAULT_PROFILE_IDS: readonly string[] = Object.freeze(Object.keys(BASE))

/**
 * Words a profile id can never be: the `profile` actions (`pin`, `unpin`, and the manager's `export` and `import`) and
 * the manager's hidden Portuguese names of the first two.
 */
export const RESERVED_PROFILE_IDS: readonly string[] = Object.freeze(['pin', 'unpin', 'export', 'import', 'fixar', 'soltar'])

const list = (s: string) => s.split(/\s+/).filter(Boolean)

/** The default profiles, in the order of the catalog themes, with the items of each theme's packs. */
export function defaultProfiles(catalog?: Catalog | null): Profile[] {
  const themes = Object.keys(catalog?.themes || {})
  const order = [...themes.map((th) => Object.keys(BASE).find((id) => BASE[id]!.theme === th)).filter((x): x is string => !!x)]
  for (const id of Object.keys(BASE)) if (!order.includes(id)) order.push(id)
  return order.map((id) => {
    const b = BASE[id]!
    const packs = (Array.isArray(catalog?.packs) ? catalog.packs : []).filter((p) => b.theme && p.theme === b.theme && Array.isArray(p.mods))
    const text = t().profiles[id]
    return {
      id,
      name: text?.name ?? id,
      description: text?.description ?? '',
      keywords: list(b.keywords),
      categories: [...list(b.categories), ...(b.theme ? [b.theme] : [])],
      catalogItems: [...new Set(packs.flatMap((p) => p.mods))],
      include: [],
      exclude: [],
    }
  })
}

const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/

/** A valid profile id: lowercase letters, digits and hyphens, starting with a letter or digit, up to 32 characters. */
export const isProfileId = (id: unknown): id is string => typeof id === 'string' && PROFILE_ID.test(id)

/**
 * A profile's tools per connector, keeping only the usable entries: a connector name with a non-empty list of strings.
 * Anything else counts as absent (undefined).
 */
export function cleanTools(v: unknown): Record<string, string[]> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const entries = Object.entries(v).filter(([k, list]) => k && Array.isArray(list) && list.length > 0 && list.every((x) => typeof x === 'string'))
  // fromEntries defines own keys: a "__proto__" connector name stays a plain key.
  return entries.length ? Object.fromEntries(entries.map(([k, list]) => [k, [...(list as string[])]])) : undefined
}

/** Merges the defaults with the person's profiles (theirs wins, field by field). */
export function mergeProfiles(defaults: readonly Profile[], config: Partial<ProfilesConfig> | null | undefined): Profile[] {
  const out = new Map(defaults.map((p) => [p.id, { ...p }]))
  for (const [id, p] of Object.entries(config?.profiles || {})) {
    if (!PROFILE_ID.test(id) || !p || typeof p !== 'object') continue
    const current = out.get(id)
    const arr = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.map(String) : fallback)
    const tools = cleanTools(p.tools) ?? current?.tools
    out.set(id, {
      id,
      name: typeof p.name === 'string' ? p.name : current?.name || id,
      description: typeof p.description === 'string' ? p.description : current?.description || '',
      keywords: arr(p.keywords, current?.keywords || []),
      categories: arr(p.categories, current?.categories || []),
      catalogItems: arr(p.catalogItems, current?.catalogItems || []),
      include: arr(p.include, current?.include || []),
      exclude: arr(p.exclude, current?.exclude || []),
      ...(tools ? { tools } : {}),
    })
  }
  return [...out.values()]
}

/** The profile a name points to (its id, without case), or null. */
export function findProfile(profiles: readonly Profile[], name: string): Profile | null {
  const n = String(name || '').trim().toLowerCase()
  return profiles.find((p) => p.id === n) || null
}

export interface ProfileCandidate {
  id: string
  name: string
  description: string
  tags: readonly string[]
  catalogId?: string
  /** The kind, when known: only a connector (`mcp`) matches the profile's `tools`. */
  kind?: ItemKind
}

/** The tools the profile's `tools` keeps of this connector, by its id or name without case; null: it does not name it. */
export function toolsFor(tools: Record<string, string[]> | undefined, item: { id: string; name: string }): string[] | null {
  const key = Object.keys(tools ?? {}).find((k) => [item.id.toLowerCase(), item.name.toLowerCase()].includes(k.trim().toLowerCase()))
  return key === undefined ? null : tools![key]!
}

/**
 * Whether an item matches a pin of profiles.json (`pinned`): the whole id, the name or the end of the id, without case;
 * a plugin also by its name before the @.
 */
export function pinMatch(pins: Iterable<string>): (item: Pick<ContextItem, 'id' | 'name' | 'kind'>) => boolean {
  const set = [...pins].map((p) => String(p).trim().toLowerCase()).filter(Boolean)
  return (item) => {
    const id = item.id.toLowerCase()
    const name = item.name.toLowerCase()
    return set.some((a) => id === a || name === a || id.endsWith(':' + a) || (item.kind === 'plugin' && name.split('@')[0] === a))
  }
}

/** In `include` or `exclude`: by the controller id, the name or the catalog id, without case. */
export const listed = (names: readonly string[], item: ProfileCandidate) => {
  const targets = [item.id.toLowerCase(), item.name.toLowerCase(), ...(item.catalogId ? [item.catalogId.toLowerCase()] : [])]
  return names.some((x) => targets.includes(String(x).toLowerCase()))
}

/**
 * The item belongs to the profile if: it is in include; it is a connector in tools; it is in a pack of the theme; it
 * has the category; or the profile keywords show up in the name or tags (worth 2) or in the description (worth 1),
 * adding up to 2 or more.
 */
export function matches(profile: Profile, item: ProfileCandidate): boolean {
  if (listed(profile.exclude, item)) return false
  if (listed(profile.include, item)) return true
  if (item.kind === 'mcp' && toolsFor(profile.tools, item)) return true
  if (item.catalogId && profile.catalogItems.includes(item.catalogId)) return true
  if (item.tags.some((x) => profile.categories.includes(x))) return true
  const keys = new Set(profile.keywords.flatMap(terms))
  const strong = new Set(terms(`${item.name} ${item.tags.join(' ')}`))
  const weak = new Set(terms(item.description))
  let score = 0
  for (const k of keys) score += strong.has(k) ? 2 : weak.has(k) ? 1 : 0
  return score >= 2
}

/** Minimum score of the leading profile for automatic mode to act: the same 2-point rule as items. */
export const AUTO_MIN_SCORE = 2

/**
 * The profile that best fits the task, or null. The best one by the ranking counts only if it scores at least
 * AUTO_MIN_SCORE (`profileScore`): one weak word in common (a keyword or the description) is not enough.
 */
export function suggestProfile(profiles: readonly Profile[], task: string): Profile | null {
  const index = createIndex(profiles.map((p) => ({ id: p.id, name: `${p.id} ${p.name}`, tags: p.categories, description: `${p.keywords.join(' ')} ${p.description}`, profile: p })))
  const best = search(index, task, { limit: 1 })[0]?.doc.profile
  return best && rate(best, task).score >= AUTO_MIN_SCORE ? best : null
}
/** How far ahead of the runner-up the leader must be, in points. */
export const AUTO_MARGIN = 2

/** How many distinct task words the leading profile must match: one generic word ("docs", "auto") is not enough. */
export const AUTO_MIN_TERMS = 2

/** A profile's score for the task and how many distinct task words matched. */
function rate(profile: Profile, task: string): { score: number; terms: number } {
  const strong = new Set(terms(`${profile.id} ${profile.name} ${profile.categories.join(' ')}`))
  const weak = new Set(terms(`${profile.keywords.join(' ')} ${profile.description}`))
  let score = 0
  let matched = 0
  for (const k of new Set(terms(task))) {
    const v = strong.has(k) ? 2 : weak.has(k) ? 1 : 0
    score += v
    if (v) matched++
  }
  return { score, terms: matched }
}

/**
 * A profile's score for the task, by the item rule: each distinct task word is worth 2 if it is in the profile's id,
 * name or categories, and 1 if it is in its keywords or description (stem of up to 6 letters).
 */
export const profileScore = (profile: Profile, task: string): number => rate(profile, task).score

/**
 * The profile automatic mode is highly confident about for the task, or null: it scores at least AUTO_MIN_SCORE,
 * matches at least AUTO_MIN_TERMS distinct task words and is at least AUTO_MARGIN points ahead of the runner-up.
 * When in doubt, null (it only suggests).
 */
export function confidentProfile(profiles: readonly Profile[], task: string): Profile | null {
  const ranked = profiles.map((p) => ({ p, ...rate(p, task) })).sort((a, b) => b.score - a.score)
  const [first, second] = ranked
  if (!first || first.score < AUTO_MIN_SCORE || first.terms < AUTO_MIN_TERMS) return null
  return first.score - (second?.score ?? 0) >= AUTO_MARGIN ? first.p : null
}
