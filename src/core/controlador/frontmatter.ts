// Cabeçalho YAML simples de SKILL.md, agentes, comandos e regras (.mdc): texto, aspas, true/false, listas
// e blocos "|" e ">". Mapas aninhados (metadata:) são pulados.

export type ValorCabecalho = string | boolean | string[]

export interface Cabecalho {
  campos: Record<string, ValorCabecalho>
  corpo: string
}

const tirarAspas = (s: string) => {
  const t = s.trim()
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    const dentro = t.slice(1, -1)
    return t.startsWith('"') ? dentro.replace(/\\"/g, '"').replace(/\\n/g, '\n') : dentro.replace(/''/g, "'")
  }
  return t
}

function valor(bruto: string): ValorCabecalho {
  const t = bruto.trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (t.startsWith('[') && t.endsWith(']'))
    return t
      .slice(1, -1)
      .split(',')
      .map((x) => tirarAspas(x))
      .filter(Boolean)
  return tirarAspas(t)
}

export function lerCabecalho(texto: string): Cabecalho {
  const s = String(texto || '').replace(/^﻿/, '')
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(s)
  if (!m) return { campos: {}, corpo: s }
  const linhas = m[1]!.split(/\r?\n/)
  const campos: Record<string, ValorCabecalho> = {}
  for (let i = 0; i < linhas.length; i++) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(linhas[i]!)
    if (!kv) continue
    const chave = kv[1]!
    const resto = kv[2]!.trim()
    // Linhas recuadas logo abaixo: bloco de texto, lista ou mapa aninhado.
    const filhas: string[] = []
    while (i + 1 < linhas.length && (/^\s+\S/.test(linhas[i + 1]!) || linhas[i + 1] === '')) filhas.push(linhas[++i]!)
    while (filhas.length && !filhas[filhas.length - 1]!.trim()) filhas.pop()
    if (/^[|>][-+]?$/.test(resto)) {
      const recuo = Math.min(...filhas.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length))
      const partes = filhas.map((l) => l.slice(recuo))
      campos[chave] = resto.startsWith('|') ? partes.join('\n').trim() : partes.join(' ').replace(/\s+/g, ' ').trim()
    } else if (!resto && filhas.length && filhas.every((l) => /^\s*-\s/.test(l) || !l.trim())) {
      campos[chave] = filhas.filter((l) => l.trim()).map((l) => tirarAspas(l.replace(/^\s*-\s/, '')))
    } else if (resto) {
      // Texto simples que continua nas linhas de baixo (YAML junta com espaço).
      const cont = filhas.filter((l) => !/^\s*[\w-]+\s*:/.test(l)).map((l) => l.trim())
      const v = valor(resto)
      campos[chave] = typeof v === 'string' && cont.length && !/^["']/.test(resto) ? [v, ...cont].join(' ').trim() : v
    }
  }
  return { campos, corpo: s.slice(m[0].length) }
}

export const texto = (v: ValorCabecalho | undefined): string => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : '')

/** Primeira linha com texto do corpo (o Claude Code usa quando falta a descrição). */
export const primeiraLinha = (corpo: string): string =>
  (corpo.split(/\r?\n/).find((l) => l.trim() && !/^#+\s*$/.test(l.trim())) || '').replace(/^#+\s*/, '').trim()
