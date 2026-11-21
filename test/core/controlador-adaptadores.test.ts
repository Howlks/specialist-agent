// Os adaptadores de cada IA contra uma pasta de usuário falsa: o que acham, quanto custa e onde mora o roteador.
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { criarClaude } from '../../src/core/node/controlador/claude.ts'
import { criarCodex } from '../../src/core/node/controlador/codex.ts'
import { criarCursor, custoRegra } from '../../src/core/node/controlador/cursor.ts'
import { digital, type Medidas } from '../../src/core/node/controlador/adaptador.ts'
import { custoListagem, custoMcpCheio, custoMcpNomes, estimarTokens, MCP_SEM_MEDIDA } from '../../src/core/controlador/tokens.ts'
import { escrever, montarCasa, skill } from './casa-falsa.ts'

const porId = <T extends { id: string }>(lista: T[]) => Object.fromEntries(lista.map((x) => [x.id, x]))
const ferramentas = [
  { name: 'navigate', description: 'Open a page.', inputSchema: { type: 'object', properties: { url: { type: 'string' } } } },
  { name: 'click', description: 'Click.', inputSchema: { type: 'object' } },
]

describe('adaptador do Claude Code', { timeout: 30000 }, () => {
  const casa = montarCasa()
  const amb = { home: casa.home, projeto: casa.projeto, env: {}, os: 'linux' as const }
  const claude = criarClaude(amb)
  const itens = porId(claude.inventario({}))

  it('acha skills, agentes, comandos, plugins, conectores e o CLAUDE.md, do usuário e do projeto', () => {
    expect(claude.presente()).toBe(true)
    for (const id of [
      'claude:skill:remotion-video',
      'claude:skill:frontend-ui',
      'claude:agente:game-designer',
      'claude:comando:deploy',
      'claude:plugin:vid@mkt',
      'claude:plugin:hooky@mkt',
      'claude:mcp:playwright',
      'claude:mcp:postgres',
      'claude:instrucoes:CLAUDE.md',
      'claude:projeto:skill:proj-skill',
      'claude:projeto:mcp:local1',
      'claude:projeto:mcp:compartilhado',
    ])
      expect(itens[id], id).toBeTruthy()
    expect(itens['claude:skill:remotion-video']!.gerenciavel).toBe(true)
    expect(itens['claude:projeto:skill:proj-skill']!.gerenciavel).toBe(false)
    expect(itens['claude:instrucoes:CLAUDE.md']!.gerenciavel).toBe(false)
  })

  it('custo: descrição da skill, zero para skill manual, CLAUDE.md inteiro', () => {
    const s = itens['claude:skill:frontend-ui']!
    expect(s.tokens).toBe(custoListagem('frontend-ui', 'Build web pages and UI components with React and Tailwind.'))
    expect(itens['claude:skill:manual-only']!.tokens).toBe(0)
    expect(itens['claude:instrucoes:CLAUDE.md']!.tokens).toBe(estimarTokens('# Regras\n\nResponda em português.\n'))
  })

  it('plugin soma as partes e marca hooks; desligar é por enabledPlugins', () => {
    const vid = itens['claude:plugin:vid@mkt']!
    expect(vid.partes!.map((p) => p.id)).toEqual(['claude:skill:vid:subtitles', 'claude:agente:vid:editor'])
    expect(vid.tokens).toBe(custoListagem('vid:subtitles', 'Add subtitles and captions to video files with ffmpeg.') + custoListagem('vid:editor', 'Edits video timelines.'))
    expect(vid.temHooks).toBe(false)
    expect(itens['claude:plugin:hooky@mkt']!.temHooks).toBe(true)
    expect(vid.alavanca).toEqual({ modo: 'flag', arquivo: join(casa.home, '.claude', 'settings.json'), chave: ['enabledPlugins', 'vid@mkt'] })
  })

  it('MCP: com a busca de ferramentas (padrão) só os nomes; medido usa as ferramentas reais', () => {
    const pw = itens['claude:mcp:playwright']!
    expect(pw.estimado).toBe(true)
    expect(pw.tokens).toBe(MCP_SEM_MEDIDA.ferramentas * MCP_SEM_MEDIDA.porNome)
    expect(pw.tokensCheio).toBe(MCP_SEM_MEDIDA.ferramentas * MCP_SEM_MEDIDA.porFerramenta)
    const medidas: Medidas = { [digital({ command: 'npx', args: ['@playwright/mcp@latest'] })]: { ferramentas, em: '2026-11-09' } }
    const medido = porId(claude.inventario(medidas))['claude:mcp:playwright']!
    expect(medido.estimado).toBe(false)
    expect(medido.tokens).toBe(custoMcpNomes('playwright', ferramentas))
    expect(medido.tokensCheio).toBe(custoMcpCheio(ferramentas))
    expect(medido.ferramentas).toEqual(['navigate', 'click'])
    const semBusca = porId(criarClaude({ ...amb, env: { ENABLE_TOOL_SEARCH: 'false' } }).inventario(medidas))['claude:mcp:playwright']!
    expect(semBusca.tokens).toBe(custoMcpCheio(ferramentas))
  })

  it('skillOverrides e disabledMcpServers contam como desligados', () => {
    const c2 = montarCasa()
    escrever(join(c2.home, '.claude', 'settings.json'), { skillOverrides: { 'frontend-ui': 'off', 'sql-helper': 'name-only' } })
    const json = { mcpServers: { a: { command: 'x' } }, projects: { [c2.projeto.replace(/\\/g, '/')]: { disabledMcpServers: ['a'] } } }
    escrever(join(c2.home, '.claude.json'), json)
    const i = porId(criarClaude({ home: c2.home, projeto: c2.projeto, env: {}, os: 'linux' }).inventario({}))
    expect(i['claude:skill:frontend-ui']!.ligado).toBe(false)
    expect(i['claude:skill:frontend-ui']!.tokens).toBe(0)
    expect(i['claude:skill:sql-helper']!.tokens).toBe(estimarTokens('- sql-helper'))
    expect(i['claude:mcp:a']!.ligado).toBe(false)
  })

  it('CLAUDE_CONFIG_DIR troca a pasta', () => {
    const c3 = montarCasa()
    const outra = join(c3.raiz, 'outra')
    escrever(join(outra, 'skills', 'so-aqui', 'SKILL.md'), skill('so-aqui', 'Only here.'))
    const i = porId(criarClaude({ home: c3.home, projeto: null, env: { CLAUDE_CONFIG_DIR: outra }, os: 'linux' }).inventario({}))
    expect(i['claude:skill:so-aqui']).toBeTruthy()
    expect(i['claude:skill:remotion-video']).toBeUndefined()
  })

  it('roteador: skill em ~/.claude/skills e o conector em ~/.claude.json (cmd /c no Windows)', () => {
    const r = claude.roteador()
    expect(r.arquivo).toBe(join(casa.home, '.claude', 'skills', 'specialist-roteador', 'SKILL.md'))
    expect(r.jaVisivel).toBe(false)
    expect(r.conector!.alavanca).toEqual({ modo: 'json', arquivo: join(casa.home, '.claude.json'), chave: ['mcpServers', 'specialist-agent'] })
    expect(r.conector!.valor.args).toContain('--compacto')
    expect(criarClaude({ ...amb, os: 'win' }).roteador().conector!.valor.command).toBe('cmd')
  })

  it('com o plugin do Specialist Agent ligado, não registra o conector de novo', () => {
    const c4 = montarCasa()
    escrever(join(c4.home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'specialist-agent@specialist-agent': [{ scope: 'user', installPath: join(c4.cache, 'sa') }] } })
    expect(criarClaude({ home: c4.home, projeto: null, env: {}, os: 'linux' }).roteador().conector).toBeNull()
  })
})

