// Conector MCP do controlador: a IA acha e carrega, sob demanda, só o que a tarefa precisa (achar_skills,
// carregar_skill) e vê o que um perfil ligaria (ativar_perfil). Nenhuma ferramenta muda o disco, salvo ativar_perfil
// com o modo automático ligado pela pessoa.
import type { IA } from '../../core/controlador/tipos.ts'
import type { Controlador } from '../../core/node/controlador/controlador.ts'
import { abrirControlador } from '../controlador.ts'
import { TOOLS_CONTROLADOR, ferramentasDoControlador } from './controlador.ts'

// Sem copiar com spread: as descrições são getters que leem o idioma a cada uso.
export const TOOLS = TOOLS_CONTROLADOR

type Esquema = Record<string, unknown>
// Sem as descrições dos parâmetros: o esquema curto do modo compacto.
const semDescricoes = (e: unknown): unknown => {
  if (Array.isArray(e)) return e.map(semDescricoes)
  if (!e || typeof e !== 'object') return e
  return Object.fromEntries(Object.entries(e as Esquema).filter(([k, v]) => !(k === 'description' && typeof v === 'string')).map(([k, v]) => [k, semDescricoes(v)]))
}

/** A lista que vai no tools/list. No modo compacto, descrições curtas e sem as dos parâmetros (menos tokens em toda conversa). */
export const listaDeFerramentas = (compacto = false) =>
  TOOLS.map((t) => ({ name: t.name, description: compacto ? t.curta : t.description, inputSchema: compacto ? semDescricoes(t.inputSchema) : t.inputSchema }))

/** Resposta curta: sem campos vazios, nulos e dicas. */
export function podar(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(podar)
  if (!v || typeof v !== 'object') return v
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === 'tip' || k === 'dica') continue
    const y = podar(x)
    if (y === null || y === undefined || y === '' || (Array.isArray(y) && !y.length) || (typeof y === 'object' && !Array.isArray(y) && !Object.keys(y as object).length)) continue
    out[k] = y
  }
  return out
}

export interface ToolOptions {
  /** O controlador de contexto (no teste, um com a pasta falsa). Criado só no primeiro uso. */
  controlador?: () => Controlador
  /** A IA que chamou (do initialize do MCP); null enquanto o cliente é desconhecido. */
  ia?: () => IA | null
}

type Args = Record<string, unknown>
type Saida = Record<string, unknown>
export type Tools = Record<string, (args: Args) => Saida | Promise<Saida>>

/** Cada ferramenta devolve um objeto; o servidor transforma em texto JSON para o agente. */
export function createTools({ controlador = abrirControlador, ia = () => null }: ToolOptions = {}): Tools {
  let ctl: Controlador | null = null
  const getCtl = () => (ctl = ctl || controlador())
  return { ...ferramentasDoControlador(getCtl, ia) }
}
