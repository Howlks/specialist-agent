// specialist-agent sugerir: diz o perfil e os itens guardados que servem a uma tarefa. Com --gancho, responde no
// formato do evento UserPromptSubmit do Claude Code. Só lê (biblioteca, perfis e o que o adaptador já sabe ler):
// sem rede, sem medir conector, sem histórico, e nunca muda o disco, a não ser com o modo automático ligado pela
// pessoa (`automatico ligar`): aí o gancho aplica sozinho o perfil de confiança alta (ver aplicarAutomatico).
import { contextoAutomatico, contextoDoGancho, promptDoGancho, saidaDoGancho } from '../../core/controlador/gancho.ts'
import { type Controlador } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { UsageError, flagText, type Flags } from '../args.ts'
import { abrirControlador, lerIa } from '../controlador.ts'
import { CLI, c, say, wrap } from '../ui.ts'

/** Até 5 itens: o mesmo ranking de achar_skills. */
const LIMITE = 5

/**
 * A resposta do gancho para o que o Claude Code mandou no stdin: uma linha de JSON, ou '' quando nada combina.
 * Nunca lança: qualquer erro (stdin inválido, biblioteca ilegível...) vale vazio.
 */
export function respostaDoGancho(entrada: string, abrir: () => Controlador = abrirControlador): string {
  try {
    const prompt = promptDoGancho(entrada)
    if (!prompt) return ''
    const ctl = abrir()
    // Modo automático ligado pela pessoa: com confiança alta num perfil que não é o ativo, aplica e avisa a IA.
    // Qualquer outra situação (desligado, dúvida, espera de 10 minutos, falha desfeita) cai na sugestão de sempre.
    const ligado = ctl.automatico().automatico
    if (ligado) {
      const confiante = ctl.perfilConfiante(prompt)
      const auto = confiante ? ctl.aplicarAutomatico(confiante.id, 'claude') : null
      if (auto?.aplicado) return JSON.stringify(saidaDoGancho(contextoAutomatico(auto.resultado.perfil || confiante!.id)))
    }
    const texto = contextoDoGancho(ctl.achar(prompt, { ia: 'claude', limite: LIMITE }), { automatico: ligado })
    return texto ? JSON.stringify(saidaDoGancho(texto)) : ''
  } catch {
    return ''
  }
}

/** O stdin inteiro. Terminal interativo ou entrada que não termina valem vazio: o gancho nunca fica preso. */
function lerStdin(limiteMs = 3000): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin
    if (stdin.isTTY) return resolve('')
    let texto = ''
    const fim = () => {
      clearTimeout(timer)
      stdin.pause()
      resolve(texto)
    }
    const timer = setTimeout(fim, limiteMs)
    stdin.setEncoding('utf8')
    stdin.on('data', (d) => (texto += d))
    stdin.on('end', fim)
    stdin.on('error', fim)
  })
}

/** O gancho do Claude Code: sai sempre com 0, e só escreve quando tem o que dizer. */
export async function sugerirGancho(): Promise<number> {
  try {
    const resposta = respostaDoGancho(await lerStdin())
    if (resposta) process.stdout.write(resposta + '\n')
  } catch {
    // nunca bloqueia o pedido
  }
  return 0
}

export function sugerir(ctl: Controlador, rest: string[], flags: Flags): number {
  const tarefa = rest.join(' ').trim()
  if (!tarefa) throw new UsageError(t().sug.faltaTarefa(CLI))
  const pedida = lerIa(flagText(flags, 'ia'))
  const r = ctl.achar(tarefa, { ia: pedida && pedida !== 'todas' ? pedida : 'claude', limite: LIMITE })
  if (!r.itens.length && !r.perfil) return 0
  const x = t().sug
  say()
  if (r.perfil) {
    say(`  ${c.bold(x.perfil(r.perfil.id, r.perfil.nome))}`)
    say(c.dim(`  ${x.aplicar(CLI, r.perfil.id)}`))
  }
  if (r.itens.length) {
    say()
    say(`  ${c.bold(x.itens)}`)
    for (const i of r.itens) say(wrap(`${i.id}  ${c.dim(i.resumo)}`, 4))
    say(c.dim(`  ${x.carregar}`))
  }
  say()
  return 0
}

export const cmdSugerir = (rest: string[], flags: Flags) => sugerir(abrirControlador(), rest, flags)
