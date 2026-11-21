// TOML mínimo para o config.toml do Codex: lê tabelas e valores simples e muda uma chave mexendo só na linha dela,
// sem reescrever o arquivo (comentários e a ordem ficam como a pessoa deixou).

export interface TabelaToml {
  caminho: string[]
  /** [[tabela]] (lista de tabelas). */
  lista: boolean
  /** Linha do cabeçalho (-1 na raiz). */
  linha: number
  valores: Record<string, unknown>
}

/** "a.b.\"c d\"" → ["a", "b", "c d"] */
export function partesDaChave(s: string): string[] {
  const out: string[] = []
  let i = 0
  const t = s.trim()
  while (i < t.length) {
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] === '"' || t[i] === "'") {
      const q = t[i]!
      let j = i + 1
      let v = ''
      while (j < t.length && t[j] !== q) {
        if (q === '"' && t[j] === '\\') j++
        v += t[j]
        j++
      }
      out.push(v)
      i = j + 1
    } else {
      let j = i
      while (j < t.length && t[j] !== '.' && t[j] !== ' ' && t[j] !== '\t') j++
      out.push(t.slice(i, j))
      i = j
    }
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] === '.') i++
  }
  return out
}

const cabecalho = (linha: string): { caminho: string[]; lista: boolean } | null => {
  const m = /^\s*(\[\[?)\s*(.+?)\s*\]\]?\s*(?:#.*)?$/.exec(linha)
  return m ? { caminho: partesDaChave(m[2]!), lista: m[1] === '[[' } : null
}

/** Lê um valor TOML simples a partir de i. Devolve o valor e onde parou. */
function lerValor(s: string, i: number): [unknown, number] {
  while (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === '\r') i++
  const c = s[i]
  if (s.startsWith('"""', i) || s.startsWith("'''", i)) {
    const q = s.slice(i, i + 3)
    const fim = s.indexOf(q, i + 3)
    return [s.slice(i + 3, fim < 0 ? s.length : fim).replace(/^\r?\n/, ''), fim < 0 ? s.length : fim + 3]
  }
  if (c === '"') {
    let j = i + 1
    let v = ''
    while (j < s.length && s[j] !== '"') {
      if (s[j] === '\\') {
        const e = s[j + 1]
        v += e === 'n' ? '\n' : e === 't' ? '\t' : e === '\\' ? '\\' : e === '"' ? '"' : e || ''
        j += 2
        continue
      }
      v += s[j]
      j++
    }
    return [v, j + 1]
  }
  if (c === "'") {
    const fim = s.indexOf("'", i + 1)
    return [s.slice(i + 1, fim), fim + 1]
  }
  if (c === '[') {
    const arr: unknown[] = []
    i++
    for (;;) {
      while (/[\s,]/.test(s[i] || '') || s[i] === '#') {
        if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++
        else i++
      }
      if (i >= s.length || s[i] === ']') return [arr, i + 1]
      const [v, j] = lerValor(s, i)
      arr.push(v)
      i = j
    }
  }
  if (c === '{') {
    const obj: Record<string, unknown> = {}
    i++
    for (;;) {
      while (/[\s,]/.test(s[i] || '')) i++
      if (i >= s.length || s[i] === '}') return [obj, i + 1]
      const eq = s.indexOf('=', i)
      if (eq < 0) return [obj, s.length]
      const chave = partesDaChave(s.slice(i, eq)).join('.')
      const [v, j] = lerValor(s, eq + 1)
      obj[chave] = v
      i = j
    }
  }
  const m = /^[^\s,\]}#]+/.exec(s.slice(i))
  const bruto = m ? m[0] : ''
  const v = bruto === 'true' ? true : bruto === 'false' ? false : /^[+-]?\d[\d_]*(\.\d+)?$/.test(bruto) ? Number(bruto.replace(/_/g, '')) : bruto
  return [v, i + bruto.length]
}

