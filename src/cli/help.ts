// Textos de ajuda, no idioma do processo (os textos ficam em src/core/textos.ts).
import { t } from '../core/textos.ts'
import type { Command } from './args.ts'
import { c, say, BRAND, CLI } from './ui.ts'

const row = (cmd: string, desc: string, alias = '') => say(`    ${(cmd + '  ').padEnd(24)}${alias ? (desc + '  ').padEnd(46) + c.dim(alias) : desc}`)

function general(version: string) {
  const h = t().ajuda
  say()
  say(`  ${c.bold(BRAND)} ${c.dim(version)}`)
  say('  ' + h.descricao)
  say('  ' + h.atende)
  say()
  say('  ' + c.bold(h.uso))
  say(`    ${CLI} ${h.usoArgs}`)
  say()
  say('  ' + c.bold(h.comandos))
  row('contexto', h.cmdContexto, 'context')
  row('biblioteca ' + h.argAcao, h.cmdBiblioteca, 'library')
  row('perfil ' + h.argNome, h.cmdPerfil, 'profile')
  row('sugerir ' + h.argTarefa, h.cmdSugerir, 'suggest')
  row('gancho ligar|desligar', h.cmdGancho, 'hook')
  row('automatico ' + h.argAcao, h.cmdAutomatico, 'automatic')
  row('mcp [--compacto]', h.cmdMcp, 'conector')
  row('ajuda ' + h.argComando,h.cmdAjuda, 'help')
  row('versao', h.cmdVersao, '--version')
  say()
  say('  ' + c.bold(h.exemplos))
  say(`    ${CLI} contexto`)
  say(`    ${CLI} perfil video --simular`)
  say(`    ${CLI} biblioteca guardar playwright --ia claude`)
  say()
  say(`  ${h.maisDetalhes(CLI)}`)
  say()
}

const TOPICS: Partial<Record<Command, () => void>> = {
  mcp() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} mcp`)}  ${c.dim('conector')}`)
    for (const l of h.mcp) say('  ' + l)
    say()
    say('  ' + c.bold(h.mcpLigar))
    say(`    claude mcp add --scope user specialist-agent -- npx -y ${CLI} mcp`)
    say()
    say('  ' + c.bold(h.opcoes))
    row('--compacto', h.mcpCompacto, '--compact')
  },
  contexto() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} contexto [--ia <ia>] [--medir] [--todos]`)}  ${c.dim('context')}`)
    for (const l of h.contexto) say('  ' + l)
    say()
    say('  ' + c.bold(h.opcoes))
    row('--ia <ia>', h.contextoIa, '--ai')
    row('--medir', h.contextoMedir, '--measure')
    row('--todos', h.contextoTodos, '--all')
  },
  biblioteca() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} biblioteca [guardar|devolver|roteador] ${h.argItens} ${h.argOpcoes}`)}  ${c.dim('library')}`)
    for (const l of h.biblioteca) say('  ' + l)
    say()
    say('  ' + c.bold(h.acoes))
    row(h.bibNenhuma, h.bibListar)
    row('guardar ' + h.argItensObrig,h.bibGuardar, 'add')
    row('devolver ' + h.argItensObrig,h.bibDevolver, 'return')
    row('roteador', h.bibRoteador)
    say()
    say('  ' + c.bold(h.opcoes))
    row('--ia <ia>', h.bibIa, '--ai')
    row('--todos', h.bibTodos, '--all')
    row('--simular', h.bibSimular, '--dry-run')
    row('--projeto', h.bibProjeto, '--project')
    say()
    say('  ' + c.bold(h.exemplos))
    say(`    ${CLI} biblioteca guardar playwright --ia claude`)
    say(`    ${CLI} biblioteca devolver --todos`)
  },
  perfil() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} perfil ${h.argNome} [--ia <ia>] [--simular] [--restaurar]`)}  ${c.dim('profile')}`)
    for (const l of h.perfil) say('  ' + l)
    say()
    say('  ' + c.bold(h.exemplos))
    say(`    ${CLI} perfil                      ${h.perfilLista}`)
    say(`    ${CLI} perfil video --simular      ${h.perfilSimular}`)
    say(`    ${CLI} perfil web --ia todas`)
    say(`    ${CLI} perfil fixar caveman        ${h.perfilFixar}`)
    say(`    ${CLI} perfil --restaurar          ${h.perfilRestaurar}`)
  },
  sugerir() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} sugerir ${h.argTarefa} [--ia <ia>] [--gancho]`)}  ${c.dim('suggest')}`)
    for (const l of h.sugerir) say('  ' + l)
    say()
    say('  ' + c.bold(h.opcoes))
    row('--ia <ia>', h.contextoIa, '--ai')
    row('--gancho', h.sugerirGancho, '--hook')
  },
  gancho() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} gancho ligar|desligar|status [--sim]`)}  ${c.dim('hook')}`)
    for (const l of h.gancho) say('  ' + l)
    say()
    say('  ' + c.bold(h.opcoes))
    row('--sim', h.ganchoSim, '--yes')
  },
  automatico() {
    const h = t().ajuda
    say(`  ${c.bold(`${CLI} automatico ligar|desligar|status [--sim]`)}  ${c.dim('automatic')}`)
    for (const l of h.automatico) say('  ' + l)
    say()
    say('  ' + c.bold(h.opcoes))
    row('--sim', h.automaticoSim, '--yes')
  },
  versao() {
    say(`  ${c.bold(`${CLI} versao`)}  ${c.dim('--version')}`)
    say('  ' + t().ajuda.versao)
  },
}

export function printHelp(topic: Command | null | undefined, { version = '' }: { version?: string } = {}): void {
  const show = topic && topic !== 'ajuda' ? TOPICS[topic] : undefined
  if (!show) return general(version)
  say()
  show()
  say()
}
