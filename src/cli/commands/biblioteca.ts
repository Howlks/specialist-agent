// specialist-agent biblioteca: guarda itens fora do contexto (~/.specialist-agent/biblioteca) e devolve quando quiser.
// Nada é apagado: cada item vai com o caminho de volta no manifesto.
import { formatarTokens } from '../../core/controlador/tokens.ts'
import { NOME_IA, type IA, type ItemContexto } from '../../core/controlador/tipos.ts'
import type { Controlador, ResultadoMudanca } from '../../core/node/controlador/controlador.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { abrirControlador, lerIa } from '../controlador.ts'
import { CLI, c, say, tilde, wrap } from '../ui.ts'

const nomes = (lista: readonly ItemContexto[], max = 12) => {
  const n = lista.map((i) => i.nome)
  return n.length > max ? `${n.slice(0, max).join(', ')} e mais ${n.length - max}` : n.join(', ')
}

/** Mostra o que mudou (ou mudaria, com --simular). */
export function mostrarMudanca(r: ResultadoMudanca): void {
  const titulo = r.perfil ? `Perfil ${c.bold(r.perfil)} no ${NOME_IA[r.ia]}` : NOME_IA[r.ia]
  say()
  say(`  ${titulo}${r.simulado ? c.dim('  (simulação: nada mudou)') : ''}`)
  if (r.ligar.length) say(wrap(`${c.green('Liga')} (${r.ligar.length}): ${nomes(r.ligar)}`, 4))
  if (r.guardar.length) say(wrap(`${c.cyan('Guarda')} (${r.guardar.length}): ${nomes(r.guardar)}`, 4))
  if (r.fixos.length) say(wrap(c.dim(`Ficam (fixos ou com hooks): ${nomes(r.fixos)}`), 4))
  if (!r.ligar.length && !r.guardar.length) say(c.dim('    Nada a mudar.'))
  for (const e of r.erros) say(c.yellow(`    ! ${e.id}: ${e.erro}`))
  for (const x of r.roteador) say(c.dim(`    roteador: ${x.startsWith('- ') ? 'tirei ' + tilde(x.slice(2)) : tilde(x)}`))
  if (r.economia) say(`    ${r.economia > 0 ? c.green(`~${formatarTokens(r.economia)} tokens a menos`) : `~${formatarTokens(-r.economia)} tokens a mais`} por conversa.`)
  if (r.reiniciar && !r.simulado && (r.ligar.length || r.guardar.length)) say(c.dim(`    Conectores MCP, plugins e agentes mudam numa sessão nova do ${NOME_IA[r.ia]}.`))
}

function listar(ctl: Controlador, ias: readonly IA[]): number {
  let total = 0
  say()
  say(`  ${c.bold('Biblioteca')} ${c.dim(tilde(ctl.biblioteca.pasta))}`)
  for (const ia of ias) {
    const guardados = ctl.universo(ia).filter((i) => i.naBiblioteca)
    total += guardados.length
    if (!guardados.length) continue
    say()
    say(`  ${NOME_IA[ia]}`)
    for (const i of guardados) say(`    ${i.id.padEnd(48)} ${c.dim('~' + formatarTokens(i.custo ?? 0) + ' tokens')}`)
  }
  if (!total) say(c.dim('    Vazia. Tudo o que está instalado carrega em toda conversa.'))
  say()
  say(c.dim(`  Guardar:  ${CLI} biblioteca guardar <id ou nome> [--ia claude]   (ids em: ${CLI} contexto)`))
  say(c.dim(`  Devolver: ${CLI} biblioteca devolver <id ou nome>   ou   --todos`))
  say()
  return 0
}

const ACOES: Record<string, 'guardar' | 'devolver' | 'roteador' | 'listar'> = {
  guardar: 'guardar', adicionar: 'guardar', add: 'guardar', store: 'guardar',
  devolver: 'devolver', return: 'devolver',
  roteador: 'roteador', router: 'roteador',
  listar: 'listar', list: 'listar',
}

export async function biblioteca(ctl: Controlador, rest: string[], flags: Flags): Promise<number> {
  const [primeira, ...alvos] = rest
  const acao = primeira ? ACOES[primeira.toLowerCase()] : 'listar'
  if (!acao) throw new UsageError(`Ação desconhecida: ${primeira}. Use guardar, devolver ou roteador.`)
  const pedida = lerIa(flagText(flags, 'ia'))
  const ias = pedida && pedida !== 'todas' ? [pedida] : ctl.presentes()
  if (acao === 'listar') return listar(ctl, ias)
  if (acao === 'roteador') {
    for (const ia of ias) {
      const criados = ctl.garantirRoteador(ia, { projeto: !!flags.projeto })
      say(criados.length ? `  ${NOME_IA[ia]}: ${criados.map(tilde).join(', ')}` : c.dim(`  ${NOME_IA[ia]}: o roteador já estava lá.`))
    }
    return 0
  }
  if (!alvos.length && !flags.todos) throw new UsageError(`Diga o que ${acao}: ${CLI} biblioteca ${acao} <id ou nome>, ou --todos.`)
  const opcoes = { ia: pedida, todos: !!flags.todos, simular: !!flags.simular }
  const resultados = acao === 'guardar' ? ctl.guardar(alvos, opcoes) : ctl.devolver(alvos, opcoes)
  if (!resultados.length) say(c.dim(`  Nada para ${acao}.`))
  resultados.forEach(mostrarMudanca)
  say()
  return resultados.some((r) => r.erros.length) ? 1 : 0
}

export const cmdBiblioteca = (rest: string[], flags: Flags) => biblioteca(abrirControlador(), rest, flags)
