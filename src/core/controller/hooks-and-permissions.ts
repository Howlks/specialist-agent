// Claude Code hooks and permission rules, read from the parsed settings, hook files and front matter: where each one
// comes from, what a hook runs (secrets masked) and which permission rules are broad. Pure: the disk reading is in
// ../node/controller/hooks-and-permissions.ts.
import { commandDescription, originOf } from './mcp-description.ts'
import { isPlainSecretEntry, maskSecrets } from './secrets.ts'

/** Where a settings file comes from: the managed policy, the user, a project (shared) or a project (local). */
export type SettingsSource = 'managed' | 'user' | 'project' | 'local'
/** Where a hook comes from: a settings file, a plugin, or the front matter of a skill or a subagent. */
export type HookSource = SettingsSource | 'plugin' | 'skill' | 'agent'
export type PermissionList = 'allow' | 'ask' | 'deny'
export const PERMISSION_LISTS: readonly PermissionList[] = ['allow', 'ask', 'deny']

/**
 * The events whose hook output Claude Code can add to the conversation (plain output or `additionalContext`): at the
 * start (SessionStart, SubagentStart), with the prompt (UserPromptSubmit, UserPromptExpansion), next to a tool result
 * (PreToolUse, PostToolUse, PostToolUseFailure, PostToolBatch), at the end of a turn (Stop, SubagentStop) and after a
 * model switch (PostModelSwitch).
 */
export const CONTEXT_EVENTS: readonly string[] = [
  'SessionStart',
  'SubagentStart',
  'UserPromptSubmit',
  'UserPromptExpansion',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'Stop',
  'SubagentStop',
  'PostModelSwitch',
]

/** What a hook runs, by type. Secrets are masked (`***`). */
export interface HookRun {
  /** command, http, mcp_tool, prompt, agent (another type comes with only its name). */
  type: string
  /** command: the command line with its arguments. */
  command?: string
  /** http: the address. */
  url?: string
  /** mcp_tool: the connector and the tool. */
  server?: string
  tool?: string
  /** prompt and agent: the prompt. */
  prompt?: string
}

export interface HookEntry {
  /** Source, a hash of the file, event, place and a hash of the entry: another entry, or this one changed, gets another id. */
  id: string
  source: HookSource
  /** The settings file, the plugin's hooks file or plugin.json, or the SKILL.md or subagent .md. */
  file: string
  /** The project folder of a project, local, skill or agent hook read from a project. */
  project?: string
  /** What turns it off: the plugin's id, or the skill's or subagent's inventory id. */
  item?: string
  event: string
  matcher?: string
  run: HookRun
  /** Claude Code runs it (its plugin is on, and no disableAllHooks or allowManagedHooksOnly turns it off). */
  enabled: boolean
  /** It can be taken out of its file and put back (user, project and local settings only). */
  stashable: boolean
  /** Its output can enter the conversation (an event of `CONTEXT_EVENTS`): its size is only known by running it. */
  addsToContext: boolean
  /** Its command, address or headers carry a secret in plain text (the value itself is never kept). */
  plainSecret: boolean
  /** Where the handler sits in its file (JSON keys and indexes; in a front matter, the path under `hooks`). */
  path: (string | number)[]
}

export interface PermissionRule {
  id: string
  source: SettingsSource
  file: string
  project?: string
  list: PermissionList
  /** The rule as written, with secrets masked. */
  rule: string
  stashable: boolean
  path: (string | number)[]
}

export interface PermissionMode {
  source: SettingsSource
  file: string
  project?: string
  /** `permissions.defaultMode` as written (default, acceptEdits, plan, bypassPermissions...). */
  mode: string
}

