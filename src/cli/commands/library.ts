// specialist-context library: stores items out of the context (~/.specialist-agent/library) and returns them on request.
// Nothing is deleted: each item goes with its way back in the manifest.
import { join } from 'node:path'
import { formatTokens } from '../../core/controller/tokens.ts'
import { AI_NAME, type Ai, type ContextItem } from '../../core/controller/types.ts'
import { PROFILES_FILE, type ChangeResult, type Controller } from '../../core/node/controller/controller.ts'
import { t } from '../../core/texts.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { openController, parseAi } from '../controller.ts'
import { CLI, c, say, tilde, wrap } from '../ui.ts'

const names = (list: readonly ContextItem[], max = 12) => {
  const n = list.map((i) => i.name)
  return n.length > max ? `${n.slice(0, max).join(', ')}${t().lib.andMore(n.length - max)}` : n.join(', ')
}

/** The tools of each connector: which stay, which leave, which connector stays whole and why. */
function showTools(r: ChangeResult): void {
  const f = r.toolFilters
  if (!f) return
  const b = t().lib
  for (const x of f.filtered) {
    say(wrap(b.toolsStay(x.connector, x.enabled.length, x.total, x.enabled.join(', ')), 4))
    if (x.disabled.length) say(wrap(c.dim(b.toolsOff(x.disabled.map((d) => `${d.name} (~${formatTokens(d.tokens)})`).join(', '))), 6))
  }
  for (const n of f.released) say(`    ${b.toolsBack(n)}`)
  for (const x of f.unknown) say(c.yellow(wrap(b.toolsUnknown(x.connector, x.tools.join(', ')), 4)))
  for (const x of f.whole) say(c.dim(wrap(b.staysWhole(x.connector, (x.estimated ? '~' : '') + formatTokens(x.tokens), b.whole[x.reason]!(CLI, AI_NAME[r.ai])), 4)))
}

/** Shows what changed (or would change, with --simulate). */
export function showChange(r: ChangeResult): void {
  const b = t().lib
  const title = r.profile ? b.profileIn(c.bold(r.profile), AI_NAME[r.ai]) : AI_NAME[r.ai]
  say()
  say(`  ${title}${r.simulated ? c.dim(b.simulation) : ''}`)
  if (r.enable.length) say(wrap(`${c.green(b.turnsOn)} (${r.enable.length}): ${names(r.enable)}`, 4))
  if (r.store.length) say(wrap(`${c.cyan(b.stores)} (${r.store.length}): ${names(r.store)}`, 4))
  if (r.pinned.length) say(wrap(c.dim(b.stay(names(r.pinned))), 4))
  showTools(r)
  const tools = !!r.toolFilters && r.toolFilters.filtered.length + r.toolFilters.released.length > 0
  if (!r.enable.length && !r.store.length && !tools) say(c.dim(`    ${b.nothingToChange}`))
  for (const e of r.errors) say(c.yellow(`    ! ${e.id}: ${e.error}`))
  for (const x of r.router) say(c.dim(`    ${b.router(x.startsWith('- ') ? b.removed(tilde(x.slice(2))) : x.startsWith('= ') ? b.keptChanged(tilde(x.slice(2))) : tilde(x))}`))
  if (r.savings) say(`    ${r.savings > 0 ? c.green(b.fewerTokens(formatTokens(r.savings))) : b.moreTokens(formatTokens(-r.savings))}${b.perConversation}`)
  if (r.restartNeeded && !r.simulated && (r.enable.length || r.store.length || tools)) say(c.dim(`    ${b.newSession(AI_NAME[r.ai])}`))
}

function list(ctl: Controller, ais: readonly Ai[]): number {
  let total = 0
  say()
  say(`  ${c.bold(t().lib.title)} ${c.dim(tilde(ctl.library.folder))}`)
  for (const ai of ais) {
    const stored = ctl.items(ai).filter((i) => i.inLibrary)
    total += stored.length
    if (!stored.length) continue
    say()
    say(`  ${AI_NAME[ai]}`)
    for (const i of stored) say(`    ${i.id.padEnd(48)} ${c.dim('~' + formatTokens(i.cost ?? 0) + ' tokens')}`)
  }
  if (!total) say(c.dim(`    ${t().lib.empty}`))
  say()
  say(c.dim(`  ${t().lib.storeHint(CLI)}`))
  say(c.dim(`  ${t().lib.returnHint(CLI)}`))
  say()
  return 0
}

const ACTIONS: Record<string, 'store' | 'return' | 'router' | 'list'> = {
  store: 'store', add: 'store',
  return: 'return', unstore: 'return',
  router: 'router',
  list: 'list',
}

export async function library(ctl: Controller, rest: string[], flags: Flags): Promise<number> {
  const [first, ...targets] = rest
  const action = first ? ACTIONS[first.toLowerCase()] : 'list'
  if (!action) throw new UsageError(t().lib.unknownAction(String(first)))
  // Only the router reads --project: with the other actions the option would be dropped without a word.
  if (flags.project && action !== 'router') throw new UsageError(t().lib.projectOnlyForRouter(CLI))
  const asked = parseAi(flagText(flags, 'ai'))
  const ais = asked && asked !== 'all' ? [asked] : ctl.present()
  if (action === 'list') return list(ctl, ais)
  if (action === 'router') {
    if (ctl.profilesConfig().router === false) {
      say(c.dim(`  ${t().lib.routerOff(tilde(join(ctl.root, PROFILES_FILE)))}`))
      return 0
    }
    for (const ai of ais) {
      const created = ctl.ensureRouter(ai, { project: !!flags.project, simulate: !!flags.simulate })
      say(created.length ? `  ${AI_NAME[ai]}: ${created.map(tilde).join(', ')}` : c.dim(`  ${AI_NAME[ai]}: ${t().lib.routerAlreadyThere}`))
    }
    if (flags.simulate) say(c.dim(t().lib.simulation))
    return 0
  }
  if (!targets.length && !flags.all) throw new UsageError(t().lib.sayWhat(action, CLI))
  const options = { ai: asked, all: !!flags.all, simulate: !!flags.simulate }
  const results = action === 'store' ? ctl.store(targets, options) : ctl.unstore(targets, options)
  if (!results.length) say(c.dim(`  ${t().lib.nothingTo(action)}`))
  results.forEach(showChange)
  say()
  return results.some((r) => r.errors.length) ? 1 : 0
}

export const cmdLibrary = (rest: string[], flags: Flags) => library(openController(), rest, flags)
