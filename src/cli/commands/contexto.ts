// specialist-agent contexto: o que cada IA carrega em toda conversa, quanto custa em tokens e onde economizar.
import { formatarTokens } from '../../core/controlador/tokens.ts'
import { NOME_IA, type IA, type ItemContexto } from '../../core/controlador/tipos.ts'
import type { Controlador, Resumo } from '../../core/node/controlador/controlador.ts'
import { flagText, type Flags } from '../args.ts'
import { abrirControlador, lerIa } from '../controlador.ts'
import { CLI, c, say, tilde } from '../ui.ts'

const LINHAS = 12

const TIPO: Record<string, string> = { skill: 'skill', agente: 'agente', comando: 'comando', plugin: 'plugin', mcp: 'mcp', regra: 'regra', instrucoes: 'instruções' }

function estado(i: ItemContexto): string {
  if (i.naBiblioteca) return c.cyan('biblioteca')
  if (!i.ligado) return c.dim('desligado')
  if (i.escopo === 'projeto') return c.dim('projeto')
  if (i.tipo === 'instrucoes') return c.dim('sempre')
  if (!i.gerenciavel) return c.dim(/^pasta /.test(i.motivo || '') ? 'outra IA' : 'fixo')
  return 'ligado'
}

/** O id sem a IA e o tipo (que já aparecem na tabela); os comandos aceitam assim. */
const curto = (i: ItemContexto) => {
  const resto = i.id.slice(i.ia.length + 1)
  return resto.startsWith('projeto:') ? 'projeto:' + resto.slice('projeto:'.length + i.tipo.length + 1) : resto.slice(i.tipo.length + 1)
}
const cortar = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function mostrarResumo(r: Resumo, { todos = false }: { todos?: boolean } = {}): void {
  say()
  say(`  ${c.bold(r.nome)}  ${c.dim(tilde(r.pasta))}${r.perfil ? `   perfil: ${c.cyan(r.perfil)}` : ''}`)
  const visiveis = r.itens.filter((i) => todos || i.tokens > 0 || i.naBiblioteca)
  const lista = todos ? visiveis : visiveis.slice(0, LINHAS)
  if (!r.itens.length) say(c.dim('    Nada instalado.'))
  else {
    say(c.dim(`    ${'tokens'.padStart(8)}  ${'tipo'.padEnd(11)}${'item'.padEnd(44)}estado`))
    for (const i of lista) {
      const t = i.naBiblioteca ? c.dim(('(' + formatarTokens(i.custo ?? 0) + ')').padStart(8)) : (i.estimado && i.tokens ? '~' : '') + formatarTokens(i.tokens)
      say(`    ${i.naBiblioteca ? t : t.padStart(8)}  ${TIPO[i.tipo]!.padEnd(11)}${cortar(curto(i), 43).padEnd(44)}${estado(i)}`)
    }
    const resto = visiveis.length - lista.length
    const zero = r.itens.length - visiveis.length
    if (resto > 0 || zero > 0) say(c.dim(`    ${[resto > 0 ? `mais ${resto} com custo` : '', zero > 0 ? `${zero} sem custo` : ''].filter(Boolean).join(' e ')}: veja com --todos`))
  }
  say(`    Sempre carregado: ${c.bold('~' + formatarTokens(r.total) + ' tokens')}${r.biblioteca.itens ? c.dim(`   na biblioteca: ${r.biblioteca.itens} (~${formatarTokens(r.biblioteca.tokens)})`) : ''}`)
}

export async function contexto(ctl: Controlador, flags: Flags): Promise<number> {
  const pedida = lerIa(flagText(flags, 'ia'))
  const ias: IA[] = pedida && pedida !== 'todas' ? [pedida] : ctl.presentes()
  if (!ias.length) {
    say(`  Não achei Claude Code, Cursor nem Codex neste computador (${['~/.claude', '~/.cursor', '~/.codex'].join(', ')}).`)
    return 0
  }
  if (flags.medir) {
    say(c.dim('  Medindo os conectores MCP (liga cada um, pede a lista de ferramentas e desliga)...'))
    for (const m of await ctl.medir(ias)) say(m.erro ? c.yellow(`    ${m.nome}: ${m.erro}`) : `    ${m.nome}: ${m.ferramentas} ferramentas`)
  }
  const resumos = ctl.contexto(ias)
  say()
  say(`  ${c.bold('Contexto que carrega em toda conversa')} ${c.dim('(estimativa: ~4 caracteres por token; ~ = conector ainda não medido)')}`)
  for (const r of resumos) mostrarResumo(r, { todos: !!flags.todos })
  const recs = ctl.recomendacoes(resumos)
  if (recs.length) {
    say()
    say('  ' + c.bold('Para gastar menos'))
    for (const r of recs.slice(0, 8)) {
      say(`    • ${NOME_IA[r.ia]}: ${r.texto}`)
      if (r.comando) say(c.dim(`      ${CLI} ${r.comando}`))
    }
  }
  say()
  say(c.dim(`  Perfis por tarefa (só o que a tarefa usa fica ligado): ${CLI} perfil`))
  if (!flags.medir && resumos.some((r) => r.itens.some((i) => i.estimado && i.ligado))) say(c.dim(`  Custo real dos conectores MCP: ${CLI} contexto --medir`))
  say()
  return 0
}

export const cmdContexto = (_rest: string[], flags: Flags) => contexto(abrirControlador(), flags)
