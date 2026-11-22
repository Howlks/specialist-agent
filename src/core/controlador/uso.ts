// Uso aprendido do histórico: regras puras (rodam em qualquer lugar). Nada aqui toca o disco.
// Do histórico só saem ids de itens, contagens, datas e o caminho do projeto: nunca texto de conversa.
import type { ItemContexto } from './tipos.ts'

/** Janela padrão, em dias, de `uso`, de `perfil sugerir` e dos candidatos a ficar guardados. */
export const DIAS_PADRAO = 30
/** Quantos dias o índice guarda. */
export const DIAS_GUARDADOS = 400
/** Uma combinação só vale se aparece em pelo menos tantas conversas. */
export const CONVERSAS_MINIMAS = 2
/** Uma combinação tem no máximo tantos itens. */
export const ITENS_MAXIMOS = 6
/** No máximo tantas combinações propostas como perfil. */
export const MAX_SUGESTOES = 5

/** Dia local no formato 2026-11-01 (ou null se a data não vale). */
export function diaLocal(valor: string | number | undefined): string | null {
  const d = new Date(valor ?? '')
  if (Number.isNaN(d.getTime())) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

interface Linha {
  type?: string
  timestamp?: string
  message?: { content?: unknown }
}
interface Bloco {
  type?: string
  name?: unknown
  input?: { skill?: unknown; subagent_type?: unknown }
  text?: string
}

function chavesDasFerramentas(conteudo: Bloco[]): string[] {
  const chaves: string[] = []
  for (const c of conteudo) {
    if (!c || c.type !== 'tool_use' || typeof c.name !== 'string') continue
    if (c.name === 'Skill' && c.input?.skill) chaves.push('skill:' + String(c.input.skill).replace(/^\//, ''))
    else if ((c.name === 'Task' || c.name === 'Agent') && c.input?.subagent_type) chaves.push('agent:' + c.input.subagent_type)
    else if (c.name.startsWith('mcp__')) {
      const servidor = c.name.slice(5).split('__')[0] || ''
      const plugin = /^plugin_([^_]+(?:-[^_]+)*)_/.exec(servidor)
      chaves.push(plugin ? 'plugin:' + plugin[1] : 'mcp:' + servidor)
    }
  }
  return chaves
}

/**
 * Uma linha do histórico do Claude Code vira zero ou mais eventos "tipo:nome" (skill, agent, mcp, plugin, cmd).
 * Só os nomes ficam: nada do texto da conversa é guardado.
 */
export function eventosDaLinha(linha: string): { dia: string; chaves: string[] } | null {
  if (!linha.includes('"tool_use"') && !linha.includes('<command-name>')) return null
  let o: Linha
  try {
    o = JSON.parse(linha)
  } catch {
    return null
  }
  const dia = diaLocal(o.timestamp)
  if (!dia) return null
  const conteudo = o.message?.content
  let chaves: string[] = []
  if (o.type === 'assistant' && Array.isArray(conteudo)) chaves = chavesDasFerramentas(conteudo as Bloco[])
  else if (o.type === 'user') {
    const texto = typeof conteudo === 'string' ? conteudo : Array.isArray(conteudo) ? (conteudo as (string | Bloco)[]).map((c) => (typeof c === 'string' ? c : c?.text || '')).join(' ') : ''
    const m = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(texto)
    if (m) chaves = ['cmd:' + m[1]]
  }
  return chaves.length ? { dia, chaves } : null
}

/** O diretório de trabalho (cwd) que uma linha do histórico traz, se traz. */
export function projetoDaLinha(linha: string): string | null {
  const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(linha)
  if (!m) return null
  try {
    const v = JSON.parse(`"${m[1]}"`)
    return typeof v === 'string' && v ? v : null
  } catch {
    return null
  }
}

/** O que o índice guarda de cada arquivo do histórico. */
export interface RegistroArquivo {
  /** Até onde o arquivo já foi lido (em bytes). */
  deslocamento: number
  /** A pasta do projeto da conversa (cwd), se apareceu. */
  projeto?: string
  /** dia → chave → quantas vezes. */
  dias: Record<string, Record<string, number>>
  visto?: number
}

export interface IndiceUso {
  versao: 1
  /** Caminho relativo à pasta do histórico, com barras normais. */
  arquivos: Record<string, RegistroArquivo>
  atualizadoEm?: string
}

export const indiceVazio = (): IndiceUso => ({ versao: 1, arquivos: {} })

/** Uma conversa: a sessão e os subagentes dela são a mesma conversa. */
export function idDaConversa(arquivo: string): string {
  const partes = arquivo.split('/')
  return partes.slice(0, 2).join('/').replace(/\.jsonl$/, '')
}

export interface Conversa {
  id: string
  projeto: string | null
  /** chave → usos e último dia, só dentro da janela. */
  itens: Record<string, { usos: number; ultimo: string }>
}

/** As conversas do índice com algum uso nos últimos `dias` dias (contando hoje). */
export function conversasDoIndice(indice: IndiceUso, dias: number, agora: number): Conversa[] {
  const desde = diaLocal(agora - (Math.max(1, dias) - 1) * 864e5) || ''
  const porId = new Map<string, Conversa>()
  for (const [arquivo, rec] of Object.entries(indice.arquivos)) {
    const id = idDaConversa(arquivo)
    for (const [dia, chaves] of Object.entries(rec.dias)) {
      if (dia < desde) continue
      let c = porId.get(id)
      if (!c) porId.set(id, (c = { id, projeto: null, itens: {} }))
      for (const [k, n] of Object.entries(chaves)) {
        const x = (c.itens[k] ||= { usos: 0, ultimo: dia })
        x.usos += n
        if (dia > x.ultimo) x.ultimo = dia
      }
    }
    const c = porId.get(id)
    if (c && !c.projeto && rec.projeto) c.projeto = rec.projeto
  }
  return [...porId.values()].filter((c) => Object.keys(c.itens).length)
}

/** O último dia de uso de cada chave, em todo o índice (não só na janela). */
export function ultimoUso(indice: IndiceUso): Record<string, string> {
  const ultimo: Record<string, string> = {}
  for (const rec of Object.values(indice.arquivos)) for (const [dia, chaves] of Object.entries(rec.dias)) for (const k of Object.keys(chaves)) if (!ultimo[k] || dia > ultimo[k]!) ultimo[k] = dia
  return ultimo
}

/** O nome de conector como o Claude Code o escreve nas ferramentas: o que não é letra, número, _ ou - vira _. */
const normalizarServidor = (nome: string) => nome.replace(/[^a-zA-Z0-9_-]/g, '_')

/**
 * Liga as chaves do histórico aos itens instalados (um plugin responde pelas skills, comandos, agentes e conectores
 * dele). Chave sem item instalado devolve null.
 */
export function criarLigacaoDeUso(itens: readonly ItemContexto[]): (chave: string) => ItemContexto | null {
  const porTipo = (tipo: ItemContexto['tipo']) => new Map(itens.filter((i) => i.tipo === tipo).map((i) => [i.nome, i]))
  const skills = porTipo('skill')
  const comandos = porTipo('comando')
  const agentes = porTipo('agente')
  const plugins = new Map(itens.filter((i) => i.tipo === 'plugin').map((i) => [i.nome.split('@')[0]!, i]))
  const conectores = new Map(itens.filter((i) => i.tipo === 'mcp').map((i) => [normalizarServidor(i.nome), i]))
  const doPlugin = (nome: string) => (nome.includes(':') ? plugins.get(nome.split(':')[0]!) : undefined)
  return (chave) => {
    const i = chave.indexOf(':')
    const tipo = chave.slice(0, i)
    const nome = chave.slice(i + 1)
    if (tipo === 'skill') return doPlugin(nome) || skills.get(nome) || null
    if (tipo === 'cmd') return doPlugin(nome) || comandos.get(nome) || skills.get(nome) || null
    if (tipo === 'agent') return doPlugin(nome) || agentes.get(nome) || null
    if (tipo === 'mcp') return conectores.get(normalizarServidor(nome)) || null
    if (tipo === 'plugin') return plugins.get(nome) || null
    return null
  }
}

/** Uma conversa já com as chaves trocadas por ids de itens instalados (o resto sai). */
export interface ConversaDeItens {
  id: string
  projeto: string | null
  itens: Record<string, { usos: number; ultimo: string }>
}

export function conversasDeItens(conversas: readonly Conversa[], ligar: (chave: string) => ItemContexto | null): ConversaDeItens[] {
  const out: ConversaDeItens[] = []
  for (const c of conversas) {
    const itens: ConversaDeItens['itens'] = {}
    for (const [k, v] of Object.entries(c.itens)) {
      const item = ligar(k)
      if (!item) continue
      const x = (itens[item.id] ||= { usos: 0, ultimo: v.ultimo })
      x.usos += v.usos
      if (v.ultimo > x.ultimo) x.ultimo = v.ultimo
    }
    if (Object.keys(itens).length) out.push({ id: c.id, projeto: c.projeto, itens })
  }
  return out
}

export interface Combinacao {
  /** Ids dos itens, em ordem alfabética. */
  itens: string[]
  /** Em quantas conversas os itens apareceram todos juntos. */
  conversas: number
  /** O último dia em que apareceram juntos. */
  ultimo: string
}

/**
 * Quais itens aparecem juntos nas mesmas conversas. Parte de cada par que se repete em `minimo` conversas ou mais
 * e cresce com o item que mais conversas mantém, até `maximo` itens. Combinações repetidas, ou contidas noutra com
 * o mesmo número de conversas, saem. Mais conversas primeiro, depois mais itens, depois a mais recente.
 */
export function combinacoes(conversas: readonly ConversaDeItens[], { minimo = CONVERSAS_MINIMAS, maximo = ITENS_MAXIMOS }: { minimo?: number; maximo?: number } = {}): Combinacao[] {
  // Por conversa, só os itens mais usados: evita explodir em conversas com dezenas de itens.
  const lista = conversas.map((c) => ({ ...c, ids: Object.entries(c.itens).sort((a, b) => b[1].usos - a[1].usos || a[0].localeCompare(b[0])).slice(0, 40).map(([id]) => id) }))
  const tem = (c: (typeof lista)[number], id: string) => c.ids.includes(id)
  const pares = new Map<string, number>()
  for (const c of lista) {
    const ordem = [...c.ids].sort()
    for (let a = 0; a < ordem.length; a++) for (let b = a + 1; b < ordem.length; b++) pares.set(`${ordem[a]}\u0000${ordem[b]}`, (pares.get(`${ordem[a]}\u0000${ordem[b]}`) || 0) + 1)
  }
  const achadas = new Map<string, Combinacao>()
  for (const [par, n] of [...pares].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (n < minimo) break
    let atuais = lista.filter((c) => par.split('\u0000').every((id) => tem(c, id)))
    const set = par.split('\u0000')
    while (set.length < maximo) {
      const contagem = new Map<string, number>()
      for (const c of atuais) for (const id of c.ids) if (!set.includes(id)) contagem.set(id, (contagem.get(id) || 0) + 1)
      const melhor = [...contagem].filter(([, k]) => k >= minimo).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
      if (!melhor) break
      set.push(melhor[0])
      atuais = atuais.filter((c) => tem(c, melhor[0]))
    }
    const itens = [...set].sort()
    const ultimo = atuais.reduce((m, c) => itens.reduce((x, id) => (c.itens[id]!.ultimo > x ? c.itens[id]!.ultimo : x), m), '')
    achadas.set(itens.join('\u0000'), { itens, conversas: atuais.length, ultimo })
  }
  const todas = [...achadas.values()]
  const contida = (a: Combinacao, b: Combinacao) => a !== b && a.conversas === b.conversas && a.itens.length < b.itens.length && a.itens.every((id) => b.itens.includes(id))
  return todas
    .filter((a) => !todas.some((b) => contida(a, b)))
    .sort((a, b) => b.conversas - a.conversas || b.itens.length - a.itens.length || b.ultimo.localeCompare(a.ultimo) || a.itens.join().localeCompare(b.itens.join()))
}

/** As conversas agrupadas pelo projeto (null = sem projeto conhecido). */
export function porProjeto<T extends { projeto: string | null }>(conversas: readonly T[]): Map<string | null, T[]> {
  const out = new Map<string | null, T[]>()
  for (const c of conversas) out.set(c.projeto, [...(out.get(c.projeto) || []), c])
  return out
}

/** Um id de perfil válido (como o perfis.json aceita) a partir de um texto livre. */
export function idDePerfil(texto: string): string {
  const slug = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return (slug.slice(0, 32).replace(/-+$/, '') || 'uso')
}

/** Id de perfil que ainda não existe: o próprio, ou com -2, -3... (cabendo nos 32 caracteres). */
export function idLivre(base: string, usados: ReadonlySet<string>): string {
  if (!usados.has(base)) return base
  for (let n = 2; ; n++) {
    const sufixo = `-${n}`
    const id = base.slice(0, 32 - sufixo.length).replace(/-+$/, '') + sufixo
    if (!usados.has(id)) return id
  }
}

const PALAVRAS_FRACAS = new Set('with from that this have will your when then than into only also each other more most some such using used uses make made para como mais isso esta este você'.split(' '))

/**
 * As palavras que o gancho e o modo automático usam para achar o perfil numa tarefa: os termos dos nomes dos itens
 * e as palavras que mais se repetem nas descrições deles (até 12), para a tarefa "editar vídeo" achar o perfil
 * aprendido com a skill de vídeo.
 */
export function palavrasDoPerfil(itens: readonly { nome: string; descricao: string }[], projeto: string | null): string[] {
  const set = new Set<string>()
  for (const i of itens) for (const w of i.nome.toLowerCase().split(/[^a-z0-9]+/)) if (w.length > 2) set.add(w)
  const freq = new Map<string, number>()
  for (const i of itens) for (const w of new Set(i.descricao.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/))) if (w.length > 3 && !PALAVRAS_FRACAS.has(w)) freq.set(w, (freq.get(w) || 0) + 1)
  for (const [w] of [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12)) set.add(w)
  if (projeto) for (const w of projeto.toLowerCase().split(/[^a-z0-9]+/)) if (w.length > 2) set.add(w)
  return [...set]
}
