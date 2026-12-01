// specialist-context suggest: says the profile and the stored items that fit a task. With --hook, it answers in the
// format of the Claude Code UserPromptSubmit event. Read only (library, profiles and what the adapter already reads):
// no network, no server measuring, no history, and it never changes the disk, except with automatic mode turned on by
// the person (`auto on`): then the hook applies the high-confidence profile by itself (see applyAuto).
import { autoContext, hookContext, hookOutput, hookPrompt } from '../../core/controller/hook.ts'
import { type Controller } from '../../core/node/controller/controller.ts'
import { t } from '../../core/texts.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { openController, parseAi } from '../controller.ts'
import { CLI, c, say, wrap } from '../ui.ts'

/** Up to 5 items: the same ranking as find_skills. */
const LIMIT = 5

/**
 * The hook's answer to what Claude Code sent on stdin: one JSON line, or '' when nothing fits.
 * It never throws: any error (invalid stdin, unreadable library...) counts as empty.
 */
export function hookResponse(input: string, open: () => Controller = openController): string {
  try {
    const prompt = hookPrompt(input)
    if (!prompt) return ''
    const ctl = open()
    // Automatic mode turned on by the person: with high confidence in a profile that is not the active one, it applies
    // and tells the AI. Any other case (off, doubt, the 10-minute cooldown, an undone failure) falls back to the suggestion.
    const auto = ctl.autoState().enabled
    if (auto) {
      const confident = ctl.confidentProfile(prompt)
      const applied = confident ? ctl.applyAuto(confident.id, 'claude') : null
      if (applied?.applied) return JSON.stringify(hookOutput(autoContext(applied.result.profile || confident!.id)))
    }
    const text = hookContext(ctl.find(prompt, { ai: 'claude', limit: LIMIT }), { auto })
    return text ? JSON.stringify(hookOutput(text)) : ''
  } catch {
    return ''
  }
}

/** The whole stdin. An interactive terminal or input that never ends counts as empty: the hook never hangs. */
function readStdin(limitMs = 3000): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin
    if (stdin.isTTY) return resolve('')
    let text = ''
    const end = () => {
      clearTimeout(timer)
      stdin.pause()
      resolve(text)
    }
    const timer = setTimeout(end, limitMs)
    stdin.setEncoding('utf8')
    stdin.on('data', (d) => (text += d))
    stdin.on('end', end)
    stdin.on('error', end)
  })
}

/** The Claude Code hook: always exits with 0, and writes only when it has something to say. */
export async function suggestHook(): Promise<number> {
  try {
    const answer = hookResponse(await readStdin())
    if (answer) process.stdout.write(answer + '\n')
  } catch {
    // never blocks the prompt
  }
  return 0
}

export function suggest(ctl: Controller, rest: string[], flags: Flags): number {
  const task = rest.join(' ').trim()
  if (!task) throw new UsageError(t().suggest.missingTask(CLI))
  const asked = parseAi(flagText(flags, 'ai'))
  const r = ctl.find(task, { ai: asked && asked !== 'all' ? asked : 'claude', limit: LIMIT })
  if (!r.items.length && !r.profile) return 0
  const x = t().suggest
  say()
  if (r.profile) {
    say(`  ${c.bold(x.profile(r.profile.id, r.profile.name))}`)
    say(c.dim(`  ${x.apply(CLI, r.profile.id)}`))
  }
  if (r.items.length) {
    say()
    say(`  ${c.bold(x.items)}`)
    for (const i of r.items) say(wrap(`${i.id}  ${c.dim(i.summary)}`, 4))
    say(c.dim(`  ${x.load}`))
  }
  say()
  return 0
}

export const cmdSuggest = (rest: string[], flags: Flags) => suggest(openController(), rest, flags)