export function lerToml(texto: string): TabelaToml[] {
  const s = String(texto || '').replace(/\r\n/g, '\n')
  const linhas = s.split('\n')
  const inicios: number[] = []
  let pos = 0
  for (const l of linhas) {
    inicios.push(pos)
    pos += l.length + 1
  }
  const tabelas: TabelaToml[] = [{ caminho: [], lista: false, linha: -1, valores: {} }]
  let atual = tabelas[0]!
  for (let n = 0; n < linhas.length; n++) {
    const l = linhas[n]!
    if (!l.trim() || l.trim().startsWith('#')) continue
    const cab = cabecalho(l)
    if (cab && l.trim().startsWith('[')) {
      atual = { ...cab, linha: n, valores: {} }
      tabelas.push(atual)
      continue
    }
    const eq = l.indexOf('=')
    if (eq < 0) continue
    const chave = partesDaChave(l.slice(0, eq)).join('.')
    const [v, fim] = lerValor(s, inicios[n]! + eq + 1)
    atual.valores[chave] = v
    // Valor de várias linhas (lista ou texto longo): pula as linhas que ele ocupou.
    while (n + 1 < linhas.length && inicios[n + 1]! < fim) n++
  }
  return tabelas
}

const mesmo = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** Onde a tabela começa e termina (a próxima linha de cabeçalho), ou null. */
function faixa(linhas: string[], caminho: readonly string[]): [number, number] | null {
  let ini = -1
  for (let n = 0; n < linhas.length; n++) {
    const l = linhas[n]!
    if (!l.trim().startsWith('[')) continue
    const cab = cabecalho(l)
    if (!cab) continue
    if (ini >= 0) return [ini, n]
    if (!cab.lista && mesmo(cab.caminho, caminho)) ini = n
  }
  return ini >= 0 ? [ini, linhas.length] : null
}

/**
 * Muda (ou tira, com valor null) uma chave de uma tabela: só a linha dela muda. O valor vai já em TOML ("false").
 * Devolve o texto novo, ou null se a tabela não existe.
 */
export function definirChave(texto: string, caminho: readonly string[], chave: string, valorToml: string | null): string | null {
  const quebra = texto.includes('\r\n') ? '\r\n' : '\n'
  const linhas = texto.split(/\r?\n/)
  const f = faixa(linhas, caminho)
  if (!f) return null
  const re = new RegExp(`^\\s*${chave.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\s*=`)
  const n = linhas.slice(f[0] + 1, f[1]).findIndex((l) => re.test(l))
  if (n >= 0) {
    if (valorToml === null) linhas.splice(f[0] + 1 + n, 1)
    else linhas[f[0] + 1 + n] = `${chave} = ${valorToml}`
  } else if (valorToml !== null) linhas.splice(f[0] + 1, 0, `${chave} = ${valorToml}`)
  return linhas.join(quebra)
}

/** Chave TOML: sem aspas quando dá. */
export const chaveToml = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k))

/** Acrescenta uma tabela simples no fim (valores em texto, número, booleano ou lista de textos). */
export function acrescentarTabela(texto: string, caminho: readonly string[], valores: Record<string, string | number | boolean | string[]>): string {
  const quebra = texto.includes('\r\n') ? '\r\n' : '\n'
  const linhas = [`[${caminho.map(chaveToml).join('.')}]`, ...Object.entries(valores).map(([k, v]) => `${chaveToml(k)} = ${JSON.stringify(v).replace(/","/g, '", "')}`)]
  const base = texto.replace(/\s*$/, '')
  return (base ? base + quebra + quebra : '') + linhas.join(quebra) + quebra
}

/** Tira a tabela inteira (cabeçalho e chaves, até o próximo cabeçalho). Devolve null se ela não existe. */
export function removerTabela(texto: string, caminho: readonly string[]): string | null {
  const quebra = texto.includes('\r\n') ? '\r\n' : '\n'
  const linhas = texto.split(/\r?\n/)
  const f = faixa(linhas, caminho)
  if (!f) return null
  linhas.splice(f[0], f[1] - f[0])
  return linhas.join(quebra).replace(/(\r?\n){3,}$/, quebra)
}

export const tabelaPorCaminho = (tabelas: readonly TabelaToml[], caminho: readonly string[]) => tabelas.find((t) => !t.lista && mesmo(t.caminho, caminho))
