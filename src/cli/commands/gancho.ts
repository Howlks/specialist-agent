// specialist-agent gancho ligar|desligar|status: o gancho UserPromptSubmit no ~/.claude/settings.json de quem usa o
// Claude Code sem o plugin. Só muda o arquivo depois de a pessoa confirmar no terminal (ou com --sim).
import { estadoGancho, mudarGancho } from '../../core/node/controlador/gancho.ts'
import type { Ambiente } from '../../core/node/controlador/adaptador.ts'
import { t } from '../../core/textos.ts'
import { UsageError, type Flags } from '../args.ts'
import { abrirControlador } from '../controlador.ts'
import { CLI, ask, c, isInteractive, isYes, say, tilde } from '../ui.ts'

const ACOES: Record<string, 'ligar' | 'desligar' | 'status'> = {
  ligar: 'ligar', on: 'ligar', enable: 'ligar',
  desligar: 'desligar', off: 'desligar', disable: 'desligar',
  status: 'status',
}

/** Confirma no terminal. --sim é a confirmação dada de antemão; sem terminal e sem --sim, não confirma. */
export async function confirmou(pergunta: string, flags: Flags): Promise<boolean> {
  if (flags.sim) return true
  if (!isInteractive()) {
    say(c.yellow(`  ${t().gan.semTerminal}`))
    return false
  }
  return isYes(await ask(`  ${pergunta}`))
}

/** Nada foi gravado. Sem terminal para perguntar é falha de uso (1); dizer não é escolha (0). */
export const naoConfirmou = (): number => {
  say(c.dim(`  ${t().gan.nada}`))
  return isInteractive() ? 0 : 1
}

export async function gancho(amb: Ambiente, rest: string[], flags: Flags): Promise<number> {
  const [primeira, ...sobra] = rest
  if (!primeira) throw new UsageError(t().gan.digaAcao(CLI))
  const acao = ACOES[primeira.toLowerCase()]
  if (!acao) throw new UsageError(t().gan.acaoDesconhecida(primeira))
  if (sobra.length) throw new UsageError(t().gan.acaoDesconhecida(sobra[0]!))
  const g = t().gan
  const e = estadoGancho(amb)
  const arquivo = tilde(e.arquivo)
  if (acao === 'status') {
    say(`  ${e.ligado ? c.green(g.ligado(arquivo)) : g.jaDesligado(arquivo)}`)
    if (e.plugin) say(c.dim(`  ${g.plugin}`))
    if (e.ligado) say(c.dim(`  ${g.precisaPacote}`))
    return 0
  }
  if (acao === 'ligar') {
    if (e.plugin) {
      say(c.dim(`  ${g.plugin}`))
      return 0
    }
    if (e.ligado) {
      say(c.dim(`  ${g.jaLigado(arquivo)}`))
      return 0
    }
    if (!(await confirmou(g.confirmarLigar(arquivo), flags))) return naoConfirmou()
    mudarGancho(amb, true)
    say(c.green(`  ✓ ${g.ligado(arquivo)}`))
    say(c.dim(`  ${g.precisaPacote}`))
    return 0
  }
  if (!e.ligado) {
    say(c.dim(`  ${g.jaDesligado(arquivo)}`))
    return 0
  }
  if (!(await confirmou(g.confirmarDesligar(arquivo), flags))) return naoConfirmou()
  mudarGancho(amb, false)
  say(c.green(`  ✓ ${g.desligado(arquivo)}`))
  return 0
}

export const cmdGancho = (rest: string[], flags: Flags) => gancho(abrirControlador().amb, rest, flags)
