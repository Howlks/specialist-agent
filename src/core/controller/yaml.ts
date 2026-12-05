// A small YAML subset, enough for the nested `hooks` key of a skill's or subagent's front matter: block maps and lists,
// plain text (also over several lines) and one-line quoted text, numbers, true/false/null, "|" and ">" blocks and one-line
// [...] and {...}. Anchors, tags, multi-document files and quoted text over several lines are not read. Pure: also runs
// in a browser.

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue }

interface Cursor {
  lines: string[]
  i: number
}

const indentOf = (line: string) => /^ */.exec(line)![0].length
const significant = (line: string) => !!line.trim() && !/^\s*#/.test(line)

/** The index of the next line with content (not blank, not a comment), or -1. */
function nextLine(c: Cursor): number {
  for (let j = c.i; j < c.lines.length; j++) if (significant(c.lines[j]!)) return j
  return -1
}

/** Plain text without a trailing comment. */
const stripComment = (s: string) => s.replace(/\s+#.*$/, '').trim()

function scalar(raw: string): YamlValue {
  const s = raw.trim()
  if (s.startsWith('"')) {
    const end = closingQuote(s, 0)
    try {
      return JSON.parse(s.slice(0, end + 1)) as string
    } catch {
      return s.slice(1, end)
    }
  }
  if (s.startsWith("'")) return s.slice(1, closingQuote(s, 0)).replace(/''/g, "'")
  if (s.startsWith('[') || s.startsWith('{')) {
    const flow = parseFlow(s, 0)
    if (flow) return flow.value
  }
  const v = stripComment(s)
  if (v === '' || v === '~' || v === 'null' || v === 'Null' || v === 'NULL') return null
  if (/^(true|True|TRUE)$/.test(v)) return true
  if (/^(false|False|FALSE)$/.test(v)) return false
  if (/^[-+]?\d+(\.\d+)?$/.test(v)) return Number(v)
  return v
}

/** The index of the quote that closes the one at `start` (the last character when it never closes). */
function closingQuote(s: string, start: number): number {
  const q = s[start]
  for (let j = start + 1; j < s.length; j++) {
    if (q === '"' && s[j] === '\\') {
      j++
      continue
    }
    if (s[j] === q) {
      if (q === "'" && s[j + 1] === "'") {
        j++
        continue
      }
      return j
    }
  }
  return s.length - 1
}

/** A one-line flow value ([...] or {...}) starting at `at`, or null when it does not close. */
function parseFlow(s: string, at: number): { value: YamlValue; end: number } | null {
  const open = s[at]
  const close = open === '[' ? ']' : '}'
  const list: YamlValue[] = []
  const map: Record<string, YamlValue> = {}
  let j = at + 1
  const skip = () => {
    while (j < s.length && /\s/.test(s[j]!)) j++
  }
  const item = (): YamlValue => {
    skip()
    if (s[j] === '[' || s[j] === '{') {
      const inner = parseFlow(s, j)
      if (!inner) throw new Error('flow')
      j = inner.end + 1
      return inner.value
    }
    if (s[j] === '"' || s[j] === "'") {
      const end = closingQuote(s, j)
      const v = scalar(s.slice(j, end + 1))
      j = end + 1
      return v
    }
    const start = j
    while (j < s.length && !/[,\]}]/.test(s[j]!) && !(open === '{' && s[j] === ':' && /\s/.test(s[j + 1] || ' '))) j++
    return scalar(s.slice(start, j))
  }
  try {
    for (;;) {
      skip()
      if (s[j] === close) return { value: open === '[' ? list : map, end: j }
      if (j >= s.length) return null
      const v = item()
      skip()
      if (open === '{') {
        if (s[j] !== ':') return null
        j++
        map[String(v)] = item()
        skip()
      } else list.push(v)
      if (s[j] === ',') j++
      else if (s[j] !== close) return null
    }
  } catch {
    return null
  }
}

/** A "|" or ">" block: the lines below indented more than `parent`. */
function blockScalar(c: Cursor, style: string, parent: number): string {
  const body: string[] = []
  while (c.i < c.lines.length && (!c.lines[c.i]!.trim() || indentOf(c.lines[c.i]!) > parent)) body.push(c.lines[c.i++]!)
  while (body.length && !body[body.length - 1]!.trim()) body.pop()
  const cut = Math.min(...body.filter((l) => l.trim()).map(indentOf))
  const parts = body.map((l) => l.slice(Number.isFinite(cut) ? cut : 0))
  const text = style.startsWith('|') ? parts.join('\n') : parts.join(' ').replace(/\s+/g, ' ').trim()
  return style.endsWith('-') ? text : text + '\n'
}

