// Textos de ajuda, em português.
import type { Command } from './args.ts'
import { c, say, BRAND, CLI } from './ui.ts'

const row = (cmd: string, desc: string, alias = '') => say(`    ${cmd.padEnd(21)}${alias ? (desc + '  ').padEnd(46) + c.dim(alias) : desc}`)

function general(version: string) {
  say()
  say(`  ${c.bold(BRAND)} ${c.dim(version)}`)
  say('  Controlador de contexto para IA: tira da conversa o que a tarefa não usa, aplica perfis e mede o custo em tokens.')
  say('  Atende Claude Code, Cursor e Codex.')
  say()
  say('  ' + c.bold('Uso'))
  say(`    ${CLI} <comando> [opções]`)
  say()
  say('  ' + c.bold('Comandos'))
  row('contexto', 'O que cada IA carrega em toda conversa e quanto custa', 'context')
  row('biblioteca <ação>', 'Guarda e devolve skills, agentes e conectores', 'library')
  row('perfil [nome]', 'Liga só o que a tarefa usa (video, web, dados, jogos...)', 'profile')
  row('mcp [--compacto]', 'Conector para a IA achar e carregar skills sob demanda', 'conector')
  row('ajuda [comando]', 'Mostra esta ajuda', 'help')
  row('versao', 'Mostra a versão', '--version')
  say()
  say('  ' + c.bold('Exemplos'))
  say(`    ${CLI} contexto`)
  say(`    ${CLI} perfil video --simular`)
  say(`    ${CLI} biblioteca guardar playwright --ia claude`)
  say()
  say(`  Mais detalhes de um comando: ${CLI} ajuda perfil`)
  say()
}

const TOPICS: Partial<Record<Command, () => void>> = {
  mcp() {
    say(`  ${c.bold(`${CLI} mcp`)}  ${c.dim('conector')}`)
    say('  Liga o controlador à IA como conector MCP. A IA acha e carrega, sob demanda, as skills guardadas na biblioteca')
    say('  (achar_skills, carregar_skill) e vê o que um perfil ligaria (ativar_perfil). Nenhuma ferramenta muda o disco.')
    say()
    say('  ' + c.bold('Para ligar no Claude Code'))
    say(`    claude mcp add --scope user specialist-agent -- npx -y ${CLI} mcp`)
    say()
    say('  ' + c.bold('Opções'))
    row('--compacto', 'descrições e respostas curtas: gasta menos tokens', '--compact')
  },
  contexto() {
    say(`  ${c.bold(`${CLI} contexto [--ia <ia>] [--medir] [--todos]`)}  ${c.dim('context')}`)
    say('  Mostra, para o Claude Code, o Cursor e o Codex, o que carrega em toda conversa (descrições de skills,')
    say('  agentes, comandos, plugins, regras, instruções e ferramentas MCP) e quanto custa em tokens. Diz onde economizar.')
    say()
    say('  ' + c.bold('Opções'))
    row('--ia <ia>', 'claude, cursor, codex ou todas (padrão: as que estão no computador)', '--ai')
    row('--medir', 'liga cada conector MCP do usuário e mede as ferramentas de verdade', '--measure')
    row('--todos', 'mostra todos os itens, também os sem custo', '--all')
  },
  biblioteca() {
    say(`  ${c.bold(`${CLI} biblioteca [guardar|devolver|roteador] [itens...] [opções]`)}  ${c.dim('library')}`)
    say('  Guarda itens em ~/.specialist-agent/biblioteca para não carregarem em toda conversa. Nada é apagado: o')
    say('  manifesto guarda o caminho de volta. A IA acha o que precisa pelo roteador (uma skill pequena) e pelo conector MCP.')
    say()
    say('  ' + c.bold('Ações'))
    row('(nenhuma)', 'lista o que está guardado')
    row('guardar <itens>', 'tira do contexto (ids ou nomes vistos em contexto)', 'add')
    row('devolver <itens>', 'põe de volta onde estava', 'return')
    row('roteador', 'instala o roteador e o conector (o guardar já faz isso)')
    say()
    say('  ' + c.bold('Opções'))
    row('--ia <ia>', 'claude, cursor, codex ou todas', '--ai')
    row('--todos', 'tudo o que pode ser guardado (menos os fixos), ou tudo de volta', '--all')
    row('--simular', 'só mostra o que mudaria', '--dry-run')
    row('--projeto', 'no Cursor, o roteador vira uma regra .mdc do projeto aberto', '--project')
    say()
    say('  ' + c.bold('Exemplos'))
    say(`    ${CLI} biblioteca guardar playwright --ia claude`)
    say(`    ${CLI} biblioteca devolver --todos`)
  },
  perfil() {
    say(`  ${c.bold(`${CLI} perfil [nome] [--ia <ia>] [--simular] [--restaurar]`)}  ${c.dim('profile')}`)
    say('  Um perfil liga só o que uma tarefa usa e guarda o resto na biblioteca. Os padrões são video, web,')
    say('  dados, jogos, dev, terminal, local e reversa; os seus ficam em ~/.specialist-agent/perfis.json.')
    say('  Plugins com hooks e os itens fixos ficam sempre ligados. Sem --ia, vale para o Claude Code.')
    say()
    say('  ' + c.bold('Exemplos'))
    say(`    ${CLI} perfil                      lista os perfis`)
    say(`    ${CLI} perfil video --simular      mostra o que liga e o que guarda`)
    say(`    ${CLI} perfil web --ia todas`)
    say(`    ${CLI} perfil fixar caveman        fica ligado em todos os perfis`)
    say(`    ${CLI} perfil --restaurar          volta ao que era antes dos perfis`)
  },
  versao() {
    say(`  ${c.bold(`${CLI} versao`)}  ${c.dim('--version')}`)
    say('  Mostra a versão instalada.')
  },
}

export function printHelp(topic: Command | null | undefined, { version = '' }: { version?: string } = {}): void {
  const show = topic && topic !== 'ajuda' ? TOPICS[topic] : undefined
  if (!show) return general(version)
  say()
  show()
  say()
}
