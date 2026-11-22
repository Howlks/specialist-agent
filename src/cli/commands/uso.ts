// specialist-agent uso: o que foi usado (skills, conectores, plugins, agentes e comandos), lido do histórico do
// Claude Code, por item e por projeto, com os itens que aparecem juntos e os instalados que ninguém usou.
// O histórico é lido só neste computador. Só grava o índice (~/.specialist-agent/uso.json), nunca texto de conversa.
import { CONVERSAS_MINIMAS, DIAS_PADRAO } from '../../core/controlador/uso.ts'
import type { Controlador, CombinacaoDeUso, ResumoDeUso, UsoDeItem } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { abrirControlador } from '../controlador.ts'
import { CLI, c, say, tilde } from '../ui.ts'

/** --dias N: número inteiro de 1 a 400 (o índice guarda 400 dias). */
export function lerDias(flags: Flags): number {
  const v = flagText(flags, 'dias')
  if (v === undefined) return DIAS_PADRAO
  if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 400) throw new UsageError(t().uso.diasInvalido(v))
  return Number(v)
}

const LIMITE_ITENS = 15
const LIMITE_PROJETOS = 8
const LIMITE_POR_PROJETO = 5
const LIMITE_COMBINACOES = 8

const rotulo = (i: UsoDeItem) => (i.instalado ? i.id : `${i.id} ${c.dim(`(${t().uso.foraDoInstalado})`)}`)
const nomes = (cb: CombinacaoDeUso) => cb.itens.map((i) => i.id).join(' + ')

/** Corta a lista no limite, a não ser com --todos, e diz quantos ficaram de fora. */
function cortar<T>(lista: readonly T[], limite: number, todos: boolean): { mostra: readonly T[]; resto: number } {
  const mostra = todos ? lista : lista.slice(0, limite)
  return { mostra, resto: lista.length - mostra.length }
}

const maisN = (resto: number) => (resto > 0 ? say(c.dim(`    ${t().uso.maisN(resto)}`)) : undefined)

function mostrarCombinacoes(lista: readonly CombinacaoDeUso[], todos: boolean, recuo = '    '): void {
  const x = t().uso
  if (!lista.length) {
    say(c.dim(`${recuo}${x.semCombinacoes(CONVERSAS_MINIMAS)}`))
    return
  }
  const { mostra, resto } = cortar(lista, LIMITE_COMBINACOES, todos)
  for (const cb of mostra) {
    say(`${recuo}${nomes(cb)}`)
    say(c.dim(`${recuo}  ${x.linhaCombinacao(cb.conversas, cb.ultimo)}`))
  }
  if (resto > 0) say(c.dim(`${recuo}${x.maisN(resto)}`))
}

export function mostrarUso(r: ResumoDeUso, todos: boolean): void {
  const x = t().uso
  say()
  say(`  ${c.bold(x.titulo(r.dias))}`)
  say(c.dim(`  ${x.local}`))
  say(c.dim(`  ${x.codex}`))
  say()
  if (!r.historico) {
    say(`  ${x.semHistorico(tilde(r.pasta))}`)
    say()
    return
  }
  if (!r.conversas) {
    say(`  ${x.semUso(r.dias)}`)
    say()
    return
  }
  say(`  ${x.resumo(r.conversas, r.projetos.length)}`)
  say()
  say(`  ${c.bold(x.porItem)}`)
  const itens = cortar(r.itens, LIMITE_ITENS, todos)
  for (const i of itens.mostra) {
    say(`    ${rotulo(i)}`)
    say(c.dim(`      ${x.linhaItem(i.usos, i.conversas, i.ultimo)}`))
  }
  maisN(itens.resto)
  say()
  say(`  ${c.bold(x.porProjeto)}`)
  const projetos = cortar(r.projetos, LIMITE_PROJETOS, todos)
  for (const p of projetos.mostra) {
    say(`    ${p.projeto ? tilde(p.projeto) : x.semProjeto}  ${c.dim(x.linhaProjeto(p.conversas))}`)
    const doProjeto = cortar(p.itens, LIMITE_POR_PROJETO, todos)
    for (const i of doProjeto.mostra) say(c.dim(`      ${i.id}  ${x.linhaItem(i.usos, i.conversas, i.ultimo)}`))
    if (doProjeto.resto > 0) say(c.dim(`      ${x.maisN(doProjeto.resto)}`))
  }
  maisN(projetos.resto)
  say()
  say(`  ${c.bold(x.combinacoes)}`)
  mostrarCombinacoes(r.combinacoes, todos)
  if (r.parados.length) {
    say()
    say(`  ${c.bold(x.parados(r.dias))}`)
    const parados = cortar(r.parados, LIMITE_ITENS, todos)
    for (const i of parados.mostra) say(`    ${i.id}  ${c.dim(`~${i.tokens} tokens`)}`)
    maisN(parados.resto)
    say(c.dim(`    ${x.paradosComo(CLI)}`))
  }
  say()
}

export function uso(ctl: Controlador, rest: string[], flags: Flags): number {
  if (rest.length) throw new UsageError(t().uso.naoRecebe(String(rest[0])))
  const r = ctl.usoDoClaude(lerDias(flags))
  if (flags.json) say(JSON.stringify(r, null, 2))
  else mostrarUso(r, !!flags.todos)
  return 0
}

export const cmdUso = (rest: string[], flags: Flags) => uso(abrirControlador(), rest, flags)
