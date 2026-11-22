// specialist-agent perfil: liga só o que a tarefa usa (video, web, dados, jogos...) e guarda o resto na biblioteca.
// perfil --restaurar volta ao estado de antes do primeiro perfil.
import { NOME_IA, type IA } from '../../core/controlador/tipos.ts'
import { CONVERSAS_MINIMAS } from '../../core/controlador/uso.ts'
import { formatarTokens } from '../../core/controlador/tokens.ts'
import type { Controlador } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { abrirControlador, lerIa } from '../controlador.ts'
import { confirmou, naoConfirmou } from './gancho.ts'
import { lerDias } from './uso.ts'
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
  say(c.dim(`  ${x.aprender(CLI)}`))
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

const NOME_DA_OPCAO = { dias: '--dias', json: '--json', doUso: '--do-uso', sim: '--sim' } as const

/** As opções do uso aprendido só valem em `perfil sugerir` e `perfil criar`: nos outros usos, são erro. */
function soAceita(flags: Flags, validas: readonly (keyof typeof NOME_DA_OPCAO)[], comando: string): void {
  for (const k of Object.keys(NOME_DA_OPCAO) as (keyof typeof NOME_DA_OPCAO)[]) {
    if (flags[k] !== undefined && !validas.includes(k)) throw new UsageError(t().opcaoNaoServe(NOME_DA_OPCAO[k].slice(2), comando))
  }
}

/** perfil sugerir: até 5 perfis a partir do uso, com o que cada um economiza. Só lê o histórico. */
function sugerir(ctl: Controlador, flags: Flags): number {
  const dias = lerDias(flags)
  const lista = ctl.sugerirDoUso(dias)
  if (flags.json) {
    say(JSON.stringify(lista.map(({ perfil: _perfil, ...s }) => s), null, 2))
    return 0
  }
  const x = t().uso
  say()
  say(`  ${c.bold(x.sugTitulo(dias))}`)
  say(c.dim(`  ${x.local}`))
  say()
  if (!lista.length) say(`  ${x.sugNenhuma(CONVERSAS_MINIMAS)}`)
  for (const s of lista) {
    say(`  ${c.cyan(x.sugCabeca(s.numero, s.id))}`)
    say(`      ${s.itens.map((i) => i.id).join(' + ')}`)
    say(c.dim(`      ${s.projeto ? x.sugProjeto(tilde(s.projeto)) : x.sugGeral}`))
    say(c.dim(`      ${x.sugDetalhe(s.conversas, s.ultimo, formatarTokens(s.economia))}`))
    say(c.dim(`      ${x.sugCriar(CLI, s.numero)}`))
    say()
  }
  return 0
}

/**
 * perfil criar <nome> --do-uso <n>: mostra o que vai gravar em perfis.json e, só depois da confirmação (ou de --sim),
 * grava. Nada é aplicado: o perfil só passa a existir.
 */
async function criar(ctl: Controlador, outros: string[], flags: Flags): Promise<number> {
  const x = t().uso
  const [nome, ...sobra] = outros
  if (!nome) throw new UsageError(x.faltaNome(CLI))
  if (sobra.length) throw new UsageError(t().perf.umPorVez(sobra.join(' ')))
  const numero = flagText(flags, 'doUso')
  if (numero === undefined) throw new UsageError(x.faltaDoUso(CLI))
  const { sugestao, perfil: novo, arquivo } = ctl.prepararPerfilDoUso(nome, numero, lerDias(flags))
  const destino = tilde(arquivo)
  say()
  say(`  ${x.vaiGravar(destino)}`)
  say(c.cyan(`  ${x.linhaPerfil(novo.id, sugestao.itens.length, formatarTokens(sugestao.economia))}`))
  for (const i of sugestao.itens) say(`    ${i.id.padEnd(48)} ${c.dim('~' + formatarTokens(i.tokens) + ' tokens')}`)
  const { id, ...campos } = novo
  say(c.dim(JSON.stringify({ [id]: campos }, null, 2).replace(/^/gm, '    ')))
  say(c.dim(`  ${x.nadaAplicado}`))
  say()
  if (!(await confirmou(x.confirmar(destino), flags))) return naoConfirmou()
  ctl.gravarPerfilNovo(novo)
  say(c.green(`  ✓ ${x.criado(novo.id)}`))
  say(c.dim(`  ${x.proximo(CLI, novo.id)}`))
  say()
  return 0
}

export async function perfil(ctl: Controlador, rest: string[], flags: Flags): Promise<number> {
  const [nome, ...outros] = rest
  const acao0 = (nome || '').toLowerCase()
  if (acao0 === 'sugerir' || acao0 === 'suggest') {
    soAceita(flags, ['dias', 'json'], 'perfil sugerir')
    if (outros.length) throw new UsageError(t().perf.sobraSugerir(outros.join(' ')))
    if (flags.restaurar || flags.simular || flags.ia) throw new UsageError(t().opcaoNaoServe(flags.restaurar ? 'restaurar' : flags.simular ? 'simular' : 'ia', 'perfil sugerir'))
    return sugerir(ctl, flags)
  }
  if (acao0 === 'criar' || acao0 === 'create') {
    soAceita(flags, ['dias', 'doUso', 'sim'], 'perfil criar')
    if (flags.restaurar || flags.simular || flags.ia) throw new UsageError(t().opcaoNaoServe(flags.restaurar ? 'restaurar' : flags.simular ? 'simular' : 'ia', 'perfil criar'))
    return criar(ctl, outros, flags)
  }
  soAceita(flags, [], 'perfil')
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
