// The UserPromptSubmit hook in ~/.claude/settings.json, for people who use Claude Code without the plugin.
// Only the hook entry changes; the rest of the file stays as it is. A settings.json that cannot be read is never rewritten.
import { PORTABLE_HOOK_COMMAND } from '../../controller/hook.ts'
import { SERVER_NAME } from '../../controller/router.ts'
import { t } from '../../texts.ts'
import type { Environment } from './adapter.ts'
import { FileError, readConfigJson, readJson } from './files.ts'
import { writeJsonLike } from './library.ts'
import { claudePaths } from './claude.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** A command hook that is ours (the settings.json one or the plugin one), in English or with the Portuguese names. */
const isOurs = (h: unknown): boolean => {
  const c = isObj(h) ? h.command : null
  return typeof c === 'string' && c.includes(SERVER_NAME) && /\b(suggest|sugerir)\b/.test(c) && /--(hook|gancho)\b/.test(c)
}

const entriesOf = (settings: Obj): unknown[] => {
  const hooks = settings.hooks
  const list = isObj(hooks) ? hooks.UserPromptSubmit : undefined
  return Array.isArray(list) ? list : []
}

const hasOurs = (settings: Obj) => entriesOf(settings).some((e) => isObj(e) && Array.isArray(e.hooks) && e.hooks.some(isOurs))

export interface HookState {
  file: string
  /** The entry is in settings.json. */
  on: boolean
  /** The controller's plugin is installed and on: the hook comes from it. */
  plugin: boolean
}

/** The Claude Code plugin (id named after the connector) installed and not turned off. */
function pluginOn(env: Environment): boolean {
  const p = claudePaths(env)
  const installed = Object.keys(readJson<{ plugins?: Record<string, unknown> }>(p.plugins, {}).plugins || {})
  const enabled = readJson<{ enabledPlugins?: Record<string, boolean> }>(p.settings, {}).enabledPlugins || {}
  return installed.some((id) => id.split('@')[0] === SERVER_NAME && enabled[id] !== false)
}

/** Read only. An unreadable settings.json stops with the path in the error. */
export function hookState(env: Environment): HookState {
  const file = claudePaths(env).settings
  return { file, on: hasOurs(readConfigJson(file)), plugin: pluginOn(env) }
}

/**
 * Adds (on) or removes (off) only the hook entry. Returns false when it was already so and nothing was written.
 * Writes with the .sa-bak copy and the indentation and line break the file already had.
 */
export function setHook(env: Environment, on: boolean): boolean {
  const file = claudePaths(env).settings
  const settings = readConfigJson(file)
  if (hasOurs(settings) === on) return false
  const hooks = settings.hooks
  const list = isObj(hooks) ? hooks.UserPromptSubmit : undefined
  if ((hooks !== undefined && !isObj(hooks)) || (list !== undefined && !Array.isArray(list))) throw new FileError(t().hook.unexpectedFormat(file))
  const all: Obj = isObj(hooks) ? { ...hooks } : {}
  if (on) {
    all.UserPromptSubmit = [...(Array.isArray(list) ? list : []), { hooks: [{ type: 'command', command: PORTABLE_HOOK_COMMAND }] }]
    settings.hooks = all
  } else {
    // Removes only our hook; an entry that ends up empty goes, and empty keys too.
    const entries = entriesOf(settings).flatMap((e) => {
      if (!isObj(e) || !Array.isArray(e.hooks) || !e.hooks.some(isOurs)) return [e]
      const rest = e.hooks.filter((h) => !isOurs(h))
      return rest.length ? [{ ...e, hooks: rest }] : []
    })
    if (entries.length) all.UserPromptSubmit = entries
    else delete all.UserPromptSubmit
    if (Object.keys(all).length) settings.hooks = all
    else delete settings.hooks
  }
  writeJsonLike(file, settings, new Set())
  return true
}
