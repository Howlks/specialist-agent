// Argument parsing: English commands and options, with the Portuguese names as aliases.
import { t } from '../core/texts.ts'

export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

export type Command = 'mcp' | 'context' | 'library' | 'profile' | 'suggest' | 'hook' | 'auto' | 'help' | 'version'

export const COMMANDS: Record<string, Command> = {
  mcp: 'mcp', conector: 'mcp',
  context: 'context', contexto: 'context',
  library: 'library', biblioteca: 'library',
  profile: 'profile', profiles: 'profile', perfil: 'profile', perfis: 'profile',
  suggest: 'suggest', sugerir: 'suggest',
  hook: 'hook', gancho: 'hook',
  auto: 'auto', automatic: 'auto', automatico: 'auto', 'automático': 'auto',
  help: 'help', ajuda: 'help',
  version: 'version', versao: 'version', 'versão': 'version',
}

export type Flag = 'all' | 'simulate' | 'help' | 'version' | 'ai' | 'measure' | 'restore' | 'compact' | 'project' | 'hook' | 'yes'

/** Each option's names: the English one first, then the aliases. */
export const FLAGS: Record<Flag, string[]> = {
  all: ['all', 'todos'],
  simulate: ['simulate', 'dry-run', 'simular'],
  help: ['help', 'h', 'ajuda'],
  version: ['version', 'v', 'versao', 'versão'],
  ai: ['ai', 'ia'],
  measure: ['measure', 'medir'],
  restore: ['restore', 'restaurar'],
  compact: ['compact', 'compacto'],
  project: ['project', 'projeto'],
  hook: ['hook', 'gancho'],
  yes: ['yes', 'y', 'sim'],
}
const VALUE_FLAGS: Partial<Record<Flag, string>> = { ai: 'claude' }
const LOOKUP: Record<string, Flag> = Object.fromEntries((Object.entries(FLAGS) as [Flag, string[]][]).flatMap(([key, names]) => names.map((n) => [n, key])))

/** Options each command accepts (help and version work for all). */
const ALLOWED: Record<Command, Flag[]> = {
  mcp: ['compact'],
  context: ['ai', 'measure', 'all'],
  library: ['ai', 'all', 'simulate', 'project'],
  profile: ['ai', 'simulate', 'restore'],
  suggest: ['ai', 'hook'],
  hook: ['yes'],
  auto: ['yes'],
  help: [],
  version: [],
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
    if (!key) throw new UsageError(t().unknownOption(a))
    if (key in VALUE_FLAGS) {
      if (value === undefined) {
        value = argv[i + 1]
        if (value === undefined || String(value).startsWith('--')) throw new UsageError(t().missingValue(a, String(VALUE_FLAGS[key])))
        i++
      }
      flags[key] = String(value)
    } else {
      if (value !== undefined) throw new UsageError(t().optionTakesNoValue(name))
      flags[key] = true
    }
  }
  return { positional, flags }
}

export function checkFlags(command: Command, flags: Flags): void {
  const ok = new Set<string>([...(ALLOWED[command] || []), 'help', 'version'])
  const bad = Object.keys(flags).filter((k) => !ok.has(k))
  if (bad.length) throw new UsageError(t().optionNotForCommand(String(bad[0]), command))
}

/** The value of an option that takes text (or undefined). */
export const flagText = (flags: Flags, key: Flag): string | undefined => {
  const v = flags[key]
  return typeof v === 'string' ? v : undefined
}