/**
 * The lines that continue a plain text over several lines: those below indented more than `parent`, up to the first
 * line that is not (a blank line in between becomes a line break, a comment line ends it). Moves the cursor past them.
 */
function plainContinuation(c: Cursor, parent: number): string[] {
  const out: string[] = []
  let blanks = 0
  let j = c.i
  for (; j < c.lines.length; j++) {
    const line = c.lines[j]!
    if (!line.trim()) {
      blanks++
      continue
    }
    if (indentOf(line) <= parent || /^\s*#/.test(line)) break
    if (blanks) out.push('\n'.repeat(blanks))
    blanks = 0
    out.push(stripComment(line))
    c.i = j + 1
  }
  return out
}

/** The value of a key or a list item: the rest of its line, the plain text that goes on below it, or the block below it. */
function valueAfter(c: Cursor, rest: string, parent: number): YamlValue {
  const r = rest.trim()
  if (/^[|>][-+]?(\s+#.*)?$/.test(r)) return blockScalar(c, r.replace(/\s+#.*$/, ''), parent)
  if (r && !r.startsWith('#')) {
    const more = /^["'[{]/.test(r) || /\s#/.test(r) ? [] : plainContinuation(c, parent)
    return more.length ? [r, ...more].join(' ').replace(/ ?\n ?/g, '\n') : scalar(r)
  }
  const j = nextLine(c)
  if (j < 0) return null
  const ind = indentOf(c.lines[j]!)
  // A list may sit at the same indentation as its key.
  if (ind > parent || (ind === parent && /^\s*-(\s|$)/.test(c.lines[j]!))) return block(c, ind)
  return null
}

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"\-?:[{][^:#]*?|-[^\s:][^:#]*?)\s*:(?:\s+(.*)|$)/

function block(c: Cursor, ind: number): YamlValue {
  const j = nextLine(c)
  if (j < 0) return null
  c.i = j
  const first = c.lines[j]!.slice(ind)
  if (/^-(\s|$)/.test(first)) {
    const list: YamlValue[] = []
    for (;;) {
      const k = nextLine(c)
      if (k < 0 || indentOf(c.lines[k]!) !== ind || !/^-(\s|$)/.test(c.lines[k]!.slice(ind))) break
      c.i = k
      const content = c.lines[k]!.slice(ind + 1)
      const pad = indentOf(content)
      const inner = content.slice(pad)
      if (!inner || inner.startsWith('#')) {
        c.i = k + 1
        list.push(valueAfter(c, '', ind))
      } else if (KEY.test(inner)) {
        // "- key: value": a map whose keys sit at the column of the first one.
        const col = ind + 1 + pad
        c.lines[k] = ' '.repeat(col) + inner
        list.push(block(c, col))
      } else {
        c.i = k + 1
        list.push(valueAfter(c, inner, ind))
      }
    }
    return list
  }
  const map: Record<string, YamlValue> = {}
  for (;;) {
    const k = nextLine(c)
    if (k < 0 || indentOf(c.lines[k]!) !== ind) break
    const m = KEY.exec(c.lines[k]!.slice(ind))
    if (!m) break
    c.i = k + 1
    const key = scalar(m[1]!)
    map[String(key)] = valueAfter(c, m[2] || '', ind)
  }
  return map
}

/** The YAML text as a value (null when empty). */
export function parseYaml(text: string): YamlValue {
  const c: Cursor = { lines: String(text || '').replace(/^﻿/, '').replace(/\t/g, '  ').split(/\r?\n/), i: 0 }
  const j = nextLine(c)
  return j < 0 ? null : block(c, indentOf(c.lines[j]!))
}

/** The front matter of a .md file (the text between the first two `---` lines) as YAML, or null without one. */
export function frontmatterYaml(text: string): YamlValue {
  const m = frontmatterText(text)
  return m !== null ? parseYaml(m) : null
}

/** The text of a .md file's front matter (between the first two `---` lines), or null without one. */
export function frontmatterText(text: string): string | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text || '').replace(/^﻿/, ''))
  return m ? m[1]! : null
}
