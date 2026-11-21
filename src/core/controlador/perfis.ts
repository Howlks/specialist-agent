// Perfis: conjuntos de itens por tarefa (vídeo, web, dados, jogos...). Os padrões vêm dos temas do catálogo;
// a pessoa muda ou cria outros em ~/.specialist-agent/perfis.json.
import type { Catalog } from '../types.ts'
import { t } from '../textos.ts'
import { buscar, criarIndice, termos } from './ranking.ts'
import type { ConfigPerfis, Perfil } from './tipos.ts'

interface Base {
  tema?: string
  nome: string
  descricao: string
  categorias: string
  palavras: string
}

// Tema do catálogo → perfil. "dados" não tem tema no catálogo e entra pelas palavras.
const BASE: Record<string, Base> = {
  video: {
    tema: 'midia',
    nome: 'Vídeo',
    descricao: 'Vídeo, animação, voz, legenda, imagem e música',
    categorias: 'video anim img voz dub legenda avatar musica youtube',
    palavras: 'video animacao animation motion remotion ffmpeg render voz voice tts audio legenda subtitle caption musica music imagem image youtube shorts editar edit',
  },
  web: {
    tema: 'design',
    nome: 'Web',
    descricao: 'Sites, apps, design e interface',
    categorias: 'design sites',
    palavras: 'web site website frontend react nextjs vue svelte css tailwind html ui ux design figma layout landing componente component navegador browser playwright pagina',
  },
  dados: {
    nome: 'Dados',
    descricao: 'Planilhas, bancos de dados, SQL, gráficos e análise',
    categorias: 'docs',
    palavras: 'dados data sql database banco postgres mysql sqlite supabase csv excel xlsx planilha spreadsheet pandas analytics analise grafico chart dashboard bigquery etl notebook jupyter',
  },
  jogos: {
    tema: 'jogos',
    nome: 'Jogos',
    descricao: 'Jogos, engines e arte de jogo',
    categorias: 'jogos pixel',
    palavras: 'jogo game gamedev godot unity unreal roblox sprite pixel tilemap shader level fase blender',
  },
  dev: {
    tema: 'dev',
    nome: 'Programação',
    descricao: 'Código, revisão, testes e deploy',
    categorias: 'codigo',
    palavras: 'programacao code review revisao test teste debug refactor git github typescript python deploy commit lint',
  },
  terminal: {
    tema: 'terminal',
    nome: 'Terminal',
    descricao: 'Mods, terminal e produtividade do Claude Code',
    categorias: 'mods',
    palavras: 'terminal shell statusline hud mod tmux prompt token economia memoria memory',
  },
  local: {
    tema: 'local',
    nome: 'IA no PC',
    descricao: 'Modelos locais e automação',
    categorias: 'local auto',
    palavras: 'ollama llm modelo model gpu automacao automation workflow n8n',
  },
  reversa: {
    tema: 'reversa',
    nome: 'Engenharia reversa',
    descricao: 'Binários, Android, web e firmware',
    categorias: '',
    palavras: 'reversa reverse ghidra ida binario binary disassembler decompiler apk android frida firmware ctf malware exploit',
  },
}

const lista = (s: string) => s.split(/\s+/).filter(Boolean)

/** Os perfis padrão, na ordem dos temas do catálogo, com os itens dos packs de cada tema. */
export function perfisPadrao(catalog?: Catalog | null): Perfil[] {
  const temas = Object.keys(catalog?.temas || {})
  const ordem = [...temas.map((t) => Object.keys(BASE).find((id) => BASE[id]!.tema === t)).filter((x): x is string => !!x)]
  for (const id of Object.keys(BASE)) if (!ordem.includes(id)) ordem.push(id)
  return ordem.map((id) => {
    const b = BASE[id]!
    const packs = (catalog?.pacotes || []).filter((p) => b.tema && p.tema === b.tema)
    return {
      id,
      nome: t().perfis[id]?.nome ?? b.nome,
      descricao: t().perfis[id]?.descricao ?? b.descricao,
      palavras: lista(b.palavras),
      categorias: [...lista(b.categorias), ...(b.tema ? [b.tema] : [])],
      itensCatalogo: [...new Set(packs.flatMap((p) => p.mods))],
      incluir: [],
      excluir: [],
    }
  })
}

const ID_PERFIL = /^[a-z0-9][a-z0-9-]{0,31}$/

