// specialist-context profile: turns on only what the task uses (video, web, data, games...) and stores the rest in the
// library. profile --restore goes back to the state before the first profile.
import { AI_NAME, type Ai } from '../../core/controller/types.ts'
import type { Controller } from '../../core/node/controller/controller.ts'
import { t } from '../../core/texts.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { openController, parseAi } from '../controller.ts'
import { CLI, c, say, tilde } from '../ui.ts'
import { showChange } from './library.ts'

function list(ctl: Controller): number {
  const state = ctl.library.read().profiles
  const active = Object.entries(state).map(([ai, e]) => `${AI_NAME[ai as Ai]}: ${c.cyan(e!.active)}`)
  say()
  const x = t().prof
  say(`  ${c.bold(x.profiles)}${active.length ? x.active + active.join(', ') : c.dim(x.noneActive)}`)
  for (const p of ctl.profiles()) say(`    ${p.id.padEnd(10)} ${p.name.padEnd(20)} ${c.dim(p.description)}`)
  const pinned = ctl.profilesConfig().pinned
  say()
  say(c.dim(`  ${x.pinnedLine(pinned.length ? pinned.join(', ') : x.none)}`))
  say(c.dim(`  ${x.turnOn(CLI)}`))
  say(c.dim(`  ${x.goBack(CLI)}`))
  say(c.dim(`  ${x.pin(CLI)}`))
  say(c.dim(`  ${x.change(`${tilde(ctl.environment.home)}/.specialist-agent/profiles.json`)}`))
  say()
  return 0
}

/** --ai not given: Claude Code (the first one served), or the first AI on the computer. */
function askedAis(ctl: Controller, flags: Flags): Ai[] {
  const asked = parseAi(flagText(flags, 'ai'))
  if (asked === 'all') return ctl.present()
  if (asked) return [asked]
  const present = ctl.present()
  return [present.includes('claude') ? 'claude' : present[0] || 'claude']
}

const PIN_ACTIONS: Record<string, 'pin' | 'unpin'> = { pin: 'pin', unpin: 'unpin' }

export async function profile(ctl: Controller, rest: string[], flags: Flags): Promise<number> {
  const [name, ...others] = rest
  if (flags.restore) {
    if (name) throw new UsageError(t().prof.restoreNoName)
    let nothing = true
    let failed = false
    for (const ai of askedAis(ctl, flags)) {
      const r = ctl.restore(ai, { simulate: !!flags.simulate })
      if (!r) continue
      nothing = false
      failed ||= r.errors.length > 0
      showChange(r)
    }
    if (nothing) say(c.dim(`  ${t().prof.noActiveProfile(CLI)}`))
    else if (!flags.simulate && !failed) say(c.green(`\n  ✓ ${t().prof.restored}`))
    say()
    return failed ? 1 : 0
  }
  if (!name) return list(ctl)
  const pinAction = PIN_ACTIONS[name.toLowerCase()]
  if (pinAction) {
    if (!others.length) throw new UsageError(t().prof.sayWhat(pinAction, CLI))
    const pinned = pinAction === 'pin' ? ctl.pin(others) : ctl.unpin(others)
    if (pinAction === 'pin') for (const x of ctl.unmatchedPins(others)) say(c.yellow(`  ! ${t().prof.pinNotFound(x)}`))
    say(`  ${t().prof.pinned(pinned.length ? pinned.join(', ') : t().prof.none)}`)
    return 0
  }
  if (others.length) throw new UsageError(t().prof.oneAtATime(others.join(' ')))
  let failed = false
  for (const ai of askedAis(ctl, flags)) {
    const r = ctl.applyProfile(name, ai, { simulate: !!flags.simulate })
    showChange(r)
    failed ||= r.errors.length > 0
  }
  if (!flags.simulate) say(c.dim(`\n  ${t().prof.toGoBack(CLI)}`))
  say()
  return failed ? 1 : 0
}

export const cmdProfile = (rest: string[], flags: Flags) => profile(openController(), rest, flags)
