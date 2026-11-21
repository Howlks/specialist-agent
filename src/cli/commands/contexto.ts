// specialist-agent contexto: o que cada IA carrega em toda conversa, quanto custa em tokens e onde economizar.
import { formatarTokens } from '../../core/controlador/tokens.ts'
import { NOME_IA, type IA, type ItemContexto } from '../../core/controlador/tipos.ts'
import type { Controlador, Resumo } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { flagText, type Flags } from '../args.ts'
import { abrirControlador, lerIa } from '../controlador.ts'
import { CLI, c, say, tilde } from '../ui.ts'

const LINHAS = 12

/** Item de pasta que pertence a outra IA: o motivo é um destes textos (comparado no idioma atual, não por regex). */
function ehOutraIa(i: ItemContexto): boolean {
  const m = t().motivo
  return [m.pastaClaude, m.pastaCodex, m.pastaDividida].includes(i.motivo || '')
}

function estado(i: ItemContexto): string {
  const e = t().estado
  if (i.naBiblioteca) return c.cyan(e.biblioteca)
  if (!i.ligado) return c.dim(e.desligado)
  if (i.escopo === 'projeto') return c.dim(e.projeto)
  if (i.tipo === 'instrucoes') return c.dim(e.sempre)
  if (!i.gerenciavel) return c.dim(ehOutraIa(i) ? e.outraIa : e.fixo)
  return e.ligado
}

/** O id sem a IA e o tipo (que já aparecem na tabela); os comandos aceitam assim. */
const curto = (i: ItemContexto) => {
  const resto = i.id.slice(i.ia.length + 1)
  return resto.startsWith('projeto:') ? 'projeto:' + resto.slice('projeto:'.length + i.tipo.length + 1) : resto.slice(i.tipo.length + 1)
}
const cortar = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function mostrarResumo(r: Resumo, { todos = false }: { todos?: boolean } = {}): void {
  const x = t().ctx
  say()
  say(`  ${c.bold(r.nome)}  ${c.dim(tilde(r.pasta))}${r.perfil ? `   ${x.perfil}: ${c.cyan(r.perfil)}` : ''}`)
  const visiveis = r.itens.filter((i) => todos || i.tokens > 0 || i.naBiblioteca)
  const lista = todos ? visiveis : visiveis.slice(0, LINHAS)
  if (!r.itens.length) say(c.dim(`    ${x.nadaInstalado}`))
  else {
    const h = t().tabela
    say(c.dim(`    ${h.tokens.padStart(8)}  ${h.tipo.padEnd(13)}${h.item.padEnd(44)}${h.estado}`))
    for (const i of lista) {
      const tk = i.naBiblioteca ? c.dim(('(' + formatarTokens(i.custo ?? 0) + ')').padStart(8)) : (i.estimado && i.tokens ? '~' : '') + formatarTokens(i.tokens)
      say(`    ${i.naBiblioteca ? tk : tk.padStart(8)}  ${t().tipo[i.tipo]!.padEnd(13)}${cortar(curto(i), 43).padEnd(44)}${estado(i)}`)
    }
    const resto = visiveis.length - lista.length
    const zero = r.itens.length - visiveis.length
    if (resto > 0 || zero > 0) say(c.dim(`    ${x.veja([resto > 0 ? x.maisComCusto(resto) : '', zero > 0 ? x.semCusto(zero) : ''].filter(Boolean).join(x.e))}`))
  }
  say(`    ${x.sempreCarregado}: ${c.bold('~' + formatarTokens(r.total) + ' tokens')}${r.biblioteca.itens ? c.dim(`   ${x.naBiblioteca(r.biblioteca.itens, formatarTokens(r.biblioteca.tokens))}`) : ''}`)
}

export async function contexto(ctl: Controlador, flags: Flags): Promise<number> {
  const x = t().ctx
  const pedida = lerIa(flagText(flags, 'ia'))
  const ias: IA[] = pedida && pedida !== 'todas' ? [pedida] : ctl.presentes()
  if (!ias.length) {
    say(`  ${x.semIa(['~/.claude', '~/.cursor', '~/.codex'].join(', '))}`)
    return 0
  }
  if (flags.medir) {
    say(c.dim(`  ${x.medindo}`))
    for (const m of await ctl.medir(ias)) say(m.erro ? c.yellow(`    ${m.nome}: ${m.erro}`) : `    ${m.nome}: ${x.ferramentas(m.ferramentas ?? 0)}`)
  }
  const resumos = ctl.contexto(ias)
  say()
  say(`  ${c.bold(x.titulo)} ${c.dim(x.estimativa)}`)
  for (const r of resumos) mostrarResumo(r, { todos: !!flags.todos })
  const recs = ctl.recomendacoes(resumos)
  if (recs.length) {
    say()
    say('  ' + c.bold(x.gastarMenos))
    for (const r of recs.slice(0, 8)) {
      say(`    • ${NOME_IA[r.ia]}: ${r.texto}`)
      if (r.comando) say(c.dim(`      ${CLI} ${r.comando}`))
    }
  }
  say()
  say(c.dim(`  ${x.perfisPorTarefa(CLI)}`))
  if (!flags.medir && resumos.some((r) => r.itens.some((i) => i.estimado && i.ligado))) say(c.dim(`  ${x.custoReal(CLI)}`))
  say()
  return 0
}

export const cmdContexto = (_rest: string[], flags: Flags) => contexto(abrirControlador(), flags)
