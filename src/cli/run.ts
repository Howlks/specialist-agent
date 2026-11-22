// Distribui o comando digitado para o módulo certo e trata os erros de uso.
import { t } from '../core/textos.ts'
import { COMMANDS, UsageError, checkFlags, parseArgs, type Command, type Flags } from './args.ts'
import { cmdAutomatico } from './commands/automatico.ts'
import { cmdBiblioteca } from './commands/biblioteca.ts'
import { cmdContexto } from './commands/contexto.ts'
import { cmdGancho } from './commands/gancho.ts'
import { cmdPerfil } from './commands/perfil.ts'
import { cmdSugerir, sugerirGancho } from './commands/sugerir.ts'
import { cmdUso } from './commands/uso.ts'
import { readVersion } from './context.ts'
import { printHelp } from './help.ts'
import { runMcp } from './mcp/server.ts'
import { BRAND, CLI, fail, say } from './ui.ts'

/** Sem comando: mostra a ajuda (ou a versão, com --versao). */
function semComando(flags: Flags, version: string): number {
  if (flags.versao && !flags.ajuda) {
    say(`${BRAND} ${version}`)
    return 0
  }
  printHelp(null, { version })
  return 0
}

function comandoDesconhecido(first: string): number {
  fail(`  ${t().comandoDesconhecido(first)}`)
  say(`  ${t().vejaComandos(CLI)}`)
  return 1
}

async function executar(command: Command, rest: string[], flags: Flags, version: string): Promise<number> {
  switch (command) {
    case 'versao':
      say(`${BRAND} ${version}`)
      return 0
    case 'mcp':
      return runMcp(version, { compacto: !!flags.compacto })
    case 'contexto':
      if (rest.length) throw new UsageError(t().contextoNaoRecebe(String(rest[0])))
      return cmdContexto(rest, flags)
    case 'biblioteca':
      return cmdBiblioteca(rest, flags)
    case 'perfil':
      return cmdPerfil(rest, flags)
    case 'sugerir':
      return flags.gancho ? sugerirGancho() : cmdSugerir(rest, flags)
    case 'gancho':
      return cmdGancho(rest, flags)
    case 'automatico':
      return cmdAutomatico(rest, flags)
    case 'uso':
      return cmdUso(rest, flags)
    default:
      return 1
  }
}

/** `sugerir --gancho`: o Claude Code chama a cada mensagem e nunca pode ser bloqueado, nem por opção errada. */
const ehGancho = (argv: readonly string[]) => COMMANDS[String(argv[0] ?? '').toLowerCase()] === 'sugerir' && argv.some((a) => a === '--gancho' || a === '--hook')

export async function run(argv: readonly string[]): Promise<number> {
  if (ehGancho(argv)) return sugerirGancho()
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (err) {
    fail('  ' + (err instanceof Error ? err.message : String(err)))
    say(`  ${t().vejaAjuda(CLI)}`)
    return 1
  }
  const { positional, flags } = parsed
  const [first, ...rest] = positional
  const version = readVersion()
  if (!first) return semComando(flags, version)
  const command = COMMANDS[first.toLowerCase()]
  if (!command) return comandoDesconhecido(first)
  if (command === 'ajuda' || flags.ajuda) {
    const topic = command === 'ajuda' ? COMMANDS[String(rest[0] || '').toLowerCase()] : command
    printHelp(topic, { version })
    return 0
  }
  try {
    checkFlags(command, flags)
    return await executar(command, rest, flags, version)
  } catch (err) {
    if (err instanceof UsageError) {
      fail('  ' + err.message)
      say(`  ${t().vejaAjuda(CLI, command)}`)
      return 1
    }
    if (err instanceof Error && 'userInput' in err) {
      fail('  ' + err.message)
      return 1
    }
    throw err
  }
}
