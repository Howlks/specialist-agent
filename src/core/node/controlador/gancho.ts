// O gancho UserPromptSubmit no ~/.claude/settings.json de quem usa o Claude Code sem o plugin.
// Mexe só na entrada do gancho; o resto do arquivo fica como está. settings.json que não dá para ler nunca é regravado.
import { COMANDO_GANCHO_PORTATIL } from '../../controlador/gancho.ts'
import { NOME_CONECTOR } from '../../controlador/roteador.ts'
import { t } from '../../textos.ts'
import type { Ambiente } from './adaptador.ts'
import { ErroArquivo, lerConfigJson, lerJson } from './arquivos.ts'
import { gravarJsonComo } from './biblioteca.ts'
import { pastasClaude } from './claude.ts'

type Objeto = Record<string, unknown>
const ehObjeto = (v: unknown): v is Objeto => !!v && typeof v === 'object' && !Array.isArray(v)

/** Um gancho de comando que é o nosso (o do settings.json ou o do plugin). */
const ehNosso = (h: unknown): boolean => {
  const c = ehObjeto(h) ? h.command : null
  return typeof c === 'string' && c.includes('specialist-agent') && /\bsugerir\b/.test(c) && c.includes('--gancho')
}

const entradasDe = (settings: Objeto): unknown[] => {
  const ganchos = settings.hooks
  const lista = ehObjeto(ganchos) ? ganchos.UserPromptSubmit : undefined
  return Array.isArray(lista) ? lista : []
}

const temNosso = (settings: Objeto) => entradasDe(settings).some((e) => ehObjeto(e) && Array.isArray(e.hooks) && e.hooks.some(ehNosso))

export interface EstadoGancho {
  arquivo: string
  /** A entrada está no settings.json. */
  ligado: boolean
  /** O plugin specialist-agent está instalado e ligado: o gancho vem dele. */
  plugin: boolean
}

/** O plugin do Claude Code (id com o nome specialist-agent) instalado e não desligado. */
function pluginLigado(amb: Ambiente): boolean {
  const p = pastasClaude(amb)
  const instalados = Object.keys(lerJson<{ plugins?: Record<string, unknown> }>(p.plugins, {}).plugins || {})
  const ligados = lerJson<{ enabledPlugins?: Record<string, boolean> }>(p.settings, {}).enabledPlugins || {}
  return instalados.some((id) => id.split('@')[0] === NOME_CONECTOR && ligados[id] !== false)
}

/** Só lê. settings.json ilegível para com o caminho no erro. */
export function estadoGancho(amb: Ambiente): EstadoGancho {
  const arquivo = pastasClaude(amb).settings
  return { arquivo, ligado: temNosso(lerConfigJson(arquivo)), plugin: pluginLigado(amb) }
}

/**
 * Põe (ligar) ou tira (desligar) só a entrada do gancho. Devolve false quando já estava assim e nada foi gravado.
 * Grava com a cópia .sa-bak e o recuo e a quebra de linha que o arquivo já tinha.
 */
export function mudarGancho(amb: Ambiente, ligar: boolean): boolean {
  const arquivo = pastasClaude(amb).settings
  const settings = lerConfigJson(arquivo)
  if (temNosso(settings) === ligar) return false
  const ganchos = settings.hooks
  const lista = ehObjeto(ganchos) ? ganchos.UserPromptSubmit : undefined
  if ((ganchos !== undefined && !ehObjeto(ganchos)) || (lista !== undefined && !Array.isArray(lista))) throw new ErroArquivo(t().gan.formatoInesperado(arquivo))
  const todos: Objeto = ehObjeto(ganchos) ? { ...ganchos } : {}
  if (ligar) {
    todos.UserPromptSubmit = [...(Array.isArray(lista) ? lista : []), { hooks: [{ type: 'command', command: COMANDO_GANCHO_PORTATIL }] }]
    settings.hooks = todos
  } else {
    // Tira só o nosso gancho; a entrada que ficar vazia sai, e as chaves vazias também.
    const entradas = entradasDe(settings).flatMap((e) => {
      if (!ehObjeto(e) || !Array.isArray(e.hooks) || !e.hooks.some(ehNosso)) return [e]
      const resto = e.hooks.filter((h) => !ehNosso(h))
      return resto.length ? [{ ...e, hooks: resto }] : []
    })
    if (entradas.length) todos.UserPromptSubmit = entradas
    else delete todos.UserPromptSubmit
    if (Object.keys(todos).length) settings.hooks = todos
    else delete settings.hooks
  }
  gravarJsonComo(arquivo, settings, new Set())
  return true
}
