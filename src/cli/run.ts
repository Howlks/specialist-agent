// Distribui o comando digitado para o módulo certo e trata os erros de uso.
import { COMMANDS, UsageError, checkFlags, parseArgs, type Command, type Flags } from './args.ts'
import { cmdBiblioteca } from './commands/biblioteca.ts'
import { cmdContexto } from './commands/contexto.ts'
import { cmdPerfil } from './commands/perfil.ts'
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
  fail(`  Comando desconhecido: ${first}`)
  say(`  Veja os comandos: ${CLI} ajuda`)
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
      if (rest.length) throw new UsageError(`O comando contexto não recebe "${rest[0]}". Use --ia, --medir e --todos.`)
      return cmdContexto(rest, flags)
    case 'biblioteca':
      return cmdBiblioteca(rest, flags)
    case 'perfil':
      return cmdPerfil(rest, flags)
    default:
      return 1
  }
}

export async function run(argv: readonly string[]): Promise<number> {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (err) {
    fail('  ' + (err instanceof Error ? err.message : String(err)))
    say(`  Veja a ajuda: ${CLI} ajuda`)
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
      say(`  Veja a ajuda: ${CLI} ajuda ${command}`)
      return 1
    }
    if (err instanceof Error && 'userInput' in err) {
      fail('  ' + err.message)
      return 1
    }
    throw err
  }
}
