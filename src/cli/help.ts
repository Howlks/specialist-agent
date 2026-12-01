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
  row('context', h.cmdContext, 'contexto')
  row('library ' + h.argAction, h.cmdLibrary, 'biblioteca')
  row('profile ' + h.argName, h.cmdProfile, 'perfil')
  row('suggest ' + h.argTask, h.cmdSuggest, 'sugerir')
  row('hook on|off|status', h.cmdHook, 'gancho')
  row('auto on|off|status', h.cmdAuto, 'automatico')
  row('mcp [--compact]', h.cmdMcp)
  row('help ' + h.argCommand, h.cmdHelp, 'ajuda')
  row('version', h.cmdVersion, 'versao, --version')
  say()
  say('  ' + c.bold(h.examples))
  say(`    ${CLI} context`)
  say(`    ${CLI} profile video --simulate`)
  say(`    ${CLI} library store playwright --ai claude`)
  say()
  say(`  ${c.dim(h.aliases)}`)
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
    row('--compact', h.mcpCompact, '--compacto')
  },
  context() {
    const h = t().help
    say(`  ${c.bold(`${CLI} context [--ai <ai>] [--measure] [--all]`)}  ${c.dim('contexto')}`)
    for (const l of h.context) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--ai <ai>', h.contextAi, '--ia')
    row('--measure', h.contextMeasure, '--medir')
    row('--all', h.contextAll, '--todos')
  },
  library() {
    const h = t().help
    say(`  ${c.bold(`${CLI} library [store|return|router] ${h.argItems} ${h.argOptions}`)}  ${c.dim('biblioteca')}`)
    for (const l of h.library) say('  ' + l)
    say()
    say('  ' + c.bold(h.actions))
    row(h.libNone, h.libList)
    row('store ' + h.argItemsRequired, h.libStore, 'guardar')
    row('return ' + h.argItemsRequired, h.libReturn, 'devolver')
    row('router', h.libRouter, 'roteador')
    say()
    say('  ' + c.bold(h.options))
    row('--ai <ai>', h.libAi, '--ia')
    row('--all', h.libAll, '--todos')
    row('--simulate', h.libSimulate, '--simular, --dry-run')
    row('--project', h.libProject, '--projeto')
    say()
    say('  ' + c.bold(h.examples))
    say(`    ${CLI} library store playwright --ai claude`)
    say(`    ${CLI} library return --all`)
  },
  profile() {
    const h = t().help
    say(`  ${c.bold(`${CLI} profile ${h.argName} [--ai <ai>] [--simulate] [--restore]`)}  ${c.dim('perfil')}`)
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
    say(`  ${c.bold(`${CLI} suggest ${h.argTask} [--ai <ai>] [--hook]`)}  ${c.dim('sugerir')}`)
    for (const l of h.suggest) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--ai <ai>', h.contextAi, '--ia')
    row('--hook', h.suggestHook, '--gancho')
  },
  hook() {
    const h = t().help
    say(`  ${c.bold(`${CLI} hook on|off|status [--yes]`)}  ${c.dim('gancho')}`)
    for (const l of h.hook) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--yes', h.hookYes, '--sim')
  },
  auto() {
    const h = t().help
    say(`  ${c.bold(`${CLI} auto on|off|status [--yes]`)}  ${c.dim('automatico')}`)
    for (const l of h.auto) say('  ' + l)
    say()
    say('  ' + c.bold(h.options))
    row('--yes', h.autoYes, '--sim')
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
