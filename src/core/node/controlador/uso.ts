// Leitura do histórico de uso do Claude Code (~/.claude/projects) e o índice incremental em ~/.specialist-agent/uso.json.
// Tudo fica no computador: nada sai dele. O índice guarda só ids de itens, contagens, datas e o caminho do projeto,
// nunca texto de conversa. O Cursor e o Codex não são lidos (veja docs/areas/controlador.md).
import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DIAS_GUARDADOS, diaLocal, eventosDaLinha, indiceVazio, projetoDaLinha, type IndiceUso, type RegistroArquivo } from '../../controlador/uso.ts'
import { gravarJson, lerJson } from './arquivos.ts'

const BLOCO = 4 * 1024 * 1024

function listarHistoricos(dir: string, nivel = 0, out: string[] = []): string[] {
  let itens
  try {
    itens = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const d of itens) {
    const completo = join(dir, d.name)
    if (d.isDirectory() && nivel < 4) listarHistoricos(completo, nivel + 1, out)
    else if (d.isFile() && d.name.endsWith('.jsonl')) out.push(completo)
  }
  return out
}

/** Lê só os bytes novos do arquivo e soma os eventos em rec.dias. Só vale a linha terminada em quebra de linha. */
function lerNovo(caminho: string, rec: RegistroArquivo, tamanho: number): void {
  const fd = openSync(caminho, 'r')
  const buf = Buffer.alloc(BLOCO)
  let pos = rec.deslocamento
  let resto: Buffer = Buffer.alloc(0)
  try {
    while (pos < tamanho) {
      const n = readSync(fd, buf, 0, Math.min(BLOCO, tamanho - pos), pos)
      if (n <= 0) break
      pos += n
      const junto = Buffer.concat([resto, buf.subarray(0, n)])
      const fim = junto.lastIndexOf(10)
      if (fim < 0) {
        resto = junto
        continue
      }
      resto = junto.subarray(fim + 1)
      for (const linha of junto.toString('utf8', 0, fim).split('\n')) {
        if (!rec.projeto) {
          const p = projetoDaLinha(linha)
          if (p) rec.projeto = p
        }
        const ev = eventosDaLinha(linha)
        if (!ev) continue
        const d = (rec.dias[ev.dia] ||= {})
        for (const k of ev.chaves) d[k] = (d[k] || 0) + 1
      }
    }
  } finally {
    closeSync(fd)
  }
  rec.deslocamento = pos - resto.length
}

export interface OpcoesUso {
  /** A pasta do histórico do Claude Code (<config>/projects). */
  pasta: string
  /** O índice (~/.specialist-agent/uso.json). */
  indice: string
}

export function criarUso({ pasta, indice: arquivoIndice }: OpcoesUso) {
  /** O índice do disco. Ausente, ilegível ou de outra versão: começa vazio (é só um cache, dá para refazer). */
  function ler(): IndiceUso {
    const d = lerJson<Partial<IndiceUso> | null>(arquivoIndice, null)
    return d && d.versao === 1 && d.arquivos && typeof d.arquivos === 'object' ? (d as IndiceUso) : indiceVazio()
  }

  /** Há histórico para ler? */
  const temHistorico = (): boolean => listarHistoricos(pasta).length > 0

  /** Atualiza o índice com o que foi acrescentado ao histórico desde a última vez. Devolve o índice. */
  function atualizar(agora = Date.now()): IndiceUso {
    const dados = ler()
    for (const caminho of listarHistoricos(pasta)) {
      let st
      try {
        st = statSync(caminho)
      } catch {
        continue
      }
      const chave = relative(pasta, caminho).replace(/\\/g, '/')
      let rec = dados.arquivos[chave]
      // Arquivo menor que o já lido foi trocado: lê de novo desde o começo.
      if (!rec || st.size < rec.deslocamento) rec = dados.arquivos[chave] = { deslocamento: 0, dias: {} }
      if (st.size > rec.deslocamento) {
        try {
          lerNovo(caminho, rec, st.size)
        } catch {
          // o arquivo sumiu no meio da leitura: tenta na próxima
        }
      }
      rec.visto = agora
    }
    const corte = diaLocal(agora - DIAS_GUARDADOS * 864e5) || ''
    // O registro fica mesmo sem dias: o deslocamento evita reler o arquivo inteiro.
    for (const rec of Object.values(dados.arquivos)) for (const d of Object.keys(rec.dias)) if (d < corte) delete rec.dias[d]
    dados.atualizadoEm = new Date(agora).toISOString()
    try {
      gravarJson(arquivoIndice, dados)
    } catch {
      // sem gravar o índice: lê tudo de novo na próxima vez
    }
    return dados
  }

  return { ler, atualizar, temHistorico }
}

export type Uso = ReturnType<typeof criarUso>
