// O modo automático: o estado fica em ~/.specialist-agent/controlador.json. Desligado é o padrão, e um arquivo que
// não dá para ler vale desligado: na dúvida, o controlador só sugere e nunca muda nada sozinho.
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ESPERA_AUTOMATICO_MIN } from '../../controlador/gancho.ts'
import { gravarJson, lerJson } from './arquivos.ts'

export interface EstadoAutomatico {
  automatico: boolean
  /** Quando a pessoa ligou (data ISO). */
  desde?: string
  /** A última troca de perfil feita pelo modo automático (data ISO). */
  ultimaTroca?: string
  /** A última tentativa que falhou e foi desfeita: também vale para a espera, para não repetir a cada mensagem. */
  ultimaFalha?: string
}

const ehData = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** Só lê. Ausente, ilegível ou com o campo fora do formato: desligado. Só `true` liga. */
export function lerAutomatico(raiz: string): EstadoAutomatico {
  const dados = lerJson<Record<string, unknown> | null>(join(raiz, 'controlador.json'), null)
  if (!dados || typeof dados !== 'object' || Array.isArray(dados) || dados.automatico !== true) return { automatico: false }
  return {
    automatico: true,
    ...(ehData(dados.desde) ? { desde: dados.desde } : {}),
    ...(ehData(dados.ultimaTroca) ? { ultimaTroca: dados.ultimaTroca } : {}),
    ...(ehData(dados.ultimaFalha) ? { ultimaFalha: dados.ultimaFalha } : {}),
  }
}

/** Grava de forma segura (temporário e troca de nome). Desligar tira a espera: ligar de novo começa do zero. */
export function gravarAutomatico(raiz: string, estado: EstadoAutomatico): void {
  const { automatico, desde, ultimaTroca, ultimaFalha } = estado
  gravarJson(join(raiz, 'controlador.json'), automatico ? { automatico: true, desde, ...(ultimaTroca ? { ultimaTroca } : {}), ...(ultimaFalha ? { ultimaFalha } : {}) } : { automatico: false })
}

/** Falta esperar? Conta da última troca ou da última falha, a mais recente. Data muito no futuro (relógio mexido) não trava. */
export function esperando(estado: EstadoAutomatico, agora: Date): boolean {
  const marcas = [estado.ultimaTroca, estado.ultimaFalha].filter(ehData).map((d) => Date.parse(d))
  if (!marcas.length) return false
  const janela = ESPERA_AUTOMATICO_MIN * 60_000
  const passou = agora.getTime() - Math.max(...marcas)
  return passou > -janela && passou < janela
}

/** Uma trava esquecida (processo morto no meio) some depois disto. A troca inteira dura bem menos. */
const TRAVA_VELHA_MS = 2 * 60_000

/**
 * Trava entre processos para a troca automática (dois ganchos, ou o gancho e o conector MCP, ao mesmo tempo):
 * cria ~/.specialist-agent/controlador.lock só se ele não existe. Devolve null se outro processo está trocando
 * agora (quem chama não troca: a espera de 10 minutos vale para os dois). Não espera: o gancho não pode travar.
 */
export function comTrava<T>(raiz: string, fn: () => T): { feito: T } | null {
  const arquivo = join(raiz, 'controlador.lock')
  mkdirSync(raiz, { recursive: true })
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      writeFileSync(arquivo, String(process.pid), { flag: 'wx' })
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      let velha = false
      try {
        velha = Date.now() - statSync(arquivo).mtimeMs > TRAVA_VELHA_MS
      } catch {
        // sumiu entre o erro e a conferência: tenta de novo
        velha = true
      }
      if (!velha || tentativa === 1) return null
      try {
        rmSync(arquivo, { force: true })
      } catch {
        return null
      }
    }
  }
  try {
    return { feito: fn() }
  } finally {
    try {
      rmSync(arquivo, { force: true })
    } catch {
      // a trava velha some sozinha depois de TRAVA_VELHA_MS
    }
  }
}