/** Junta os padrões com os perfis da pessoa (o dela ganha, campo a campo). */
export function mesclarPerfis(padrao: readonly Perfil[], config: Partial<ConfigPerfis> | null | undefined): Perfil[] {
  const out = new Map(padrao.map((p) => [p.id, { ...p }]))
  for (const [id, p] of Object.entries(config?.perfis || {})) {
    if (!ID_PERFIL.test(id) || !p || typeof p !== 'object') continue
    const atual = out.get(id)
    const arr = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.map(String) : fallback)
    out.set(id, {
      id,
      nome: typeof p.nome === 'string' ? p.nome : atual?.nome || id,
      descricao: typeof p.descricao === 'string' ? p.descricao : atual?.descricao || '',
      palavras: arr(p.palavras, atual?.palavras || []),
      categorias: arr(p.categorias, atual?.categorias || []),
      itensCatalogo: arr(p.itensCatalogo, atual?.itensCatalogo || []),
      incluir: arr(p.incluir, atual?.incluir || []),
      excluir: arr(p.excluir, atual?.excluir || []),
    })
  }
  return [...out.values()]
}

export interface ItemDoPerfil {
  id: string
  nome: string
  descricao: string
  tags: readonly string[]
  catalogo?: string
}

const iguais = (lista: readonly string[], item: ItemDoPerfil) => {
  const alvos = [item.id.toLowerCase(), item.nome.toLowerCase()]
  return lista.some((x) => alvos.includes(String(x).toLowerCase()))
}

/**
 * O item entra no perfil se: está em incluir; é de um pack do tema; tem a categoria; ou as palavras do perfil
 * aparecem no nome ou nas etiquetas (vale 2) ou na descrição (vale 1), somando 2 ou mais.
 */
export function combina(perfil: Perfil, item: ItemDoPerfil): boolean {
  if (iguais(perfil.excluir, item)) return false
  if (iguais(perfil.incluir, item)) return true
  if (item.catalogo && perfil.itensCatalogo.includes(item.catalogo)) return true
  if (item.tags.some((t) => perfil.categorias.includes(t))) return true
  const chave = new Set(perfil.palavras.flatMap(termos))
  const forte = new Set(termos(`${item.nome} ${item.tags.join(' ')}`))
  const fraco = new Set(termos(item.descricao))
  let pontos = 0
  for (const k of chave) pontos += forte.has(k) ? 2 : fraco.has(k) ? 1 : 0
  return pontos >= 2
}

/** O perfil que mais combina com a tarefa, ou null. */
export function sugerirPerfil(perfis: readonly Perfil[], tarefa: string): Perfil | null {
  const indice = criarIndice(perfis.map((p) => ({ id: p.id, nome: `${p.id} ${p.nome}`, tags: p.categorias, descricao: `${p.palavras.join(' ')} ${p.descricao}`, perfil: p })))
  return buscar(indice, tarefa, { limite: 1 })[0]?.doc.perfil || null
}

/** Pontos mínimos do perfil líder para o modo automático agir: a mesma regra de 2 pontos dos itens. */
export const PONTOS_MINIMOS_AUTO = 2
/** Quanto o líder precisa estar à frente do segundo colocado, em pontos. */
export const MARGEM_AUTO = 2

/** Quantas palavras distintas da tarefa o perfil líder precisa casar: uma palavra genérica só ("docs", "auto") não basta. */
export const TERMOS_MINIMOS_AUTO = 2

/** Os pontos de um perfil para a tarefa e quantas palavras distintas da tarefa casaram. */
function avaliarPerfil(perfil: Perfil, tarefa: string): { pontos: number; termos: number } {
  const forte = new Set(termos(`${perfil.id} ${perfil.nome} ${perfil.categorias.join(' ')}`))
  const fraco = new Set(termos(`${perfil.palavras.join(' ')} ${perfil.descricao}`))
  let pontos = 0
  let casadas = 0
  for (const k of new Set(termos(tarefa))) {
    const v = forte.has(k) ? 2 : fraco.has(k) ? 1 : 0
    pontos += v
    if (v) casadas++
  }
  return { pontos, termos: casadas }
}

/**
 * Os pontos de um perfil para a tarefa, pela regra dos itens: cada palavra distinta da tarefa vale 2 se está no id,
 * no nome ou nas categorias do perfil, e 1 se está nas palavras ou na descrição dele (raiz de até 6 letras).
 */
export const pontosDoPerfil = (perfil: Perfil, tarefa: string): number => avaliarPerfil(perfil, tarefa).pontos

/**
 * O perfil de que o modo automático tem confiança alta para a tarefa, ou null: soma pelo menos PONTOS_MINIMOS_AUTO,
 * casa pelo menos TERMOS_MINIMOS_AUTO palavras distintas da tarefa e fica pelo menos MARGEM_AUTO pontos à frente do
 * segundo colocado. Na dúvida, null (só sugere).
 */
export function perfilConfiante(perfis: readonly Perfil[], tarefa: string): Perfil | null {
  const ordem = perfis.map((p) => ({ p, ...avaliarPerfil(p, tarefa) })).sort((a, b) => b.pontos - a.pontos)
  const [primeiro, segundo] = ordem
  if (!primeiro || primeiro.pontos < PONTOS_MINIMOS_AUTO || primeiro.termos < TERMOS_MINIMOS_AUTO) return null
  return primeiro.pontos - (segundo?.pontos ?? 0) >= MARGEM_AUTO ? primeiro.p : null
}
