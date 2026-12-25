// specialist-context context: what each AI loads in every conversation, what it costs in tokens and where to save.
import { formatTokens } from '../../core/controller/tokens.ts'
import { AIS, AI_NAME, KIND_SEGMENT, PROJECT_SEGMENT, type Ai, type ContextItem } from '../../core/controller/types.ts'
import type { ConnectorTools, Controller, Summary } from '../../core/node/controller/controller.ts'
import { t } from '../../core/texts.ts'
import { flagText, type Flags } from '../args.ts'
import { openController, parseAi } from '../controller.ts'
import { CLI, c, say, tilde } from '../ui.ts'

const ROWS = 12

function state(i: ContextItem): string {
  const s = t().state
  if (i.inLibrary) return c.cyan(s.library)
  if (!i.enabled) return c.dim(s.off)
  if (i.scope === 'project') return c.dim(s.project)
  if (i.kind === 'instructions') return c.dim(s.always)
  if (!i.manageable) return c.dim(i.otherAi ? s.otherAi : s.pinned)
  return s.on
}

/** The id without the AI and the kind (they are already in the table); the commands accept it like this. */
const shortId = (i: ContextItem) => {
  const rest = i.id.slice(i.ai.length + 1)
  const kind = KIND_SEGMENT[i.kind]
  return rest.startsWith(PROJECT_SEGMENT + ':') ? PROJECT_SEGMENT + ':' + rest.slice(PROJECT_SEGMENT.length + kind.length + 2) : rest.slice(kind.length + 1)
}
/** `3/12` after the name of a server with tools turned off. */
const toolCount = (i: ContextItem) => {
  const all = Object.keys(i.costPerTool ?? {}).length
  return i.enabledTools && i.enabledTools.length < all ? ` ${i.enabledTools.length}/${all}` : ''
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function showSummary(r: Summary, { all = false }: { all?: boolean } = {}): void {
  const x = t().ctx
  say()
  say(`  ${c.bold(r.name)}  ${c.dim(tilde(r.folder))}${r.profile ? `   ${x.profile}: ${c.cyan(r.profile)}` : ''}`)
  const visible = r.items.filter((i) => all || i.tokens > 0 || i.inLibrary)
  const list = all ? visible : visible.slice(0, ROWS)
  if (!r.items.length) say(c.dim(`    ${x.nothingInstalled}`))
  else {
    const h = t().table
    say(c.dim(`    ${h.tokens.padStart(8)}  ${h.kind.padEnd(13)}${h.item.padEnd(44)}${h.state}`))
    for (const i of list) {
      const tk = i.inLibrary ? c.dim(('(' + formatTokens(i.cost ?? 0) + ')').padStart(8)) : (i.estimated && i.tokens ? '~' : '') + formatTokens(i.tokens)
      say(`    ${i.inLibrary ? tk : tk.padStart(8)}  ${t().kind[i.kind]!.padEnd(13)}${(cut(shortId(i), 43 - toolCount(i).length) + toolCount(i)).padEnd(44)}${state(i)}`)
    }
    const rest = visible.length - list.length
    const zero = r.items.length - visible.length
    if (rest > 0 || zero > 0) say(c.dim(`    ${x.see([rest > 0 ? x.moreWithCost(rest) : '', zero > 0 ? x.noCost(zero) : ''].filter(Boolean).join(x.and))}`))
  }
  say(`    ${x.alwaysLoaded}: ${c.bold('~' + formatTokens(r.total) + ' tokens')}${r.library.items ? c.dim(`   ${x.inLibrary(r.library.items, formatTokens(r.library.tokens))}`) : ''}`)
}

/** One server in one AI: a line per tool, how many are on and what the filter saves. */
function showTools({ ai, item, tools }: ConnectorTools): void {
  const x = t().ctx
  say()
  say(`  ${c.bold(item.name)}  ${c.dim(AI_NAME[ai])}   ${state(item)}`)
  if (!tools) return say(c.dim(`    ${x.toolsNotMeasured(CLI)}`))
  for (const y of tools) say(`    ${formatTokens(y.tokens).padStart(8)}  ${y.name.padEnd(44)}${y.on ? x.toolOn : c.dim(x.toolOff)}`)
  const saved = tools.filter((y) => !y.on).reduce((n, y) => n + y.tokens, 0)
  say(`    ${x.toolsOn(tools.filter((y) => y.on).length, tools.length)}${c.bold(`~${formatTokens(item.cost ?? item.tokens)} tokens`)}${saved ? x.toolsSaved(formatTokens(saved)) : ''}`)
  if (item.namesOnly) say(c.dim(`    ${x.namesOnly}`))
}

export async function context(ctl: Controller, flags: Flags): Promise<number> {
  const x = t().ctx
  const asked = parseAi(flagText(flags, 'ai'))
  const ais: Ai[] = asked && asked !== 'all' ? [asked] : ctl.present()
  if (!ais.length) {
    say(`  ${x.noAi(AIS.map((ai) => tilde(ctl.adapters[ai].folder)).join(', '))}`)
    return 0
  }
  if (flags.measure) {
    say(c.dim(`  ${x.measuring}`))
    const results = await ctl.measure(ais, { listSkipped: true })
    const label = (m: { name: string; plugin?: string }) => (m.plugin ? `${m.plugin} › ${m.name}` : m.name)
    for (const m of results) if (!m.skipped) say(m.error ? c.yellow(`    ${label(m)}: ${m.error}`) : `    ${label(m)}: ${x.tools(m.tools ?? 0)}`)
    // The same name in two AIs is listed once per reason.
    const skipped = (why: 'off' | 'remote' | 'untrusted') => [...new Set(results.filter((m) => m.skipped === why).map(label))].join(', ')
    const lines = [
      [skipped('off'), x.skippedOff],
      [skipped('remote'), x.skippedRemote],
      [skipped('untrusted'), x.skippedUntrusted],
    ] as const
    for (const [names, text] of lines) if (names) say(c.dim(`    ${text(names)}`))
  }
  const server = flagText(flags, 'tools')
  if (server !== undefined) {
    ctl.connectorTools(server, ais).forEach(showTools)
    say()
    return 0
  }
  const summaries = ctl.context(ais)
  say()
  say(`  ${c.bold(x.title)} ${c.dim(x.estimate)}`)
  for (const r of summaries) showSummary(r, { all: !!flags.all })
  const recs = ctl.recommendations(summaries)
  if (recs.length) {
    say()
    say('  ' + c.bold(x.spendLess))
    for (const r of recs.slice(0, 8)) {
      say(`    • ${AI_NAME[r.ai]}: ${r.text}`)
      if (r.command) say(c.dim(`      ${CLI} ${r.command}`))
    }
  }
  say()
  say(c.dim(`  ${x.profilesPerTask(CLI)}`))
  // A server (or a plugin's connector) still on the estimate: --measure gives the real cost.
  if (!flags.measure && summaries.some((r) => r.items.some((i) => (i.kind === 'mcp' || i.kind === 'plugin') && i.estimated && i.enabled))) say(c.dim(`  ${x.realCost(CLI)}`))
  say()
  return 0
}

export const cmdContext = (_rest: string[], flags: Flags) => context(openController(), flags)
