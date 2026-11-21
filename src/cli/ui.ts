// Saída no terminal: cores, formatação no idioma do processo e perguntas.
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { sep } from 'node:path'
import { norm } from '../core/text.ts'
import { idioma } from '../core/idioma.ts'
import { t } from '../core/textos.ts'

export { norm } from '../core/text.ts'

export const BRAND = 'Specialist Agent'
export const CLI = 'specialist-agent'

const colorOn = (() => {
  const env = process.env
  if (env.NO_COLOR) return false
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') return true
  return !!(process.stdout && process.stdout.isTTY) && env.TERM !== 'dumb'
})()

const paint = (code: string) => (s: unknown) => (colorOn ? `\x1b[${code}m${String(s)}\x1b[0m` : String(s))
export const c = {
  bold: paint('1'),
  dim: paint('2'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  cyan: paint('36'),
}

export const say = (line = '') => console.log(line)
export const fail = (line: string) => console.error(c.red(line))

/** O local das datas e números: o idioma do processo. */
const local = () => (idioma() === 'pt' ? 'pt-BR' : 'en-US')

export const fmtStars = (n: unknown) => new Intl.NumberFormat(local(), { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n) || 0)

export function relTime(iso: string | null | undefined, now = Date.now()): string {
  const ms = Date.parse(String(iso))
  if (Number.isNaN(ms)) return t().semData
  const rtf = new Intl.RelativeTimeFormat(local(), { numeric: 'always' })
  const d = (ms - now) / 864e5
  const a = Math.abs(d)
  if (a < 1) return t().hoje
  if (a < 45) return rtf.format(Math.round(d), 'day')
  if (a < 365) return rtf.format(Math.round(d / 30.4), 'month')
  return rtf.format(Math.round(d / 365), 'year')
}

export const daysAgo = (iso: string, now = Date.now()) => (now - Date.parse(iso)) / 864e5

export function fmtDate(iso: string | null | undefined): string {
  const ms = Date.parse(String(iso))
  if (Number.isNaN(ms)) return String(iso || t().semData)
  return new Date(ms).toLocaleDateString(local(), { timeZone: 'UTC' })
}

/** Mostra caminhos da pasta do usuário como ~ para ficar mais curto. */
export function tilde(p: string): string {
  const h = homedir()
  if (p === h) return '~'
  return p.startsWith(h + sep) ? '~' + p.slice(h.length) : p
}

function termWidth(): number {
  const cols = (process.stdout && process.stdout.columns) || 88
  return Math.max(60, Math.min(110, cols))
}

/** Quebra um texto longo em linhas, com recuo. */
export function wrap(text: unknown, indent = 4, max = termWidth()): string {
  const room = Math.max(30, max - indent)
  const lines: string[] = []
  let line = ''
  for (const w of String(text || '').split(/\s+/).filter(Boolean)) {
    if (line && (line + ' ' + w).length > room) {
      lines.push(line)
      line = w
    } else {
      line = line ? line + ' ' + w : w
    }
  }
  if (line) lines.push(line)
  return lines.map((l) => ' '.repeat(indent) + l).join('\n')
}

/** Linha "rótulo  valor" com o rótulo alinhado. */
export function field(label: string, value: unknown, pad = 16): void {
  if (value === undefined || value === null || value === '') return
  const first = '  ' + c.dim(label.padEnd(pad))
  const body = wrap(String(value), 2 + pad).slice(2 + pad)
  say(first + body)
}

export function isInteractive(): boolean {
  return !!(process.stdin && process.stdin.isTTY && process.stdout && process.stdout.isTTY)
}

/** Pergunta no terminal. Se a entrada acabar sem resposta, devolve vazio. */
export function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    let answered = false
    rl.on('close', () => {
      if (!answered) {
        answered = true
        process.stdout.write('\n')
        resolve('')
      }
    })
    rl.question(question, (answer) => {
      answered = true
      if (!process.stdin.isTTY) process.stdout.write('\n')
      rl.close()
      resolve(String(answer || '').trim())
    })
  })
}

export const isYes = (a: unknown) => /^(s|sim|y|yes)$/.test(norm(a))

/** Mostra um comando de forma copiável, com aspas onde precisa. */
export function quoteArg(a: unknown): string {
  const s = String(a)
  if (/^[\w@%+=:,./\\~-]+$/.test(s)) return s
  return '"' + s.replace(/"/g, '\\"') + '"'
}
