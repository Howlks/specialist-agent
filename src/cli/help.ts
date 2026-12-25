// Help texts, in the process language (the texts live in src/core/texts.ts).
import { t } from '../core/texts.ts'
import type { Command } from './args.ts'
import { c, say, BRAND, CLI } from './ui.ts'

const row = (cmd: string, desc: string, alias = '') => say(`    ${(cmd + '  ').padEnd(26)}${alias ? (desc + '  ').padEnd(64) + c.dim(alias) : desc}`)

function general(version: string) {
  const h = t().help
  say()
  say(`  ${c.bold(BRAND)} ${c.dim(version)}`)
  say('  ' + h.description)
  say('  ' + h.supports)
  say()
  say('  ' + c.bold(h.usage))
  say(`    ${CLI} ${h.usageArgs}`)
  say()
  say('  ' + c.bold(h.commands))
  row('context', h.cmdContext)
  row('library ' + h.argAction, h.cmdLibrary)
  row('profile ' + h.argName, h.cmdProfile)
  row('suggest ' + h.argTask, h.cmdSuggest)
  row('hook on|off|status', h.cmdHook)
  row('auto on|off|status', h.cmdAuto)
  row('mcp [--compact]', h.cmdMcp)
  row('help ' + h.argCommand, h.cmdHelp)
  row('version', h.cmdVersion, '--version')
  say()
  say('  ' + c.bold(h.examples))
  say(`    ${CLI} context`)
  say(`    ${CLI} profile video --simulate`)
  say(`    ${CLI} library store playwright --ai claude`)
  say()
  say(`  ${h.moreDetails(CLI)}`)
  say()
}

const TOPICS: Partial<Record<Command, () => void>> = {
  mcp() {
    const h = t().help
    say(`  ${c.bold(`${CLI} mcp`)}`)
    for (const l of h.mcp) say('  ' + l)
    say()
    say('  ' + c.bold(h.mcpConnect))
    say(`    claude mcp add --scope user specialist-context -- npx -y ${CLI} mcp`)
    say()
    say('  ' + c.bold(h.options))
    row('--compact', h.mcpCompact)
  },
  context() {
    const h = t().help
    say(`  ${c.bold(`${CLI} context [--ai <ai>] [--measure] [--tools ${h.argServer}] [--all]`)}`)
    for (const l of h.context) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--ai <ai>', h.contextAi)
    row('--measure', h.contextMeasure)
    row('--tools ' + h.argServer, h.contextTools)
    row('--all', h.contextAll)
  },
  library() {
    const h = t().help
    say(`  ${c.bold(`${CLI} library [store|return|router] ${h.argItems} ${h.argOptions}`)}`)
    for (const l of h.library) say('  ' + l)
    say()
    say('  ' + c.bold(h.actions))
    row(h.libNone, h.libList)
    row('store ' + h.argItemsRequired, h.libStore, 'add')
    row('return ' + h.argItemsRequired, h.libReturn, 'unstore')
    row('router', h.libRouter)
    say()
    say('  ' + c.bold(h.options))
    row('--ai <ai>', h.libAi)
    row('--all', h.libAll)
    row('--simulate', h.libSimulate, '--dry-run')
    row('--project', h.libProject)
    say()
    say('  ' + c.bold(h.examples))
    say(`    ${CLI} library store playwright --ai claude`)
    say(`    ${CLI} library return --all`)
  },
  profile() {
    const h = t().help
    say(`  ${c.bold(`${CLI} profile ${h.argName} [--ai <ai>] [--simulate] [--restore]`)}`)
    for (const l of h.profile) say('  ' + l)
    say()
    say('  ' + c.bold(h.examples))
    say(`    ${CLI} profile                      ${h.profileList}`)
    say(`    ${CLI} profile video --simulate     ${h.profileSimulate}`)
    say(`    ${CLI} profile web --ai all`)
    say(`    ${CLI} profile pin caveman          ${h.profilePin}`)
    say(`    ${CLI} profile --restore            ${h.profileRestore}`)
  },
  suggest() {
    const h = t().help
    say(`  ${c.bold(`${CLI} suggest ${h.argTask} [--ai <ai>] [--hook]`)}`)
    for (const l of h.suggest) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--ai <ai>', h.contextAi)
    row('--hook', h.suggestHook)
  },
  hook() {
    const h = t().help
    say(`  ${c.bold(`${CLI} hook on|off|status [--yes]`)}`)
    for (const l of h.hook) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--yes', h.hookYes, '-y')
  },
  auto() {
    const h = t().help
    say(`  ${c.bold(`${CLI} auto on|off|status [--yes]`)}  ${c.dim('automatic')}`)
    for (const l of h.auto) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--yes', h.autoYes, '-y')
  },
  version() {
    say(`  ${c.bold(`${CLI} version`)}  ${c.dim('--version')}`)
    say('  ' + t().help.version)
  },
}

export function printHelp(topic: Command | null | undefined, { version = '' }: { version?: string } = {}): void {
  const show = topic && topic !== 'help' ? TOPICS[topic] : undefined
  if (!show) return general(version)
  say()
  show()
  say()
}
