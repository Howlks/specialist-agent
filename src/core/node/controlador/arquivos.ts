// Arquivos do controlador: JSON e texto gravados de forma atômica, mover sem apagar e listar pastas.
import { chmodSync, copyFileSync, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'

export function lerTexto(arquivo: string): string | null {
  try {
    return readFileSync(arquivo, 'utf8')
  } catch {
    return null
  }
}

const tirarBom = (t: string) => t.replace(/^﻿/, '')

export function lerJson<T>(arquivo: string, padrao: T): T {
  const t = lerTexto(arquivo)
  if (t === null) return padrao
  try {
    return JSON.parse(tirarBom(t)) as T
  } catch {
    return padrao
  }
}

/** Erro de um arquivo que não deu para ler ou que não vale regravar. A mensagem cita o caminho. */
export class ErroArquivo extends Error {
  userInput = true
  constructor(message: string) {
    super(message)
    this.name = 'ErroArquivo'
  }
}

/** O texto do arquivo. Ausente (ENOENT) vale null; qualquer outro erro de leitura para, com o caminho no erro. */
export function lerTextoEstrito(arquivo: string): string | null {
  try {
    return readFileSync(arquivo, 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new ErroArquivo(`Não consegui ler ${arquivo} (${code || (e as Error).message}). Não mudei nada nele.`)
  }
}

/**
 * O JSON de um arquivo de configuração que vai ser regravado. Ausente vale vazio ({}). Erro de leitura, JSON que o
 * JSON.parse recusa (comentário e vírgula sobrando inclusive) e topo que não é objeto param com o caminho no erro:
 * regravar a partir de um padrão apagaria a configuração da pessoa.
 */
export function lerConfigJson(arquivo: string): Record<string, unknown> {
  const t = lerTextoEstrito(arquivo)
  if (t === null) return {}
  let dados: unknown
  try {
    dados = JSON.parse(tirarBom(t))
  } catch (e) {
    throw new ErroArquivo(`O JSON de ${arquivo} não é válido (${(e as Error).message}). Não mudei nada nele; conserte o arquivo e tente de novo.`)
  }
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new ErroArquivo(`O JSON de ${arquivo} não é um objeto. Não mudei nada nele.`)
  return dados as Record<string, unknown>
}

const comModo = process.platform !== 'win32'

function modoDe(arquivo: string): number | null {
  try {
    return statSync(arquivo).mode & 0o777
  } catch {
    return null
  }
}

/** Grava num temporário e troca de nome: nunca deixa o arquivo pela metade. Mantém o modo do arquivo (ou usa o pedido). */
export function gravarTexto(arquivo: string, texto: string, { modo }: { modo?: number } = {}): void {
  mkdirSync(dirname(arquivo), { recursive: true })
  const tmp = `${arquivo}.${process.pid}.sa-tmp`
  const m = modo ?? modoDe(arquivo)
  writeFileSync(tmp, texto)
  if (m !== null && comModo) chmodSync(tmp, m)
  renameSync(tmp, arquivo)
}

/** Os arquivos que já tiveram a cópia .sa-bak feita na operação em curso. */
export type CopiasDaOperacao = Set<string>

/**
 * Grava um arquivo de configuração de outra ferramenta. Na primeira gravação do arquivo na operação, guarda
 * <arquivo>.sa-bak com o conteúdo de antes e o mesmo modo, trocando a cópia da operação anterior. Arquivo que não
 * existia não tem cópia.
 */
export function gravarConfig(arquivo: string, texto: string, copias: CopiasDaOperacao): void {
  if (!copias.has(arquivo)) {
    copias.add(arquivo)
    const modo = modoDe(arquivo)
    if (modo !== null) {
      const bak = arquivo + '.sa-bak'
      copyFileSync(arquivo, bak)
      if (comModo) chmodSync(bak, modo)
    }
  }
  gravarTexto(arquivo, texto)
}

export const gravarJson = (arquivo: string, dados: unknown, opcoes?: { modo?: number }) => gravarTexto(arquivo, JSON.stringify(dados, null, 2) + '\n', opcoes)

export function ehPasta(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function existe(p: string): boolean {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

/** Pastas (e atalhos para pastas) dentro de dir, sem as ocultas. */
export function listarPastas(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && ehPasta(join(dir, d.name)))))
      .map((d) => d.name)
      .sort()
  } catch {
    return []
  }
}

/** Arquivos com a extensão, procurando nas subpastas (caminhos completos). */
export function listarArquivos(dir: string, ext: string, recursivo = true, nivel = 0): string[] {
  let entradas
  try {
    entradas = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const d of entradas.sort((a, b) => a.name.localeCompare(b.name))) {
    if (d.name.startsWith('.')) continue
    const p = join(dir, d.name)
    if (d.isFile() && extname(d.name).toLowerCase() === ext) out.push(p)
    else if (recursivo && nivel < 4 && (d.isDirectory() || (d.isSymbolicLink() && ehPasta(p)))) out.push(...listarArquivos(p, ext, true, nivel + 1))
  }
  return out
}

/** Um caminho que ainda não existe: o próprio, ou com -2, -3... antes da extensão. */
export function caminhoLivre(p: string): string {
  if (!existe(p)) return p
  const ext = extname(p)
  const base = p.slice(0, p.length - ext.length)
  for (let n = 2; ; n++) if (!existe(`${base}-${n}${ext}`)) return `${base}-${n}${ext}`
}

/** Move arquivo ou pasta (atalho vai como atalho). Em outro disco, copia e só então tira a origem. */
export function mover(de: string, para: string): void {
  if (existe(para)) throw new Error(`já existe: ${para}`)
  mkdirSync(dirname(para), { recursive: true })
  try {
    renameSync(de, para)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    cpSync(de, para, { recursive: true, verbatimSymlinks: true })
    rmSync(de, { recursive: true, force: true })
  }
}

export const nomeSeguro = (s: string) => basename(s).replace(/[^\w.@-]+/g, '_').slice(0, 120) || 'item'
