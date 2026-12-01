// Simple YAML front matter of SKILL.md, agents, commands and rules (.mdc): text, quotes, true/false, lists
// and "|" and ">" blocks. Nested maps (metadata:) are skipped.

export type FrontmatterValue = string | boolean | string[]

export interface Frontmatter {
  fields: Record<string, FrontmatterValue>
  body: string
}

const unquote = (s: string) => {
  const t = s.trim()
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    const inner = t.slice(1, -1)
    return t.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n') : inner.replace(/''/g, "'")
  }
  return t
}

function value(raw: string): FrontmatterValue {
  const t = raw.trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (t.startsWith('[') && t.endsWith(']'))
    return t
      .slice(1, -1)
      .split(',')
      .map((x) => unquote(x))
      .filter(Boolean)
  return unquote(t)
}

export function parseFrontmatter(text: string): Frontmatter {
  const s = String(text || '').replace(/^﻿/, '')
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(s)
  if (!m) return { fields: {}, body: s }
  const lines = m[1]!.split(/\r?\n/)
  const fields: Record<string, FrontmatterValue> = {}
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(lines[i]!)
    if (!kv) continue
    const key = kv[1]!
    const rest = kv[2]!.trim()
    // Indented lines right below: a text block, a list or a nested map.
    const children: string[] = []
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]!) || lines[i + 1] === '')) children.push(lines[++i]!)
    while (children.length && !children[children.length - 1]!.trim()) children.pop()
    if (/^[|>][-+]?$/.test(rest)) {
      const indent = Math.min(...children.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length))
      const parts = children.map((l) => l.slice(indent))
      fields[key] = rest.startsWith('|') ? parts.join('\n').trim() : parts.join(' ').replace(/\s+/g, ' ').trim()
    } else if (!rest && children.length && children.every((l) => /^\s*-\s/.test(l) || !l.trim())) {
      fields[key] = children.filter((l) => l.trim()).map((l) => unquote(l.replace(/^\s*-\s/, '')))
    } else if (rest) {
      // Plain text that continues on the lines below (YAML joins them with a space).
      const more = children.filter((l) => !/^\s*[\w-]+\s*:/.test(l)).map((l) => l.trim())
      const v = value(rest)
      fields[key] = typeof v === 'string' && more.length && !/^["']/.test(rest) ? [v, ...more].join(' ').trim() : v
    }
  }
  return { fields, body: s.slice(m[0].length) }
}

export const asText = (v: FrontmatterValue | undefined): string => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : '')

/** First line of the body with text (Claude Code uses it when the description is missing). */
export const firstLine = (body: string): string =>
  (body.split(/\r?\n/).find((l) => l.trim() && !/^#+\s*$/.test(l.trim())) || '').replace(/^#+\s*/, '').trim()