describe('adaptador do Cursor', { timeout: 30000 }, () => {
  const casa = montarCasa()
  const cursor = criarCursor({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux' })
  const itens = porId(cursor.inventario({}))

  it('lê as próprias skills e as do Claude Code e do Codex (sem mexer nelas)', () => {
    expect(itens['cursor:skill:cursor-web']!.gerenciavel).toBe(true)
    expect(itens['cursor:skill:remotion-video']!.gerenciavel).toBe(false)
    expect(itens['cursor:skill:remotion-video']!.motivo).toMatch(/Claude Code/)
    // ~/.agents/skills é do Codex quando ele está no computador.
    expect(itens['cursor:skill:codex-data']!.gerenciavel).toBe(false)
  })

  it('regras: sempre aplicada custa o texto, pela IA custa a descrição, por arquivo não custa', () => {
    expect(itens['cursor:projeto:regra:sempre']!.tokens).toBeGreaterThan(100)
    expect(itens['cursor:projeto:regra:pela-ia']!.tokens).toBe(custoListagem('pela-ia', 'Regras de banco de dados'))
    expect(itens['cursor:projeto:regra:por-arquivo']!.tokens).toBe(0)
    expect(custoRegra('x', '', {}, 'corpo')).toBe(0)
  })

  it('conector remoto (figma) fica na estimativa; o do projeto não é gerenciável', () => {
    expect(itens['cursor:mcp:figma']!.estimado).toBe(true)
    expect(itens['cursor:mcp:figma']!.tokens).toBe(MCP_SEM_MEDIDA.ferramentas * MCP_SEM_MEDIDA.porFerramenta)
    expect(itens['cursor:instrucoes:AGENTS.md']).toBeUndefined()
    expect(itens['cursor:projeto:instrucoes:AGENTS.md']!.tokens).toBeGreaterThan(0)
  })

  it('roteador: skill do usuário, ou regra .mdc do projeto com --projeto', () => {
    const r = cursor.roteador()
    expect(r.arquivo).toBe(join(casa.home, '.cursor', 'skills', 'specialist-roteador', 'SKILL.md'))
    expect(r.conector!.alavanca).toEqual({ modo: 'json', arquivo: join(casa.home, '.cursor', 'mcp.json'), chave: ['mcpServers', 'specialist-agent'] })
    const regra = cursor.roteador({ projeto: true })
    expect(regra.arquivo).toBe(join(casa.projeto, '.cursor', 'rules', 'specialist-roteador.mdc'))
    expect(regra.texto).toMatch(/alwaysApply: false/)
  })

  it('não cria outro roteador se já enxerga o do Claude Code', () => {
    escrever(join(casa.home, '.claude', 'skills', 'specialist-roteador', 'SKILL.md'), skill('specialist-roteador', 'x'))
    expect(cursor.roteador().jaVisivel).toBe(true)
  })
})

describe('adaptador do Codex', { timeout: 30000 }, () => {
  const casa = montarCasa()
  const codex = criarCodex({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux' })
  const itens = porId(codex.inventario({}))

  it('skills de ~/.agents/skills com o caminho no custo; skills.config desliga', () => {
    const s = itens['codex:skill:codex-data']!
    expect(s.gerenciavel).toBe(true)
    expect(s.tokens).toBe(custoListagem('codex-data', 'Pandas and CSV data analysis.', { extra: join(casa.home, '.agents', 'skills', 'codex-data', 'SKILL.md') }))
    expect(itens['codex:skill:skill-desligada']!.ligado).toBe(false)
    expect(itens['codex:skill:skill-desligada']!.tokens).toBe(0)
  })

  it('conectores do config.toml, com enabled = false e alavanca toml', () => {
    expect(itens['codex:mcp:blender']!.ligado).toBe(true)
    expect(itens['codex:mcp:blender']!.alavanca).toEqual({ modo: 'toml', arquivo: join(casa.home, '.codex', 'config.toml'), tabela: ['mcp_servers', 'blender'] })
    expect(itens['codex:mcp:parado']!.ligado).toBe(false)
    expect(itens['codex:mcp:parado']!.tokens).toBe(0)
    expect(codex.conectores().map((c) => c.nome)).toEqual(['blender', 'parado'])
  })

  it('AGENTS.md do CODEX_HOME (o override ganha) e do projeto', () => {
    expect(itens['codex:instrucoes:AGENTS.md']!.tokens).toBe(estimarTokens('# Codex\n\nSempre rode os testes.\n'))
    expect(itens['codex:projeto:instrucoes:AGENTS.md']).toBeTruthy()
    escrever(join(casa.home, '.codex', 'AGENTS.override.md'), 'override')
    expect(porId(codex.inventario({}))['codex:instrucoes:AGENTS.override.md']!.tokens).toBe(estimarTokens('override'))
  })

  it('CODEX_HOME troca a pasta; roteador em ~/.agents/skills e tabela no config.toml', () => {
    const outra = join(casa.raiz, 'codex-home')
    escrever(join(outra, 'config.toml'), '[mcp_servers.so-aqui]\ncommand = "x"\n')
    const c2 = criarCodex({ home: casa.home, projeto: null, env: { CODEX_HOME: outra }, os: 'linux' })
    expect(c2.conectores().map((c) => c.nome)).toEqual(['so-aqui'])
    const r = codex.roteador()
    expect(r.arquivo).toBe(join(casa.home, '.agents', 'skills', 'specialist-roteador', 'SKILL.md'))
    expect(r.conector!.alavanca).toEqual({ modo: 'toml', arquivo: join(casa.home, '.codex', 'config.toml'), tabela: ['mcp_servers', 'specialist-agent'] })
  })

  it('sem a pasta da IA, ela não está presente', () => {
    const vazia = montarCasa()
    const amb = { home: join(vazia.raiz, 'ninguem'), projeto: null, env: {}, os: 'linux' as const }
    expect(criarCodex(amb).presente()).toBe(false)
    expect(criarCursor(amb).presente()).toBe(false)
    expect(criarClaude(amb).presente()).toBe(false)
    expect(criarClaude(amb).inventario({})).toEqual([])
  })
})

describe('conector do Specialist Agent no Windows: cmd /c npx (R14)', () => {
  const ARGS = ['-y', 'specialist-agent', 'mcp', '--compacto']

  it('Cursor e Codex com os: win registram cmd /c npx, como o Claude Code; fora do Windows continua npx', () => {
    const casa = montarCasa()
    const amb = (os: 'win' | 'linux' | 'mac') => ({ home: casa.home, projeto: casa.projeto, env: {}, os })
    for (const criar of [criarClaude, criarCursor, criarCodex]) {
      expect(criar(amb('win')).roteador().conector!.valor, criar.name).toEqual({ ...(criar === criarClaude ? { type: 'stdio' } : {}), command: 'cmd', args: ['/c', 'npx', ...ARGS] })
      for (const os of ['linux', 'mac'] as const) expect(criar(amb(os)).roteador().conector!.valor.command, `${criar.name} ${os}`).toBe('npx')
    }
    expect(criarCursor(amb('linux')).roteador().conector!.valor).toEqual({ command: 'npx', args: ARGS })
  })
})
