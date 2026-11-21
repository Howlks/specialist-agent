// O gancho UserPromptSubmit do Claude Code: lê o pedido, monta o texto curto para a IA e diz qual comando liga o gancho.
// Regras puras: nada aqui toca o disco.

/** O comando do gancho. É o que a pessoa teria de digitar. */
export const COMANDO_GANCHO = 'specialist-agent sugerir --gancho'

/**
 * O comando que vai no plugin e no settings.json: roda o COMANDO_GANCHO e sai sempre com 0, calado, mesmo se o
 * comando não estiver no PATH. Usa o node (que o pacote já exige) para valer igual no Windows, no Mac e no Linux:
 * o shell do gancho pode ser bash, cmd ou PowerShell. O stdin passa direto para o comando.
 */
export const COMANDO_GANCHO_PORTATIL = `node -e "require('child_process').spawnSync('${COMANDO_GANCHO}',{shell:true,stdio:['inherit','inherit','ignore']})"`

/** O comando que desfaz um perfil aplicado. */
export const COMANDO_DESFAZER = 'specialist-agent perfil --restaurar'

/** O texto para a IA tem no máximo isto, em caracteres. */
export const MAX_CONTEXTO = 600

/** Do que o Claude Code manda no stdin (JSON do evento), só o campo "prompt". Qualquer outra coisa vale vazio. */
export function promptDoGancho(entrada: string): string {
  try {
    const dados = JSON.parse(entrada.replace(/^﻿/, '')) as { prompt?: unknown }
    return typeof dados?.prompt === 'string' ? dados.prompt.trim().slice(0, 4000) : ''
  } catch {
    return ''
  }
}

export interface Sugestao {
  itens: readonly { id: string }[]
  perfil: { id: string } | null
}

/**
 * O comando que desfaz um perfil aplicado na IA dada. Sem --ia o comando perfil só restaura o Claude Code:
 * para o Cursor e o Codex o `--ia` é obrigatório.
 */
export const comandoDesfazer = (ia: string = 'claude') => (ia === 'claude' ? COMANDO_DESFAZER : `${COMANDO_DESFAZER} --ia ${ia}`)

/**
 * O texto curto, em inglês, que vai para a IA. Vazio quando nada combina. Com o modo automático ligado, não
 * convida a chamar ativar_perfil: lá ele aplica de verdade, e a baixa confiança não pode virar troca.
 */
export function contextoDoGancho({ itens, perfil }: Sugestao, { automatico = false }: { automatico?: boolean } = {}): string {
  if (!itens.length && !perfil) return ''
  const sugestao = perfil ? ` Suggested profile: ${perfil.id}.` : ''
  const fim = automatico
    ? ' Load an item with carregar_skill (id) from the specialist-agent connector.'
    : ' Load an item with carregar_skill (id) or preview a profile with ativar_perfil (name), both from the specialist-agent connector.'
  const montar = (ids: readonly string[]) =>
    (ids.length ? `Specialist Agent library items that may fit this task: ${ids.join(', ')}.` : 'Specialist Agent has a profile that may fit this task.') + sugestao + fim
  const ids = itens.map((i) => i.id)
  // Tira ids do fim até caber: o texto nunca passa do limite.
  while (ids.length > 1 && montar(ids).length > MAX_CONTEXTO) ids.pop()
  return montar(ids).slice(0, MAX_CONTEXTO)
}

/** A saída do gancho no formato do Claude Code para UserPromptSubmit. */
export const saidaDoGancho = (additionalContext: string) => ({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } })

/** Quanto tempo, em minutos, o modo automático espera entre uma troca de perfil e a próxima. */
export const ESPERA_AUTOMATICO_MIN = 10

/**
 * O texto, em inglês, para a IA quando o modo automático ligou um perfil: qual foi, que vale por inteiro na próxima
 * conversa (conector MCP e skills carregam no início), que agora ela usa carregar_skill, e como desfazer.
 */
export function contextoAutomatico(perfil: string): string {
  return (
    `Specialist Agent automatic mode (turned on by the user) just switched the context profile to "${perfil}" for this task. ` +
    'It takes full effect in the next conversation, because MCP connectors and skills load at the start; until then, use carregar_skill (id) from the specialist-agent connector for anything you need. ' +
    `Tell the user briefly. To undo: ${COMANDO_DESFAZER}`
  ).slice(0, MAX_CONTEXTO)
}
