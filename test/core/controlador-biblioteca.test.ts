// Biblioteca e perfis: guardar e devolver cada tipo de item, perfil liga e desliga, restauração volta tudo,
// nada é apagado, o roteador entra e sai, achar e carregar sob demanda, e a medida dos conectores.
import { describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lerToml, tabelaPorCaminho } from '../../src/core/controlador/toml.ts'
import { criarControlador } from '../../src/core/node/controlador/controlador.ts'
import { medirServidor } from '../../src/core/node/controlador/medir.ts'
import { escrever, fotografar, montarCasa } from './casa-falsa.ts'

import { catalog } from './catalogo-falso.ts'
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const AGORA = () => new Date('2026-11-09T12:00:00Z')

function novo() {
  const casa = montarCasa()
  const ctl = criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux', catalog, agora: AGORA })
  // A foto ignora o que é do próprio Specialist Agent (biblioteca, manifesto, perfis).
  const foto = () => fotografar(casa.raiz, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
  return { casa, ctl, foto }
}

const ids = (lista: { id: string }[]) => lista.map((x) => x.id).sort()

describe('biblioteca: guardar e devolver', { timeout: 30000 }, () => {
  it('skill (pasta), agente e comando (arquivo) vão para a biblioteca e voltam iguais', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    const [r] = ctl.guardar(['remotion-video', 'claude:agente:game-designer', 'deploy'], { ia: 'claude' })
    expect(ids(r!.guardar)).toEqual(['claude:agente:game-designer', 'claude:comando:deploy', 'claude:skill:remotion-video'])
    expect(r!.erros).toEqual([])
    expect(existsSync(join(casa.home, '.claude', 'skills', 'remotion-video'))).toBe(false)
    const lib = join(casa.home, '.specialist-agent', 'biblioteca', 'claude')
    expect(readFileSync(join(lib, 'skill', 'remotion-video', 'rules', 'timing.md'), 'utf8')).toBe('Use frames, not seconds.')
    expect(existsSync(join(lib, 'agente', 'game-designer.md'))).toBe(true)
    // Some do contexto, aparece como guardado e o custo cai.
    const resumo = ctl.contexto(['claude'])[0]!
    expect(resumo.itens.find((i) => i.id === 'claude:skill:remotion-video')!.naBiblioteca).toBe(true)
    expect(resumo.biblioteca.itens).toBe(3)
    expect(r!.economia).toBeGreaterThan(0)
    // O roteador entrou com o conector.
    expect(existsSync(join(casa.home, '.claude', 'skills', 'specialist-roteador', 'SKILL.md'))).toBe(true)
    expect(json(join(casa.home, '.claude.json')).mcpServers['specialist-agent'].args).toContain('--compacto')
    const [d] = ctl.devolver([], { ia: 'claude', todos: true })
    expect(ids(d!.ligar)).toEqual(['claude:agente:game-designer', 'claude:comando:deploy', 'claude:skill:remotion-video'])
    // Biblioteca vazia: o roteador e o conector saem, e tudo fica como antes, byte a byte.
    expect(foto()).toEqual(antes)
  })

  it('conector MCP (json): a entrada sai do ~/.claude.json e volta com tudo o que tinha', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    ctl.guardar(['playwright'], { ia: 'claude' })
    const cfg = json(join(casa.home, '.claude.json'))
    expect(cfg.mcpServers.playwright).toBeUndefined()
    expect(cfg.numStartups).toBe(3)
    expect(json(join(casa.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json'))).toEqual({ type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] })
    ctl.devolver(['claude:mcp:playwright'])
    expect(foto()).toEqual(antes)
  })

  it('plugin (flag): enabledPlugins = false e volta ao valor de antes', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    ctl.guardar(['vid@mkt'], { ia: 'claude' })
    expect(json(join(casa.home, '.claude', 'settings.json')).enabledPlugins['vid@mkt']).toBe(false)
    const plugin = ctl.universo('claude').find((i) => i.id === 'claude:plugin:vid@mkt')!
    expect(plugin.naBiblioteca).toBe(true)
    expect(plugin.tokens).toBe(0)
    ctl.devolver(['vid@mkt'], { ia: 'claude' })
    expect(foto()).toEqual(antes)
  })

  it('Codex (toml): enabled = false na tabela, e a linha sai na volta', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    ctl.guardar(['codex:mcp:blender'])
    const toml = readFileSync(join(casa.home, '.codex', 'config.toml'), 'utf8')
    expect(tabelaPorCaminho(lerToml(toml), ['mcp_servers', 'blender'])!.valores.enabled).toBe(false)
    expect(toml).toContain('# conectores')
    // O roteador do Codex: skill em ~/.agents/skills e a tabela do conector.
    expect(tabelaPorCaminho(lerToml(toml), ['mcp_servers', 'specialist-agent'])!.valores.args).toContain('--compacto')
    expect(existsSync(join(casa.home, '.agents', 'skills', 'specialist-roteador', 'SKILL.md'))).toBe(true)
    ctl.devolver(['codex:mcp:blender'])
    expect(foto()).toEqual(antes)
  })

  it('Cursor (json do mcp.json e skill própria)', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    ctl.guardar(['figma', 'cursor-web'], { ia: 'cursor' })
    expect(json(join(casa.home, '.cursor', 'mcp.json')).mcpServers.figma).toBeUndefined()
    expect(json(join(casa.home, '.cursor', 'mcp.json')).mcpServers['specialist-agent']).toBeTruthy()
    ctl.devolver([], { ia: 'cursor', todos: true })
    expect(foto()).toEqual(antes)
  })

  it('não mexe no que não é gerenciável e não sobrescreve quem ocupou o lugar', () => {
    const { casa, ctl } = novo()
    expect(() => ctl.guardar(['claude:projeto:skill:proj-skill'], { ia: 'claude' })).toThrow(/Não achei/)
    expect(() => ctl.guardar(['specialist-roteador'], { ia: 'claude' })).toThrow(/Não achei/)
    ctl.guardar(['frontend-ui'], { ia: 'claude' })
    escrever(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'), 'outra versão')
    const [r] = ctl.devolver(['frontend-ui'], { ia: 'claude' })
    expect(r!.erros[0]!.erro).toMatch(/já existe outro/)
    expect(readFileSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'), 'utf8')).toBe('outra versão')
    expect(ctl.universo('claude').filter((i) => i.naBiblioteca).map((i) => i.nome)).toContain('frontend-ui')
  })

  it('se mover falha, a anotação no manifesto sai e o erro aparece', () => {
    const { casa, ctl } = novo()
    const item = ctl.universo('claude').find((i) => i.id === 'claude:skill:sql-helper')!
    rmSync(join(casa.home, '.claude', 'skills', 'sql-helper'), { recursive: true })
    expect(() => ctl.biblioteca.guardar(item)).toThrow()
    expect(ctl.biblioteca.ler().guardados).toEqual([])
  })

  it('--simular não muda nada', () => {
    const { ctl, foto } = novo()
    const antes = foto()
    const [r] = ctl.guardar([], { ia: 'claude', todos: true, simular: true })
    expect(r!.simulado).toBe(true)
    expect(r!.guardar.length).toBeGreaterThan(5)
    expect(foto()).toEqual(antes)
  })
})

describe('perfis: liga, desliga e restaura', { timeout: 30000 }, () => {
  it('perfil video deixa ligado só o que é de vídeo (e os fixos), e a restauração volta tudo', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    ctl.fixar(['caveman'])
    const r = ctl.aplicarPerfil('video', 'claude')
    expect(r.perfil).toBe('video')
    expect(r.erros).toEqual([])
    const guardados = ids(r.guardar)
    for (const id of ['claude:skill:frontend-ui', 'claude:skill:sql-helper', 'claude:agente:game-designer', 'claude:comando:deploy', 'claude:mcp:playwright', 'claude:mcp:postgres']) expect(guardados).toContain(id)
    // Ficam: a skill de vídeo, o plugin de vídeo, o plugin com hooks, a fixa e o que não é gerenciável.
    for (const id of ['claude:skill:remotion-video', 'claude:plugin:vid@mkt', 'claude:plugin:hooky@mkt', 'claude:skill:caveman', 'claude:skill:manual-only']) expect(guardados).not.toContain(id)
    expect(existsSync(join(casa.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(casa.projeto, '.claude', 'skills', 'proj-skill', 'SKILL.md'))).toBe(true)
    expect(r.reiniciar).toBe(true)
    expect(r.economia).toBeGreaterThan(0)
    expect(ctl.contexto(['claude'])[0]!.perfil).toBe('video')

    // Trocar de perfil: o de vídeo sai, o de web entra.
    const web = ctl.aplicarPerfil('web', 'claude')
    expect(ids(web.ligar)).toContain('claude:skill:frontend-ui')
    expect(ids(web.guardar)).toContain('claude:skill:remotion-video')

    const volta = ctl.restaurar('claude')!
    expect(volta.erros).toEqual([])
    expect(ctl.contexto(['claude'])[0]!.perfil).toBeNull()
    expect(foto()).toEqual(antes)
    expect(ctl.restaurar('claude')).toBeNull()
  })

  it('a economia do perfil e a da volta se anulam', () => {
    const { ctl } = novo()
    const ida = ctl.aplicarPerfil('video', 'claude')
    const volta = ctl.restaurar('claude')!
    expect(ida.economia).toBeGreaterThan(0)
    expect(volta.economia).toBe(-ida.economia)
    expect(ctl.contexto(['claude'])[0]!.biblioteca).toEqual({ itens: 0, tokens: 0 })
  })

  it('a restauração respeita o que já estava guardado antes do perfil e o que a pessoa guardou depois', () => {
    const { ctl } = novo()
    ctl.guardar(['postgres'], { ia: 'claude' })
    ctl.aplicarPerfil('dados', 'claude')
    // O perfil de dados devolve o postgres; a pessoa guarda o sql-helper na mão.
    expect(ctl.universo('claude').find((i) => i.id === 'claude:mcp:postgres')!.naBiblioteca).toBeFalsy()
    ctl.guardar(['sql-helper'], { ia: 'claude' })
    ctl.restaurar('claude')
    const naBib = ctl.universo('claude').filter((i) => i.naBiblioteca).map((i) => i.id).sort()
    expect(naBib).toEqual(['claude:mcp:postgres', 'claude:skill:sql-helper'])
  })

  it('perfil no Codex usa enabled = false e volta', () => {
    const { ctl, foto } = novo()
    const antes = foto()
    const r = ctl.aplicarPerfil('jogos', 'codex')
    expect(ids(r.guardar)).toEqual(['codex:skill:codex-data'])
    // blender é de jogos (3D): fica ligado.
    expect(ids(r.guardar)).not.toContain('codex:mcp:blender')
    ctl.restaurar('codex')
    expect(foto()).toEqual(antes)
  })

  it('simular mostra o plano sem mudar; perfil desconhecido é erro', () => {
    const { ctl, foto } = novo()
    const antes = foto()
    const r = ctl.aplicarPerfil('video', 'claude', { simular: true })
    expect(r.guardar.length).toBeGreaterThan(0)
    expect(foto()).toEqual(antes)
    expect(ctl.contexto(['claude'])[0]!.perfil).toBeNull()
    expect(() => ctl.aplicarPerfil('nao-existe', 'claude')).toThrow(/Perfil desconhecido/)
  })
})

describe('roteador sob demanda: achar e carregar', { timeout: 30000 }, () => {
  it('acha na biblioteca, com o perfil sugerido, e carrega as instruções', () => {
    const { ctl } = novo()
    ctl.aplicarPerfil('web', 'claude')
    const r = ctl.achar('fazer um vídeo com legenda', { ia: 'claude' })
    expect(r.perfil!.id).toBe('video')
    expect(r.itens.map((i) => i.id)).toContain('claude:skill:remotion-video')
    expect(r.itens.every((i) => !i.ligado)).toBe(true)
    // O que já está ligado não volta (a IA já vê); com todos, volta.
    expect(ctl.achar('react tailwind', { ia: 'claude' }).itens.map((i) => i.id)).not.toContain('claude:skill:frontend-ui')
    expect(ctl.achar('react tailwind', { ia: 'claude', todos: true }).itens[0]!.id).toBe('claude:skill:frontend-ui')

    const s = ctl.carregar('claude:skill:remotion-video', { ia: 'claude' }) as Record<string, unknown>
    expect(s.instrucoes).toBe('# remotion-video\n\nInstruções de remotion-video.')
    expect(s.arquivos).toEqual(['rules/timing.md'])
    expect(String(s.pasta)).toMatch(/biblioteca/)
    const mcp = ctl.carregar('claude:mcp:postgres', { ia: 'claude' }) as Record<string, unknown>
    expect(mcp.comoLigar).toMatch(/biblioteca devolver/)
    expect(ctl.carregar('nada', { ia: 'claude' })).toEqual({ erro: 'Não achei "nada". Use achar_skills primeiro.' })
  })

  it('acha e carrega uma skill de dentro de um plugin desligado', () => {
    const { ctl } = novo()
    ctl.guardar(['vid@mkt'], { ia: 'claude' })
    const r = ctl.achar('subtitles for a video', { ia: 'claude' })
    expect(r.itens[0]!.id).toBe('claude:skill:vid:subtitles')
    const s = ctl.carregar('claude:skill:vid:subtitles', { ia: 'claude' }) as Record<string, unknown>
    expect(s.instrucoes).toMatch(/Instruções de subtitles/)
    const a = ctl.carregar('claude:agente:vid:editor', { ia: 'claude' }) as Record<string, unknown>
    expect(a.nota).toMatch(/subagent/)
  })
})

describe('contexto e recomendações', { timeout: 30000 }, () => {
  it('total por IA, conectores pesados fora do perfil e a medida real', async () => {
    const { casa, ctl } = novo()
    const [claude] = ctl.contexto(['claude'])
    expect(claude!.total).toBe(claude!.itens.reduce((s, i) => s + (i.ligado ? i.tokens : 0), 0))
    expect(ctl.presentes()).toEqual(['claude', 'cursor', 'codex'])
    // Sem medir, o conector do Cursor (esquemas inteiros) aparece como pesado.
    const rec = ctl.recomendacoes(ctl.contexto(['cursor']))
    expect(rec[0]!.comando).toBe('biblioteca guardar cursor:mcp:figma')
    // Mede com um conector falso: o custo vira o real.
    const servidor = join(casa.raiz, 'servidor.mjs')
    escrever(servidor, SERVIDOR_FALSO)
    escrever(join(casa.home, '.claude.json'), { mcpServers: { falso: { command: process.execPath, args: [servidor] } } })
    const medidas = await ctl.medir(['claude'])
    expect(medidas).toEqual([{ nome: 'falso', ferramentas: 2 }])
    const falso = ctl.universo('claude').find((i) => i.id === 'claude:mcp:falso')!
    expect(falso.estimado).toBe(false)
    expect(falso.ferramentas).toEqual(['um', 'dois'])
    // A medida guarda só as ferramentas, nunca a configuração.
    expect(readFileSync(join(casa.home, '.specialist-agent', 'mcp-medidas.json'), 'utf8')).not.toContain('servidor.mjs')
  })

  it('o medidor recusa conector remoto e avisa quando o servidor não responde', async () => {
    await expect(medirServidor({ url: 'https://x' })).rejects.toThrow(/remoto/)
    await expect(medirServidor({ command: process.execPath, args: ['-e', 'setTimeout(()=>{},5000)'] }, { tempo: 300 })).rejects.toThrow(/a tempo/)
  })
})

const SERVIDOR_FALSO = `
import { createInterface } from 'node:readline'
const rl = createInterface({ input: process.stdin })
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'falso', version: '1' } } })
  if (m.method === 'tools/list' && !m.params?.cursor) out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'um', description: 'Primeira', inputSchema: { type: 'object' } }], nextCursor: 'p2' } })
  if (m.method === 'tools/list' && m.params?.cursor === 'p2') out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'dois', description: 'Segunda', inputSchema: { type: 'object' } }] } })
})
`

describe('configuração: nunca perder e sempre ter volta (R1, R2)', { timeout: 30000 }, () => {
  const ler = (p: string) => readFileSync(p, 'utf8')
  const achar = (ctl: ReturnType<typeof novo>['ctl'], id: string) => ctl.universo('claude').find((i) => i.id === id)!

  it('guardar (flag) para com o caminho no erro e deixa o settings.json igual byte a byte', () => {
    const { casa, ctl } = novo()
    const item = achar(ctl, 'claude:plugin:vid@mkt')
    const alvo = join(casa.home, '.claude', 'settings.json')
    for (const ruim of ['{\n  // comentário\n  "theme": "dark"\n}', '{"theme":"dark",}', '[1, 2]', '"texto"', '']) {
      writeFileSync(alvo, ruim)
      expect(() => ctl.biblioteca.guardar(item), ruim).toThrow(alvo)
      expect(ler(alvo)).toBe(ruim)
      expect(ctl.biblioteca.ler().guardados).toEqual([])
    }
  })

  it('guardar (json) com o ~/.claude.json ilegível não mexe em nada e o item não vai para a biblioteca', () => {
    const { casa, ctl } = novo()
    const item = achar(ctl, 'claude:mcp:playwright')
    const alvo = join(casa.home, '.claude.json')
    const ruim = '{ "mcpServers": { "playwright": {}, },\n}'
    writeFileSync(alvo, ruim)
    expect(() => ctl.biblioteca.guardar(item)).toThrow(alvo)
    expect(ler(alvo)).toBe(ruim)
    expect(existsSync(join(casa.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json'))).toBe(false)
    expect(ctl.biblioteca.ler().guardados).toEqual([])
  })

  it('erro de leitura que não é arquivo ausente também para (pasta no lugar do arquivo)', () => {
    const { casa, ctl } = novo()
    const item = achar(ctl, 'claude:plugin:vid@mkt')
    const alvo = join(casa.home, '.claude', 'settings.json')
    rmSync(alvo)
    mkdirSync(alvo)
    expect(() => ctl.biblioteca.guardar(item)).toThrow(alvo)
    expect(existsSync(alvo)).toBe(true)
  })

  it('devolver (json e flag) com o arquivo ilegível para e o item continua guardado', () => {
    const { casa, ctl } = novo()
    ctl.guardar(['playwright', 'vid@mkt'], { ia: 'claude' })
    const json = join(casa.home, '.claude.json')
    const settings = join(casa.home, '.claude', 'settings.json')
    const lista = ctl.biblioteca.ler().guardados
    for (const [arq, id] of [[json, 'claude:mcp:playwright'], [settings, 'claude:plugin:vid@mkt']] as const) {
      const ruim = '{ // x\n}'
      writeFileSync(arq, ruim)
      expect(() => ctl.biblioteca.devolver(lista.find((g) => g.id === id)!), id).toThrow(arq)
      expect(ler(arq)).toBe(ruim)
    }
    expect(ctl.biblioteca.ler().guardados).toHaveLength(2)
    expect(existsSync(join(casa.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json'))).toBe(true)
  })

  it('criar (json e toml) com o arquivo ilegível não grava o roteador e não anota nada', () => {
    const { casa, ctl } = novo()
    const mcp = join(casa.home, '.cursor', 'mcp.json')
    writeFileSync(mcp, '{ "mcpServers": // x\n }')
    expect(() => ctl.biblioteca.criar({ ia: 'cursor', alavanca: { modo: 'json', arquivo: mcp, chave: ['mcpServers', 'specialist-agent'] }, valor: { command: 'npx' } })).toThrow(mcp)
    expect(ler(mcp)).toBe('{ "mcpServers": // x\n }')
    const toml = join(casa.home, '.codex', 'config.toml')
    rmSync(toml)
    mkdirSync(toml)
    expect(() => ctl.biblioteca.criar({ ia: 'codex', alavanca: { modo: 'toml', arquivo: toml, tabela: ['mcp_servers', 'specialist-agent'] }, valor: { command: 'npx' } })).toThrow(toml)
    expect(ctl.biblioteca.ler().criados).toEqual([])
  })

  it('manifesto ilegível ou de outra versão: nada muda, nem o item que ia para a biblioteca', () => {
    const { casa, ctl } = novo()
    const manifesto = ctl.biblioteca.arquivo
    for (const ruim of ['{"versao":2,"guardados":[]}', '{"versao":1,}', '[]']) {
      mkdirSync(join(manifesto, '..'), { recursive: true })
      writeFileSync(manifesto, ruim)
      expect(() => ctl.guardar(['frontend-ui'], { ia: 'claude' }), ruim).toThrow(manifesto)
      expect(ler(manifesto)).toBe(ruim)
      expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
      expect(() => ctl.aplicarPerfil('video', 'claude')).toThrow(manifesto)
      expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    }
  })

  it('JSON com BOM é lido e regravado', () => {
    const { casa, ctl } = novo()
    const alvo = join(casa.home, '.claude', 'settings.json')
    writeFileSync(alvo, '﻿' + ler(alvo))
    ctl.guardar(['vid@mkt'], { ia: 'claude' })
    expect(json(alvo).enabledPlugins['vid@mkt']).toBe(false)
    expect(json(alvo).theme).toBe('dark')
  })

  it('.sa-bak guarda o conteúdo de antes, uma só por operação, e a operação seguinte troca a cópia', () => {
    const { casa, ctl } = novo()
    const alvo = join(casa.home, '.claude.json')
    const bak = alvo + '.sa-bak'
    const original = ler(alvo)
    // Um perfil grava o ~/.claude.json várias vezes (vários conectores e o conector do roteador): a cópia é a de antes de tudo.
    ctl.aplicarPerfil('video', 'claude')
    expect(ler(bak)).toBe(original)
    const meio = ler(alvo)
    expect(meio).not.toBe(original)
    ctl.restaurar('claude')
    expect(ler(bak)).toBe(meio)
  })

  it('arquivo que não existia não tem cópia; o toml do Codex tem', () => {
    const { casa, ctl } = novo()
    rmSync(join(casa.home, '.cursor', 'mcp.json'))
    ctl.garantirRoteador('cursor')
    expect(existsSync(join(casa.home, '.cursor', 'mcp.json'))).toBe(true)
    expect(existsSync(join(casa.home, '.cursor', 'mcp.json.sa-bak'))).toBe(false)
    const toml = join(casa.home, '.codex', 'config.toml')
    const antes = ler(toml)
    const settings = join(casa.home, '.claude', 'settings.json')
    const settingsAntes = ler(settings)
    ctl.guardar(['codex:mcp:blender', 'vid@mkt'])
    expect(ler(toml + '.sa-bak')).toBe(antes)
    expect(ler(settings + '.sa-bak')).toBe(settingsAntes)
  })

  it.skipIf(process.platform === 'win32')('o arquivo regravado e a cópia mantêm o modo de antes; o conector guardado nasce 600', () => {
    const { casa, ctl } = novo()
    const alvo = join(casa.home, '.claude.json')
    chmodSync(alvo, 0o640)
    ctl.guardar(['playwright'], { ia: 'claude' })
    expect(statSync(alvo).mode & 0o777).toBe(0o640)
    expect(statSync(alvo + '.sa-bak').mode & 0o777).toBe(0o640)
    expect(statSync(join(casa.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'playwright.json')).mode & 0o777).toBe(0o600)
  })
})

describe('guardar e devolver sem --ia conferem os alvos como com uma IA só (R13)', { timeout: 30000 }, () => {
  it('alvo que não existe em nenhuma IA presente: erro, e nem os outros alvos mudam', () => {
    const { casa, ctl, foto } = novo()
    const antes = foto()
    for (const pedida of [undefined, 'todas' as const]) {
      expect(() => ctl.guardar(['frontend-ui', 'nao-existe'], { ia: pedida }), String(pedida)).toThrow('Não achei "nao-existe"')
      expect(() => ctl.guardar(['nao-existe'], { ia: pedida })).toThrow(/Não achei/)
      expect(foto()).toEqual(antes)
    }
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(ctl.biblioteca.ler().guardados).toEqual([])
    // Com id de uma IA que não está presente também não acha.
    expect(() => ctl.guardar(['windsurf:skill:x'])).toThrow(/Não achei/)
  })

  it('alvo ambíguo dentro de uma IA dá a lista dos ids, e nada muda', () => {
    const { casa, ctl, foto } = novo()
    escrever(join(casa.home, '.claude', 'commands', 'frontend-ui.md'), '---\ndescription: Abre a UI\n---\n\nAbra.\n')
    const antes = foto()
    expect(() => ctl.guardar(['remotion-video', 'frontend-ui'])).toThrow(/ambíguo: claude:comando:frontend-ui, claude:skill:frontend-ui/)
    expect(foto()).toEqual(antes)
    expect(ctl.biblioteca.ler().guardados).toEqual([])
    // O id inteiro resolve.
    const [r] = ctl.guardar(['claude:skill:frontend-ui'])
    expect(ids(r!.guardar)).toEqual(['claude:skill:frontend-ui'])
  })

  it('alvo que existe numa IA e não na outra vale só onde existe', () => {
    const { ctl } = novo()
    const r = ctl.guardar(['cursor-web', 'blender', 'remotion-video'])
    expect(r.map((x) => [x.ia, ids(x.guardar)])).toEqual([
      ['claude', ['claude:skill:remotion-video']],
      ['cursor', ['cursor:skill:cursor-web']],
      ['codex', ['codex:mcp:blender']],
    ])
  })

  it('devolver confere do mesmo jeito', () => {
    const { ctl, foto } = novo()
    ctl.guardar(['remotion-video', 'cursor-web', 'blender'])
    const antes = foto()
    expect(() => ctl.devolver(['remotion-video', 'nao-existe'])).toThrow('Não achei "nao-existe"')
    expect(() => ctl.devolver(['frontend-ui'])).toThrow(/Não achei/)
    expect(foto()).toEqual(antes)
    expect(ctl.biblioteca.ler().guardados).toHaveLength(3)
    const r = ctl.devolver(['remotion-video', 'cursor-web', 'blender'])
    expect(r.flatMap((x) => ids(x.ligar))).toEqual(['claude:skill:remotion-video', 'cursor:skill:cursor-web', 'codex:mcp:blender'])
  })
})

describe('o registro npx do conector no Windows (R14) e o segredo fora da descrição (R16)', { timeout: 30000 }, () => {
  const ler = (p: string) => readFileSync(p, 'utf8')
  const comOs = (casa: ReturnType<typeof novo>['casa'], os: 'win' | 'linux') => criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os, catalog, agora: AGORA })

  it('o registro npx que o Specialist criou vira cmd /c npx; o manifesto acompanha e a remoção continua achando', () => {
    const { casa } = novo()
    const linux = comOs(casa, 'linux')
    linux.garantirRoteador('cursor')
    linux.garantirRoteador('codex')
    const mcpCursor = join(casa.home, '.cursor', 'mcp.json')
    const toml = join(casa.home, '.codex', 'config.toml')
    expect(json(mcpCursor).mcpServers['specialist-agent'].command).toBe('npx')
    const win = comOs(casa, 'win')
    win.garantirRoteador('cursor')
    win.garantirRoteador('codex')
    expect(json(mcpCursor).mcpServers['specialist-agent']).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-agent', 'mcp', '--compacto'] })
    const t = tabelaPorCaminho(lerToml(ler(toml)), ['mcp_servers', 'specialist-agent'])!
    expect(t.valores.command).toBe('cmd')
    expect(t.valores.args).toEqual(['/c', 'npx', '-y', 'specialist-agent', 'mcp', '--compacto'])
    expect(ler(toml)).toContain('# conectores')
    expect(win.biblioteca.ler().criados.find((c) => c.ia === 'cursor' && c.alavanca.modo === 'json')!.valor).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-agent', 'mcp', '--compacto'] })
    // Uma segunda vez não muda nada.
    const antes = ler(mcpCursor)
    win.garantirRoteador('cursor')
    expect(ler(mcpCursor)).toBe(antes)
    // Sai tudo o que o Specialist criou, no formato novo, e os arquivos voltam a ser o que eram.
    const r = win.biblioteca.removerCriados('cursor')
    expect(r.removidos.length).toBeGreaterThan(0)
    expect(json(mcpCursor).mcpServers['specialist-agent']).toBeUndefined()
  })

  it('registro npx que a pessoa criou ou mudou fica como está', () => {
    const { casa } = novo()
    const mcpCursor = join(casa.home, '.cursor', 'mcp.json')
    const toml = join(casa.home, '.codex', 'config.toml')
    // Nada no manifesto: o registro é da pessoa.
    writeFileSync(mcpCursor, JSON.stringify({ mcpServers: { 'specialist-agent': { command: 'npx', args: ['-y', 'specialist-agent', 'mcp'] } } }))
    comOs(casa, 'win').garantirRoteador('cursor')
    expect(json(mcpCursor).mcpServers['specialist-agent']).toEqual({ command: 'npx', args: ['-y', 'specialist-agent', 'mcp'] })
    // O Specialist criou, a pessoa mexeu depois: fica.
    rmSync(mcpCursor)
    comOs(casa, 'linux').garantirRoteador('cursor')
    const editado = { command: 'npx', args: ['-y', 'specialist-agent', 'mcp', '--compacto', '--extra'] }
    writeFileSync(mcpCursor, JSON.stringify({ mcpServers: { 'specialist-agent': editado } }))
    comOs(casa, 'win').garantirRoteador('cursor')
    expect(json(mcpCursor).mcpServers['specialist-agent']).toEqual(editado)
    comOs(casa, 'linux').garantirRoteador('codex')
    writeFileSync(toml, ler(toml).replace('"--compacto"', '"--compacto", "--extra"'))
    const antes = ler(toml)
    comOs(casa, 'win').garantirRoteador('codex')
    expect(ler(toml)).toBe(antes)
  })

  const SEGREDO = 'sk-SEGREDO-123'
  const comSegredo = () => {
    const c = novo()
    const arq = join(c.casa.home, '.claude.json')
    const cfg = json(arq)
    cfg.mcpServers = {
      ...cfg.mcpServers,
      remoto: { type: 'http', url: `https://user:${SEGREDO}@mcp.exemplo.com:8443/mcp?api_key=${SEGREDO}` },
      comando: { type: 'stdio', command: 'npx', args: ['-y', '@org/servidor-mcp@1.2.3', `--token=${SEGREDO}`], env: { CHAVE: SEGREDO } },
      docker: { type: 'stdio', command: 'docker', args: ['run', '-i', '-e', `KEY=${SEGREDO}`, 'imagem'] },
      script: { type: 'stdio', command: 'node', args: ['/home/ana/servidor.js', `--senha=${SEGREDO}`] },
    }
    writeFileSync(arq, JSON.stringify(cfg, null, 2))
    return c
  }

  it('a descrição do conector não leva segredo: só a origem, ou o executável e o pacote', () => {
    const { ctl } = comSegredo()
    const d = (nome: string) => ctl.universo('claude').find((i) => i.id === `claude:mcp:${nome}`)!.descricao
    expect(d('remoto')).toBe('https://mcp.exemplo.com:8443')
    expect(d('comando')).toBe('npx @org/servidor-mcp@1.2.3')
    expect(d('docker')).toBe('docker')
    expect(d('script')).toBe('node')
    expect(d('playwright')).toBe('npx @playwright/mcp@latest')
    for (const i of ctl.universo('claude')) expect(JSON.stringify(i.descricao), i.id).not.toContain(SEGREDO)
  })

  it('guardar não põe segredo no manifesto nem no resumo de achar; a configuração inteira vai para a biblioteca com modo 600', () => {
    const { casa, ctl } = comSegredo()
    ctl.guardar(['remoto', 'comando', 'docker', 'script'], { ia: 'claude' })
    expect(ler(ctl.biblioteca.arquivo)).not.toContain(SEGREDO)
    const achados = ctl.achar('servidor remoto docker node npx', { ia: 'claude', todos: true })
    expect(achados.itens.length).toBeGreaterThan(0)
    expect(JSON.stringify(achados)).not.toContain(SEGREDO)
    const guardada = json(join(casa.home, '.specialist-agent', 'biblioteca', 'claude', 'mcp', 'comando.json'))
    expect(guardada.args).toContain(`--token=${SEGREDO}`)
    ctl.devolver(['comando'], { ia: 'claude' })
    expect(json(join(casa.home, '.claude.json')).mcpServers.comando.env.CHAVE).toBe(SEGREDO)
  })

  it('descrição já gravada com a linha inteira é trocada na próxima leitura do manifesto', () => {
    const { ctl } = comSegredo()
    ctl.guardar(['comando', 'remoto'], { ia: 'claude' })
    const m = json(ctl.biblioteca.arquivo)
    m.guardados.find((g: { nome: string }) => g.nome === 'comando').descricao = `npx -y @org/servidor-mcp@1.2.3 --token=${SEGREDO}`
    m.guardados.find((g: { nome: string }) => g.nome === 'remoto').descricao = `https://mcp.exemplo.com/mcp?api_key=${SEGREDO}`
    writeFileSync(ctl.biblioteca.arquivo, JSON.stringify(m))
    const lidos = ctl.biblioteca.ler().guardados
    expect(lidos.find((g) => g.nome === 'comando')!.descricao).toBe('npx @org/servidor-mcp@1.2.3')
    expect(lidos.find((g) => g.nome === 'remoto')!.descricao).toBe('https://mcp.exemplo.com')
    expect(JSON.stringify(ctl.achar('servidor', { ia: 'claude' }))).not.toContain(SEGREDO)
    // A próxima mudança regrava o manifesto já limpo.
    ctl.guardar(['docker'], { ia: 'claude' })
    expect(ler(ctl.biblioteca.arquivo)).not.toContain(SEGREDO)
  })

  it('recomendações olham a configuração do conector, não a descrição', () => {
    const { casa } = novo()
    const arq = join(casa.home, '.claude.json')
    const montar = (args: string[]) => {
      const cfg = json(arq)
      cfg.mcpServers['specialist-agent'] = { type: 'stdio', command: 'npx', args }
      writeFileSync(arq, JSON.stringify(cfg))
      const ctl = comOs(casa, 'linux')
      return ctl.recomendacoes(ctl.contexto(['claude'])).filter((r) => /--compacto/.test(r.texto))
    }
    expect(montar(['-y', 'specialist-agent', 'mcp'])).toHaveLength(1)
    expect(montar(['-y', 'specialist-agent', 'mcp', '--compacto'])).toHaveLength(0)
    // No Windows o comando é cmd /c npx: a configuração é que diz.
    const cfg = json(arq)
    cfg.mcpServers['specialist-agent'] = { type: 'stdio', command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-agent', 'mcp'] }
    writeFileSync(arq, JSON.stringify(cfg))
    const ctl = comOs(casa, 'win')
    expect(ctl.recomendacoes(ctl.contexto(['claude'])).filter((r) => /--compacto/.test(r.texto))).toHaveLength(1)
  })
})
