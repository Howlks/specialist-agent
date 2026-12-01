// The Claude Code UserPromptSubmit hook: reads the prompt, builds the short text for the AI and says which command
// turns the hook on. Pure rules: nothing here touches the disk.

/** The hook command. It is what the person would type. */
export const HOOK_COMMAND = 'specialist-context suggest --hook'

/**
 * The command that goes into the plugin and settings.json: runs HOOK_COMMAND and always exits with 0, quietly, even
 * when the command is not on the PATH. It uses node (which the package already needs) so it works the same on
 * Windows, Mac and Linux: the hook shell may be bash, cmd or PowerShell. Stdin passes straight to the command.
 */
export const PORTABLE_HOOK_COMMAND = `node -e "require('child_process').spawnSync('${HOOK_COMMAND}',{shell:true,stdio:['inherit','inherit','ignore']})"`

/** The command that undoes an applied profile. */
export const UNDO_COMMAND = 'specialist-context profile --restore'

/** The text for the AI has at most this many characters. */
export const MAX_HOOK_CONTEXT = 600

/** Of what Claude Code sends on stdin (the event JSON), only the "prompt" field. Anything else counts as empty. */
export function hookPrompt(input: string): string {
  try {
    const data = JSON.parse(input.replace(/^﻿/, '')) as { prompt?: unknown }
    return typeof data?.prompt === 'string' ? data.prompt.trim().slice(0, 4000) : ''
  } catch {
    return ''
  }
}

export interface Suggestion {
  items: readonly { id: string }[]
  profile: { id: string } | null
}

/**
 * The command that undoes a profile applied to the given AI. Without --ai the profile command only restores Claude
 * Code: for Cursor and Codex the `--ai` is required.
 */
export const undoCommand = (ai: string = 'claude') => (ai === 'claude' ? UNDO_COMMAND : `${UNDO_COMMAND} --ai ${ai}`)

/**
 * The short English text that goes to the AI. Empty when nothing fits. With automatic mode on, it does not invite the
 * AI to call activate_profile: there it really applies, and a low-confidence suggestion must not become a switch.
 */
export function hookContext({ items, profile }: Suggestion, { auto = false }: { auto?: boolean } = {}): string {
  if (!items.length && !profile) return ''
  const suggested = profile ? ` Suggested profile: ${profile.id}.` : ''
  const end = auto
    ? ' Load an item with load_skill (id) from the specialist-context connector.'
    : ' Load an item with load_skill (id) or preview a profile with activate_profile (name), both from the specialist-context connector.'
  const build = (ids: readonly string[]) =>
    (ids.length ? `Specialist Context library items that may fit this task: ${ids.join(', ')}.` : 'Specialist Context has a profile that may fit this task.') + suggested + end
  const ids = items.map((i) => i.id)
  // Drops ids from the end until it fits: the text never goes over the limit.
  while (ids.length > 1 && build(ids).length > MAX_HOOK_CONTEXT) ids.pop()
  return build(ids).slice(0, MAX_HOOK_CONTEXT)
}

/** The hook output in the Claude Code format for UserPromptSubmit. */
export const hookOutput = (additionalContext: string) => ({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } })

/** How long, in minutes, automatic mode waits between one profile switch and the next. */
export const AUTO_COOLDOWN_MIN = 10

/**
 * The English text for the AI when automatic mode turned a profile on: which one, that it takes full effect in the
 * next conversation (MCP connectors and skills load at the start), that until then it uses load_skill, and how to undo.
 */
export function autoContext(profile: string): string {
  return (
    `Specialist Context automatic mode (turned on by the user) just switched the context profile to "${profile}" for this task. ` +
    'It takes full effect in the next conversation, because MCP connectors and skills load at the start; until then, use load_skill (id) from the specialist-context connector for anything you need. ' +
    `Tell the user briefly. To undo: ${UNDO_COMMAND}`
  ).slice(0, MAX_HOOK_CONTEXT)
}
