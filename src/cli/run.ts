// Sends the typed command to the right module and handles usage errors.
import { t } from '../core/texts.ts'
import { COMMANDS, UsageError, checkFlags, parseArgs, type Command, type Flags } from './args.ts'
import { cmdAuto } from './commands/auto.ts'
import { cmdContext } from './commands/context.ts'
import { cmdHook } from './commands/hook.ts'
import { cmdLibrary } from './commands/library.ts'
import { cmdProfile } from './commands/profile.ts'
import { cmdSuggest, suggestHook } from './commands/suggest.ts'
import { readVersion } from './version.ts'
import { printHelp } from './help.ts'
import { runMcp } from './mcp/server.ts'
import { BRAND, CLI, fail, say } from './ui.ts'

/** No command: shows the help (or the version, with --version). */
function noCommand(flags: Flags, version: string): number {
  if (flags.version && !flags.help) {
    say(`${BRAND} ${version}`)
    return 0
  }
  printHelp(null, { version })
  return 0
}

function unknownCommand(first: string): number {
  fail(`  ${t().unknownCommand(first)}`)
  say(`  ${t().seeCommands(CLI)}`)
  return 1
}

async function execute(command: Command, rest: string[], flags: Flags, version: string): Promise<number> {
  switch (command) {
    case 'version':
      say(`${BRAND} ${version}`)
      return 0
    case 'mcp':
      return runMcp(version, { compact: !!flags.compact })
    case 'context':
      if (rest.length) throw new UsageError(t().contextTakesNoArgs(String(rest[0])))
      return cmdContext(rest, flags)
    case 'library':
      return cmdLibrary(rest, flags)
    case 'profile':
      return cmdProfile(rest, flags)
    case 'suggest':
      return flags.hook ? suggestHook() : cmdSuggest(rest, flags)
    case 'hook':
      return cmdHook(rest, flags)
    case 'auto':
      return cmdAuto(rest, flags)
    default:
      return 1
  }
}

/** `suggest --hook`: Claude Code calls it on every message and it can never block, not even on a wrong option. */
const isHookCall = (argv: readonly string[]) => COMMANDS[String(argv[0] ?? '').toLowerCase()] === 'suggest' && argv.some((a) => a === '--hook' || a === '--gancho')

export async function run(argv: readonly string[]): Promise<number> {
  if (isHookCall(argv)) return suggestHook()
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (err) {
    fail('  ' + (err instanceof Error ? err.message : String(err)))
    say(`  ${t().seeHelp(CLI)}`)
    return 1
  }
  const { positional, flags } = parsed
  const [first, ...rest] = positional
  const version = readVersion()
  if (!first) return noCommand(flags, version)
  const command = COMMANDS[first.toLowerCase()]
  if (!command) return unknownCommand(first)
  if (command === 'help' || flags.help) {
    const topic = command === 'help' ? COMMANDS[String(rest[0] || '').toLowerCase()] : command
    printHelp(topic, { version })
    return 0
  }
  try {
    checkFlags(command, flags)
    return await execute(command, rest, flags, version)
  } catch (err) {
    if (err instanceof UsageError) {
      fail('  ' + err.message)
      say(`  ${t().seeHelp(CLI, command)}`)
      return 1
    }
    if (err instanceof Error && 'userInput' in err) {
      fail('  ' + err.message)
      return 1
    }
    throw err
  }
}
