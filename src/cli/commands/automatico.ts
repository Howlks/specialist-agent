// specialist-agent automatico ligar|desligar|status: o modo automático. Ligado, o gancho aplica sozinho o perfil de
// confiança alta. Ligar pede confirmação no terminal (ou --sim, a confirmação de antemão); desligar não pede.
import { estadoGancho } from '../../core/node/controlador/gancho.ts'
import type { Controlador } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { UsageError, type Flags } from '../args.ts'
import { abrirControlador } from '../controlador.ts'
import { CLI, c, say } from '../ui.ts'
import { confirmou, naoConfirmou } from './gancho.ts'

const ACOES: Record<string, 'ligar' | 'desligar' | 'status'> = {
  ligar: 'ligar', on: 'ligar', enable: 'ligar',
  desligar: 'desligar', off: 'desligar', disable: 'desligar',
  status: 'status',
}

/** A data como a pessoa lê (a do computador dela); texto vazio se não há. */
const quando = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString() : '')

/** O gancho não está ligado nem pelo plugin? Só avisa; um settings.json ilegível não impede nada. */
function semGancho(ctl: Controlador): boolean {
  try {
    const g = estadoGancho(ctl.amb)
    return !g.ligado && !g.plugin
  } catch {
    return false
  }
}

export async function automatico(ctl: Controlador, rest: string[], flags: Flags): Promise<number> {
  const [primeira, ...sobra] = rest
  const x = t().aut
  if (!primeira) throw new UsageError(x.digaAcao(CLI))
  const acao = ACOES[primeira.toLowerCase()]
  if (!acao) throw new UsageError(x.acaoDesconhecida(primeira))
  if (sobra.length) throw new UsageError(x.acaoDesconhecida(sobra[0]!))
  const estado = ctl.automatico()
  if (acao === 'status') {
    say(`  ${estado.automatico ? c.green(x.ligado(quando(estado.desde))) : x.desligado}`)
    if (estado.automatico) {
      if (estado.ultimaTroca) say(c.dim(`  ${x.ultimaTroca(quando(estado.ultimaTroca))}`))
      say(c.dim(`  ${x.paraDesfazer(CLI)}`))
      if (semGancho(ctl)) say(c.dim(`  ${x.semGancho(CLI)}`))
    }
    return 0
  }
  if (acao === 'ligar') {
    if (estado.automatico) {
      say(c.dim(`  ${x.jaLigado}`))
      return 0
    }
    if (!(await confirmou(x.confirmarLigar(CLI), flags))) return naoConfirmou()
    ctl.ligarAutomatico()
    say(c.green(`  ✓ ${x.ligado('')}`))
    say(c.dim(`  ${x.paraDesfazer(CLI)}`))
    if (semGancho(ctl)) say(c.dim(`  ${x.semGancho(CLI)}`))
    return 0
  }
  if (!estado.automatico) {
    say(c.dim(`  ${x.jaDesligado}`))
    return 0
  }
  ctl.desligarAutomatico()
  say(c.green(`  ✓ ${x.desligado}`))
  say(c.dim(`  ${x.paraDesfazer(CLI)}`))
  return 0
}

export const cmdAutomatico = (rest: string[], flags: Flags) => automatico(abrirControlador(), rest, flags)
