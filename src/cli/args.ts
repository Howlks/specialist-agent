// Leitura dos argumentos: comandos em português com apelidos em inglês.
import { t } from '../core/textos.ts'

export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

export type Command = 'mcp' | 'contexto' | 'biblioteca' | 'perfil' | 'sugerir' | 'gancho' | 'automatico' | 'uso' | 'ajuda' | 'versao'

export const COMMANDS: Record<string, Command> = {
  mcp: 'mcp', conector: 'mcp',
  contexto: 'contexto', context: 'contexto',
  biblioteca: 'biblioteca', library: 'biblioteca',
  perfil: 'perfil', perfis: 'perfil', profile: 'perfil',
  sugerir: 'sugerir', suggest: 'sugerir',
  gancho: 'gancho', hook: 'gancho',
  automatico: 'automatico', 'automático': 'automatico', automatic: 'automatico',
  uso: 'uso', usage: 'uso',
  ajuda: 'ajuda', help: 'ajuda',
  versao: 'versao', 'versão': 'versao', version: 'versao',
}

export type Flag = 'todos' | 'simular' | 'ajuda' | 'versao' | 'ia' | 'medir' | 'restaurar' | 'compacto' | 'projeto' | 'gancho' | 'sim' | 'dias' | 'json' | 'doUso'

const FLAGS: Record<Flag, string[]> = {
  todos: ['todos', 'all'],
  simular: ['simular', 'dry-run'],
  ajuda: ['ajuda', 'help', 'h'],
  versao: ['versao', 'versão', 'version', 'v'],
  ia: ['ia', 'ai'],
  medir: ['medir', 'measure'],
  restaurar: ['restaurar', 'restore'],
  compacto: ['compacto', 'compact'],
  projeto: ['projeto', 'project'],
  gancho: ['gancho', 'hook'],
  sim: ['sim', 'yes', 'y'],
  dias: ['dias', 'days'],
  json: ['json'],
  doUso: ['do-uso', 'from-usage'],
}
const VALUE_FLAGS: Partial<Record<Flag, string>> = { ia: 'claude', dias: '30', doUso: '1' }
const LOOKUP: Record<string, Flag> = Object.fromEntries(
  (Object.entries(FLAGS) as [Flag, string[]][]).flatMap(([key, names]) => names.map((n) => [n, key])),
)

/** Opções que cada comando aceita (ajuda e versão valem para todos). */
const ALLOWED: Record<Command, Flag[]> = {
  mcp: ['compacto'],
  contexto: ['ia', 'medir', 'todos'],
  biblioteca: ['ia', 'todos', 'simular', 'projeto'],
  perfil: ['ia', 'simular', 'restaurar', 'dias', 'json', 'doUso', 'sim'],
  sugerir: ['ia', 'gancho'],
  gancho: ['sim'],
  automatico: ['sim'],
  uso: ['dias', 'json', 'todos'],
  ajuda: [],
  versao: [],
}

export type Flags = Partial<Record<Flag, string | true>>

export function parseArgs(argv: readonly string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = []
  const flags: Flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i])
    if (a === '--') {
      positional.push(...argv.slice(i + 1).map(String))
      break
    }
    let name: string
    let value: string | undefined
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      name = eq > 2 ? a.slice(2, eq) : a.slice(2)
      if (eq > 2) value = a.slice(eq + 1)
    } else if (/^-[A-Za-z]$/.test(a)) name = a.slice(1)
    else {
      positional.push(a)
      continue
    }
    const key = LOOKUP[name.toLowerCase()]
    if (!key) throw new UsageError(t().opcaoDesconhecida(a))
    if (key in VALUE_FLAGS) {
      if (value === undefined) {
        value = argv[i + 1]
        if (value === undefined || String(value).startsWith('--')) throw new UsageError(t().faltaValor(a, String(VALUE_FLAGS[key])))
        i++
      }
      flags[key] = String(value)
    } else {
      if (value !== undefined) throw new UsageError(t().opcaoSemValor(name))
      flags[key] = true
    }
  }
  return { positional, flags }
}

export function checkFlags(command: Command, flags: Flags): void {
  const ok = new Set<string>([...(ALLOWED[command] || []), 'ajuda', 'versao'])
  const bad = Object.keys(flags).filter((k) => !ok.has(k))
  if (bad.length) throw new UsageError(t().opcaoNaoServe(String(bad[0]), command))
}

/** Valor de uma opção que recebe texto (ou undefined). */
export const flagText = (flags: Flags, key: Flag): string | undefined => {
  const v = flags[key]
  return typeof v === 'string' ? v : undefined
}
