// specialist-context auto on|off|status: automatic mode. When on, the hook applies the high-confidence profile by itself.
// Turning it on asks for confirmation in the terminal (or --yes, the confirmation in advance); turning it off does not.
import { hookState } from '../../core/node/controller/hook.ts'
import type { Controller } from '../../core/node/controller/controller.ts'
import { t } from '../../core/texts.ts'
import { UsageError, type Flags } from '../args.ts'
import { openController } from '../controller.ts'
import { CLI, c, say } from '../ui.ts'
import { SWITCH_ACTIONS, confirmed, notConfirmed } from './hook.ts'

/** The date as the person reads it (their computer's); empty text if there is none. */
const when = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString() : '')

/** The hook is not on, not even through the plugin? Only a notice; an unreadable settings.json blocks nothing. */
function noHook(ctl: Controller): boolean {
  try {
    const h = hookState(ctl.environment)
    return !h.on && !h.plugin
  } catch {
    return false
  }
}

export async function auto(ctl: Controller, rest: string[], flags: Flags): Promise<number> {
  const [first, ...extra] = rest
  const x = t().auto
  if (!first) throw new UsageError(x.sayAction(CLI))
  const action = SWITCH_ACTIONS[first.toLowerCase()]
  if (!action) throw new UsageError(x.unknownAction(first))
  if (extra.length) throw new UsageError(x.unknownAction(extra[0]!))
  const state = ctl.autoState()
  if (action === 'status') {
    say(`  ${state.enabled ? c.green(x.on(when(state.since))) : x.off}`)
    if (state.enabled) {
      if (state.lastSwitch) say(c.dim(`  ${x.lastSwitch(when(state.lastSwitch))}`))
      say(c.dim(`  ${x.toUndo(CLI)}`))
      if (noHook(ctl)) say(c.dim(`  ${x.noHook(CLI)}`))
    }
    return 0
  }
  if (action === 'on') {
    if (state.enabled) {
      say(c.dim(`  ${x.alreadyOn}`))
      return 0
    }
    if (!(await confirmed(x.confirmOn(CLI), flags))) return notConfirmed()
    ctl.enableAuto()
    say(c.green(`  ✓ ${x.on('')}`))
    say(c.dim(`  ${x.toUndo(CLI)}`))
    if (noHook(ctl)) say(c.dim(`  ${x.noHook(CLI)}`))
    return 0
  }
  if (!state.enabled) {
    say(c.dim(`  ${x.alreadyOff}`))
    return 0
  }
  ctl.disableAuto()
  say(c.green(`  ✓ ${x.off}`))
  say(c.dim(`  ${x.toUndo(CLI)}`))
  return 0
}

export const cmdAuto = (rest: string[], flags: Flags) => auto(openController(), rest, flags)
