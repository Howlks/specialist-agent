// Ranking local (BM25) para achar as skills certas de uma tarefa: sem rede e sem modelo de IA.
// Nome pesa mais que etiquetas, que pesam mais que a descrição. Sinônimos simples ligam português e inglês.
import { noAccents } from '../text.ts'

const STOP = new Set(
  (
    'a o as os um uma uns umas de do da dos das em no na nos nas por para pra com sem e ou que se como mais menos meu minha seu sua ' +
    'eu voce ele ela isso este esta esse essa aqui quero fazer faz criar cria usar usa ser ter tem muito pouco sobre ao aos ' +
    'the an of to in on for with and or is are be it this that my your you use using make create do does can when how what from by at as'
  ).split(/\s+/),
)

/** Raiz curta de uma palavra: tira plural e gerúndio e corta em 6 letras (pega "animat" e "videos" juntos). */
export function raiz(palavra: string): string {
  let p = palavra
  if (p.length > 5 && p.endsWith('ing')) p = p.slice(0, -3)
  else if (p.endsWith('coes')) p = p.slice(0, -4) + 'cao'
  else if (p.length > 4 && p.endsWith('oes')) p = p.slice(0, -3) + 'ao'
  else if (p.length > 3 && p.endsWith('s') && !p.endsWith('ss')) p = p.slice(0, -1)
  return p.slice(0, 6)
}

/** Separa hífens, dois-pontos e barras; camelCase vale inteiro e em partes. Tira acentos e palavras vazias. */
export function palavras(texto: unknown): string[] {
  const out: string[] = []
  for (const w of noAccents(String(texto ?? '')).split(/[^A-Za-z0-9]+/)) {
    out.push(w.toLowerCase())
    if (/[a-z][A-Z]/.test(w)) out.push(...w.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(' '))
  }
  return out.filter((w) => w.length > 1 && !STOP.has(w))
}

export const termos = (texto: unknown): string[] => palavras(texto).map(raiz)

// Grupos de sinônimos (português e inglês). A tarefa "editar vídeo com legenda" acha "subtitle" e "video".
const GRUPOS = [
  'video filme movie clip clipe reels shorts youtube',
  'animacao animation animate motion',
  'imagem image foto photo picture img',
  'audio som sound',
  'voz voice speech tts fala narracao narration',
  'legenda subtitle caption transcricao transcription',
  'musica music song',
  'jogo game gaming gamedev',
  'dados data dataset analytics',
  'banco database sql postgres',
  'planilha spreadsheet excel xlsx csv',
  'grafico chart plot dashboard visualizacao visualization',
  'site website web pagina page landing frontend',
  'tela screen ui interface layout',
  'design desenho visual estilo style',
  'teste test testing',
  'codigo code programacao programming',
  'documento document docx pdf',
  'apresentacao presentation slides deck pptx',
  'seguranca security',
  'revisao review',
  'erro bug debug depurar',
  'navegador browser chrome',
  'traducao translation translate traduzir',
  'pesquisa research',
  'modelo3d 3d blender',
]
const SINONIMOS = new Map<string, string[]>()
for (const g of GRUPOS) {
  const raizes = [...new Set(g.split(' ').map(raiz))]
  for (const r of raizes) SINONIMOS.set(r, [...new Set([...(SINONIMOS.get(r) || []), ...raizes.filter((x) => x !== r)])])
}
export const sinonimos = (r: string): string[] => SINONIMOS.get(r) || []

export interface Documento {
  id: string
  nome: string
  descricao?: string
  tags?: readonly string[]
}

interface Doc<T> {
  doc: T
  freq: Map<string, number>
  tamanho: number
}

export interface Indice<T extends Documento> {
  docs: Doc<T>[]
  df: Map<string, number>
  media: number
}

const PESO_NOME = 3
const PESO_TAGS = 2

export function criarIndice<T extends Documento>(lista: readonly T[]): Indice<T> {
  const df = new Map<string, number>()
  const docs = lista.map((doc) => {
    const ts = [
      ...Array(PESO_NOME).fill(termos(doc.nome)).flat(),
      ...Array(PESO_TAGS).fill(termos((doc.tags || []).join(' '))).flat(),
      ...termos(doc.descricao),
    ]
    const freq = new Map<string, number>()
    for (const t of ts) freq.set(t, (freq.get(t) || 0) + 1)
    for (const t of freq.keys()) df.set(t, (df.get(t) || 0) + 1)
    return { doc, freq, tamanho: ts.length }
  })
  const media = docs.reduce((s, d) => s + d.tamanho, 0) / (docs.length || 1)
  return { docs, df, media: media || 1 }
}

export interface Resultado<T> {
  doc: T
  pontos: number
}

const K1 = 1.2
const B = 0.75

/** Os documentos que mais combinam com a consulta, do melhor para o pior. Sinônimos valem metade. */
export function buscar<T extends Documento>(indice: Indice<T>, consulta: string, { limite = 5 }: { limite?: number } = {}): Resultado<T>[] {
  const pesos = new Map<string, number>()
  for (const t of termos(consulta)) {
    pesos.set(t, 1)
    for (const s of sinonimos(t)) if (!pesos.has(s)) pesos.set(s, 0.5)
  }
  if (!pesos.size) return []
  const n = indice.docs.length
  const out: Resultado<T>[] = []
  for (const d of indice.docs) {
    let pontos = 0
    for (const [t, peso] of pesos) {
      const f = d.freq.get(t)
      if (!f) continue
      const df = indice.df.get(t) || 0
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
      pontos += peso * idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.tamanho) / indice.media)))
    }
    if (pontos > 0) out.push({ doc: d.doc, pontos: Math.round(pontos * 100) / 100 })
  }
  return out.sort((a, b) => b.pontos - a.pontos || a.doc.nome.localeCompare(b.doc.nome)).slice(0, Math.max(1, limite))
}
