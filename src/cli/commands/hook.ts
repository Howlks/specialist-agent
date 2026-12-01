// specialist-context hook on|off|status: the UserPromptSubmit hook in ~/.claude/settings.json, for people who use Claude
// Code without the plugin. The file changes only after the person confirms in the terminal (or with --yes).
import { hookState, setHook } from '../../core/node/controller/hook.ts'
import type { Environment } from '../../core/node/controller/adapter.ts'
import { t } from '../../core/texts.ts'
import { UsageError, type Flags } from '../args.ts'
import { openController } from '../controller.ts'
import { CLI, ask, c, isInteractive, isYes, say, tilde } from '../ui.ts'

/** on/off/status, with the Portuguese names and other common words as aliases. */
export const SWITCH_ACTIONS: Record<string, 'on' | 'off' | 'status'> = {
  on: 'on', enable: 'on', ligar: 'on',
  off: 'off', disable: 'off', desligar: 'off',
  status: 'status',
}

/** Confirms in the terminal. --yes is the confirmation given in advance; without a terminal and without --yes, it does not confirm. */
export async function confirmed(question: string, flags: Flags): Promise<boolean> {
  if (flags.yes) return true
  if (!isInteractive()) {
    say(c.yellow(`  ${t().hook.noTerminal}`))
    return false
  }
  return isYes(await ask(`  ${question}`))
}

/** Nothing was written. No terminal to ask is a usage failure (1); saying no is a choice (0). */
export const notConfirmed = (): number => {
  say(c.dim(`  ${t().hook.nothing}`))
  return isInteractive() ? 0 : 1
}

export async function hook(env: Environment, rest: string[], flags: Flags): Promise<number> {
  const [first, ...extra] = rest
  if (!first) throw new UsageError(t().hook.sayAction(CLI))
  const action = SWITCH_ACTIONS[first.toLowerCase()]
  if (!action) throw new UsageError(t().hook.unknownAction(first))
  if (extra.length) throw new UsageError(t().hook.unknownAction(extra[0]!))
  const g = t().hook
  const s = hookState(env)
  const file = tilde(s.file)
  if (action === 'status') {
    say(`  ${s.on ? c.green(g.on(file)) : g.notOn(file)}`)
    if (s.legacy) say(c.yellow(`  ${g.legacy(CLI)}`))
    if (s.plugin) say(c.dim(`  ${g.plugin}`))
    if (s.on) say(c.dim(`  ${g.needsPackage}`))
    return 0
  }
  if (action === 'on') {
    if (s.plugin) {
      say(c.dim(`  ${g.plugin}`))
      return 0
    }
    if (s.on && !s.legacy) {
      say(c.dim(`  ${g.alreadyOn(file)}`))
      return 0
    }
    if (!(await confirmed(g.confirmOn(file), flags))) return notConfirmed()
    setHook(env, true)
    say(c.green(`  ✓ ${g.on(file)}`))
    say(c.dim(`  ${g.needsPackage}`))
    return 0
  }
  if (!s.on && !s.legacy) {
    say(c.dim(`  ${g.notOn(file)}`))
    return 0
  }
  if (!(await confirmed(g.confirmOff(file), flags))) return notConfirmed()
  setHook(env, false)
  say(c.green(`  ✓ ${g.off(file)}`))
  return 0
}

export const cmdHook = (rest: string[], flags: Flags) => hook(openController().environment, rest, flags)
