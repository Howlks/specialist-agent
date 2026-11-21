// specialist-agent perfil: liga só o que a tarefa usa (video, web, dados, jogos...) e guarda o resto na biblioteca.
// perfil --restaurar volta ao estado de antes do primeiro perfil.
import { NOME_IA, type IA } from '../../core/controlador/tipos.ts'
import type { Controlador } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { abrirControlador, lerIa } from '../controlador.ts'
import { CLI, c, say, tilde } from '../ui.ts'
import { mostrarMudanca } from './biblioteca.ts'

function listar(ctl: Controlador): number {
  const estado = ctl.biblioteca.ler().perfis
  const ativos = Object.entries(estado).map(([ia, e]) => `${NOME_IA[ia as IA]}: ${c.cyan(e!.ativo)}`)
  say()
  const x = t().perf
  say(`  ${c.bold(x.perfis)}${ativos.length ? x.ativo + ativos.join(', ') : c.dim(x.nenhumAtivo)}`)
  for (const p of ctl.perfis()) say(`    ${p.id.padEnd(10)} ${p.nome.padEnd(20)} ${c.dim(p.descricao)}`)
  const fixos = ctl.configPerfis().fixos
  say()
  say(c.dim(`  ${x.fixosLinha(fixos.length ? fixos.join(', ') : x.nenhum)}`))
  say(c.dim(`  ${x.ligar(CLI)}`))
  say(c.dim(`  ${x.voltar(CLI)}`))
  say(c.dim(`  ${x.fixar(CLI)}`))
  say(c.dim(`  ${x.mudar(`${tilde(ctl.amb.home)}/.specialist-agent/perfis.json`)}`))
  say()
  return 0
}

/** --ia não dito: o Claude Code (o primeiro atendido), ou a primeira IA que estiver no computador. */
function iasPedidas(ctl: Controlador, flags: Flags): IA[] {
  const pedida = lerIa(flagText(flags, 'ia'))
  if (pedida === 'todas') return ctl.presentes()
  if (pedida) return [pedida]
  const presentes = ctl.presentes()
  return [presentes.includes('claude') ? 'claude' : presentes[0] || 'claude']
}

export async function perfil(ctl: Controlador, rest: string[], flags: Flags): Promise<number> {
  const [nome, ...outros] = rest
  if (flags.restaurar) {
    if (nome) throw new UsageError(t().perf.restaurarSemNome)
    let nada = true
    for (const ia of iasPedidas(ctl, flags)) {
      const r = ctl.restaurar(ia, { simular: !!flags.simular })
      if (!r) continue
      nada = false
      mostrarMudanca(r)
    }
    if (nada) say(c.dim(`  ${t().perf.nenhumPerfilAtivo(CLI)}`))
    else if (!flags.simular) say(c.green(`\n  ✓ ${t().perf.voltou}`))
    say()
    return 0
  }
  if (!nome) return listar(ctl)
  const acao = nome.toLowerCase()
  if (acao === 'fixar' || acao === 'soltar') {
    if (!outros.length) throw new UsageError(t().perf.digaOQue(acao, CLI))
    const fixos = acao === 'fixar' ? ctl.fixar(outros) : ctl.soltar(outros)
    say(`  ${t().perf.fixos(fixos.length ? fixos.join(', ') : t().perf.nenhum)}`)
    return 0
  }
  if (outros.length) throw new UsageError(t().perf.umPorVez(outros.join(' ')))
  let erro = false
  for (const ia of iasPedidas(ctl, flags)) {
    const r = ctl.aplicarPerfil(nome, ia, { simular: !!flags.simular })
    mostrarMudanca(r)
    erro ||= r.erros.length > 0
  }
  if (!flags.simular) say(c.dim(`\n  ${t().perf.paraVoltar(CLI)}`))
  say()
  return erro ? 1 : 0
}

export const cmdPerfil = (rest: string[], flags: Flags) => perfil(abrirControlador(), rest, flags)