export interface HooksAndPermissions {
  hooks: HookEntry[]
  permissions: PermissionRule[]
  modes: PermissionMode[]
  /** Files that exist and could not be read (read error, JSON that does not parse, not an object): nothing of them is read. */
  unreadable: { file: string; error: string }[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** A short hash (FNV-1a, 32 bits, hex): ids only, never a check of content someone could forge. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** What the handler runs, by type, with secrets masked. */
export function hookRun(handler: unknown): HookRun {
  const h = isObj(handler) ? handler : {}
  const type = text(h.type) || (text(h.command) ? 'command' : 'unknown')
  if (type === 'command') {
    const args = Array.isArray(h.args) ? h.args.map(String) : []
    return { type, command: maskSecrets([text(h.command) || '', ...args].filter(Boolean).join(' ')) }
  }
  if (type === 'http') return { type, url: maskSecrets(text(h.url) || '') }
  if (type === 'mcp_tool') return { type, server: text(h.server) || '', tool: text(h.tool) || '' }
  if (type === 'prompt' || type === 'agent') return { type, prompt: maskSecrets(text(h.prompt) || '') }
  return { type }
}

/**
 * The handler carries a secret in plain text: its command line or address shows one (`maskSecrets` would change it),
 * or a header has one (`isPlainSecretEntry`). A variable reference is not a secret.
 */
export function hookHasPlainSecret(handler: unknown): boolean {
  const h = isObj(handler) ? handler : {}
  const shown = [text(h.command), ...(Array.isArray(h.args) ? h.args.map(String) : []), text(h.url)].filter((s): s is string => !!s)
  if (shown.some((s) => maskSecrets(s) !== s)) return true
  return isObj(h.headers) && Object.entries(h.headers).some(([k, v]) => isPlainSecretEntry(k, v))
}

/** Where a hook or rule comes from, as the reader gives it. */
export interface EntrySource {
  source: HookSource
  file: string
  project?: string
  item?: string
  /** false: its plugin is off. */
  enabled?: boolean
}

const stashableSource = (s: HookSource) => s === 'user' || s === 'project' || s === 'local'

/**
 * The hooks of a `hooks` value (`{ <event>: [{ matcher?, hooks: [handler] }] }`), one entry per handler. `base` is the
 * path of that value in its file. Anything out of that shape is skipped.
 */
export function hooksFrom(hooks: unknown, from: EntrySource, base: readonly (string | number)[] = ['hooks']): HookEntry[] {
  if (!isObj(hooks)) return []
  const out: HookEntry[] = []
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    groups.forEach((group, gi) => {
      if (!isObj(group) || !Array.isArray(group.hooks)) return
      const matcher = text(group.matcher)
      group.hooks.forEach((handler, hi) => {
        if (!isObj(handler)) return
        out.push({
          id: `hook:${from.source}:${shortHash(from.file)}:${event}:${gi}.${hi}:${shortHash(JSON.stringify([matcher ?? null, handler]))}`,
          source: from.source,
          file: from.file,
          ...(from.project ? { project: from.project } : {}),
          ...(from.item ? { item: from.item } : {}),
          event,
          ...(matcher !== undefined ? { matcher } : {}),
          run: hookRun(handler),
          enabled: from.enabled !== false,
          stashable: stashableSource(from.source),
          addsToContext: CONTEXT_EVENTS.includes(event),
          plainSecret: hookHasPlainSecret(handler),
          path: [...base, event, gi, 'hooks', hi],
        })
      })
    })
  }
  return out
}

/** The permission rules (`permissions.allow`, `ask`, `deny`) and the `defaultMode` of a parsed settings file. */
export function permissionsFrom(settings: unknown, from: EntrySource & { source: SettingsSource }): { rules: PermissionRule[]; mode: PermissionMode | null } {
  const p = isObj(settings) && isObj(settings.permissions) ? settings.permissions : {}
  const rules: PermissionRule[] = []
  for (const list of PERMISSION_LISTS) {
    const all = p[list]
    if (!Array.isArray(all)) continue
    all.forEach((rule, i) => {
      if (typeof rule !== 'string') return
      rules.push({
        id: `permission:${from.source}:${shortHash(from.file)}:${list}:${i}:${shortHash(rule)}`,
        source: from.source,
        file: from.file,
        ...(from.project ? { project: from.project } : {}),
        list,
        rule: maskSecrets(rule),
        stashable: stashableSource(from.source),
        path: ['permissions', list, i],
      })
    })
  }
  const mode = text(p.defaultMode)
  return { rules, mode: mode ? { source: from.source, file: from.file, ...(from.project ? { project: from.project } : {}), mode } : null }
}

/** The tool of a rule and its pattern (`Bash(npm run test:*)`: Bash and `npm run test:*`; `Edit`: Edit and null). */
export function ruleParts(rule: string): { tool: string; pattern: string | null } {
  const m = /^\s*([^()]+?)\s*(?:\(([\s\S]*)\))?\s*$/.exec(rule)
  return m ? { tool: m[1]!, pattern: m[2] ?? null } : { tool: rule.trim(), pattern: null }
}

/** Tools that run commands, write files or fetch from the network: allowed without a pattern, they allow everything. */
const BROAD_TOOLS = new Set(['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch'])

/** An allow rule that allows everything: `*`, or a tool that runs, writes or fetches with no pattern (or only `*` and `:`). */
export function isBroadAllow(rule: string): boolean {
  const { tool, pattern } = ruleParts(rule)
  if (tool === '*') return true
  return BROAD_TOOLS.has(tool) && (pattern === null || /^[\s*:]*$/.test(pattern))
}

/**
 * What a hook points to, for a report: the executable (and the package of a launcher) of a command, the origin of an
 * address, the connector and tool of an mcp_tool, and only the type for a prompt or an agent. Never the arguments.
 */
export function hookTarget(run: HookRun): string {
  if (run.type === 'command') return maskSecrets(commandDescription(run.command || ''))
  if (run.type === 'http') return originOf(run.url || '') || run.type
  if (run.type === 'mcp_tool') return [run.server, run.tool].filter(Boolean).join(' › ') || run.type
  return run.type
}
