// Local ranking (BM25) to find the right skills for a task: no network and no AI model.
// The name weighs more than the tags, which weigh more than the description. Simple synonyms link Portuguese and English.
import { noAccents } from '../text.ts'

// Stop words in Portuguese and English: tasks come in both languages.
const STOP = new Set(
  (
    'a o as os um uma uns umas de do da dos das em no na nos nas por para pra com sem e ou que se como mais menos meu minha seu sua ' +
    'eu voce ele ela isso este esta esse essa aqui quero fazer faz criar cria usar usa ser ter tem muito pouco sobre ao aos ' +
    'the an of to in on for with and or is are be it this that my your you use using make create do does can when how what from by at as'
  ).split(/\s+/),
)

/** Short stem of a word: drops plural and gerund and cuts at 6 letters ("animat" and "videos" meet). */
export function stem(word: string): string {
  let p = word
  if (p.length > 5 && p.endsWith('ing')) p = p.slice(0, -3)
  else if (p.endsWith('coes')) p = p.slice(0, -4) + 'cao'
  else if (p.length > 4 && p.endsWith('oes')) p = p.slice(0, -3) + 'ao'
  else if (p.length > 3 && p.endsWith('s') && !p.endsWith('ss')) p = p.slice(0, -1)
  return p.slice(0, 6)
}

/** Splits hyphens, colons and slashes; camelCase counts whole and in parts. Drops accents and stop words. */
export function words(text: unknown): string[] {
  const out: string[] = []
  for (const w of noAccents(String(text ?? '')).split(/[^A-Za-z0-9]+/)) {
    out.push(w.toLowerCase())
    if (/[a-z][A-Z]/.test(w)) out.push(...w.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(' '))
  }
  return out.filter((w) => w.length > 1 && !STOP.has(w))
}

export const terms = (text: unknown): string[] => words(text).map(stem)

// Synonym groups (Portuguese and English). The task "editar vídeo com legenda" finds "subtitle" and "video".
const GROUPS = [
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
const SYNONYMS = new Map<string, string[]>()
for (const g of GROUPS) {
  const stems = [...new Set(g.split(' ').map(stem))]
  for (const r of stems) SYNONYMS.set(r, [...new Set([...(SYNONYMS.get(r) || []), ...stems.filter((x) => x !== r)])])
}
export const synonyms = (r: string): string[] => SYNONYMS.get(r) || []

export interface RankDoc {
  id: string
  name: string
  description?: string
  tags?: readonly string[]
}

interface IndexedDoc<T> {
  doc: T
  freq: Map<string, number>
  length: number
}

export interface RankIndex<T extends RankDoc> {
  docs: IndexedDoc<T>[]
  df: Map<string, number>
  average: number
}

const NAME_WEIGHT = 3
const TAGS_WEIGHT = 2

export function createIndex<T extends RankDoc>(list: readonly T[]): RankIndex<T> {
  const df = new Map<string, number>()
  const docs = list.map((doc) => {
    const ts = [
      ...Array(NAME_WEIGHT).fill(terms(doc.name)).flat(),
      ...Array(TAGS_WEIGHT).fill(terms((doc.tags || []).join(' '))).flat(),
      ...terms(doc.description),
    ]
    const freq = new Map<string, number>()
    for (const t of ts) freq.set(t, (freq.get(t) || 0) + 1)
    for (const t of freq.keys()) df.set(t, (df.get(t) || 0) + 1)
    return { doc, freq, length: ts.length }
  })
  const average = docs.reduce((s, d) => s + d.length, 0) / (docs.length || 1)
  return { docs, df, average: average || 1 }
}

export interface RankResult<T> {
  doc: T
  score: number
}

const K1 = 1.2
const B = 0.75

/** The documents that best fit the query, best first. Synonyms count half. */
export function search<T extends RankDoc>(index: RankIndex<T>, query: string, { limit = 5 }: { limit?: number } = {}): RankResult<T>[] {
  const weights = new Map<string, number>()
  for (const t of terms(query)) {
    weights.set(t, 1)
    for (const s of synonyms(t)) if (!weights.has(s)) weights.set(s, 0.5)
  }
  if (!weights.size) return []
  const n = index.docs.length
  const out: RankResult<T>[] = []
  for (const d of index.docs) {
    let score = 0
    for (const [t, weight] of weights) {
      const f = d.freq.get(t)
      if (!f) continue
      const df = index.df.get(t) || 0
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
      score += weight * idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.length) / index.average)))
    }
    if (score > 0) out.push({ doc: d.doc, score: Math.round(score * 100) / 100 })
  }
  return out.sort((a, b) => b.score - a.score || a.doc.name.localeCompare(b.doc.name)).slice(0, Math.max(1, limit))
}
