// Terminal e conector em português e inglês. Tudo numa pasta de usuário falsa.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { criarControlador } from '../../src/core/node/controlador/controlador.ts'
import { idioma } from '../../src/core/idioma.ts'
import { DESCRICAO_ROTEADOR } from '../../src/core/controlador/roteador.ts'
import { handleMessage } from '../../src/cli/mcp/server.ts'
import { createTools, listaDeFerramentas } from '../../src/cli/mcp/tools.ts'
import { montarCasa } from '../core/casa-falsa.ts'
import { catalog } from '../core/catalogo-falso.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli', 'main.ts')

/** Roda o terminal de verdade, com a pasta falsa e o idioma pedido. */
function rodar(lang: 'pt' | 'en', casa: ReturnType<typeof montarCasa>, ...args: string[]) {
  const env = { ...process.env, NO_COLOR: '1', SPECIALIST_LANG: lang, LC_ALL: '', LC_MESSAGES: '', LANG: '', HOME: casa.home, USERPROFILE: casa.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', ENABLE_TOOL_SEARCH: '', SPECIALIST_CATALOG_URL: '' }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: casa.projeto, timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

/** Roda o bloco com SPECIALIST_LANG trocada e devolve o ambiente como estava. */
async function noIdioma<T>(lang: 'pt' | 'en', fn: () => Promise<T> | T): Promise<T> {
  const chaves = ['SPECIALIST_LANG', 'LC_ALL', 'LC_MESSAGES', 'LANG'] as const
  const antes = Object.fromEntries(chaves.map((k) => [k, process.env[k]]))
  for (const k of chaves) delete process.env[k]
  process.env.SPECIALIST_LANG = lang
  try {
    return await fn()
  } finally {
    for (const k of chaves) {
      if (antes[k] === undefined) delete process.env[k]
      else process.env[k] = antes[k]
    }
  }
}

describe('idioma do processo', () => {
  it('SPECIALIST_LANG vence; depois LC_ALL, LC_MESSAGES e LANG; sem elas, o local do Intl', () => {
    expect(idioma({ SPECIALIST_LANG: 'en', LANG: 'pt_BR.UTF-8' })).toBe('en')
    expect(idioma({ SPECIALIST_LANG: 'PT', LANG: 'en_US.UTF-8' })).toBe('pt')
    expect(idioma({ LANG: 'pt_BR.UTF-8' })).toBe('pt')
    expect(idioma({ LC_MESSAGES: 'pt_PT' })).toBe('pt')
    expect(idioma({ LC_ALL: 'en_US.UTF-8', LANG: 'pt_BR.UTF-8' })).toBe('en')
    expect(idioma({ LANG: 'C' })).toBe('en')
    // Valor inválido em SPECIALIST_LANG é ignorado.
    expect(idioma({ SPECIALIST_LANG: 'fr', LANG: 'pt_BR' })).toBe('pt')
    expect(idioma({})).toBe(/^pt/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'pt' : 'en')
  })
})

describe('inglês no terminal', { timeout: 120000 }, () => {
  it('a ajuda sai em inglês, e em português com SPECIALIST_LANG=pt', () => {
    const casa = montarCasa()
    const geral = rodar('en', casa, 'ajuda')
    expect(geral.code).toBe(0)
    expect(geral.out).toContain('Context controller for AI')
    expect(geral.out).toContain('Usage')
    expect(geral.out).not.toContain('Controlador de contexto')
    expect(rodar('en', casa, 'ajuda', 'perfil').out).toContain('A profile turns on only what a task uses')
    expect(rodar('pt', casa, 'ajuda').out).toContain('Controlador de contexto para IA')
  })

  it('um erro de uso sai em inglês, com o código 1', () => {
    const casa = montarCasa()
    const r = rodar('en', casa, 'contexto', 'x')
    expect(r.code).toBe(1)
    expect(r.out + r.err).toContain('The contexto command does not take "x"')
    expect(r.out + r.err).toContain('See the help')
    expect(rodar('pt', casa, 'contexto', 'x').err).toContain('não recebe "x"')
    const op = rodar('en', casa, 'contexto', '--ia')
    expect(op.out + op.err).toContain('Missing the value of --ia')
    expect(rodar('en', casa, 'perfil', 'xyz').err).toContain('Unknown profile: xyz')
  })

  it('a tabela do contexto sai em inglês', () => {
    const r = rodar('en', montarCasa(), 'contexto', '--ia', 'claude')
    expect(r.code).toBe(0)
    expect(r.out).toContain('Always loaded')
    expect(r.out).toContain('Context that loads in every conversation')
    expect(r.out).not.toContain('Sempre carregado')
  })

  it('no Cursor, item de pasta de outra IA sai como "other AI" (não "pinned") e os tokens saem em inglês', () => {
    const casa = montarCasa()
    const en = rodar('en', casa, 'contexto', '--ia', 'cursor', '--todos')
    const pt = rodar('pt', casa, 'contexto', '--ia', 'cursor', '--todos')
    expect(en.code).toBe(0)
    expect(en.out).toContain('other AI')
    expect(pt.out).toContain('outra IA')
    // Mesmos itens "de outra IA" nos dois idiomas.
    const conta = (s: string, x: string) => s.split('\n').filter((l) => l.trimEnd().endsWith(x)).length
    expect(conta(en.out, 'other AI')).toBe(conta(pt.out, 'outra IA'))
    expect(conta(en.out, 'pinned')).toBe(conta(pt.out, 'fixo'))
    // Sem vírgula decimal nem "mil" no inglês.
    expect(en.out).not.toMatch(/\d,\d mil|\bmil\b/)
    expect(en.out).toMatch(/Always loaded: ~[\d.]+k? tokens/)
    expect(pt.out).not.toMatch(/\d\.\dk/)
  })

  it('a ajuda em inglês traduz os marcadores de argumento, não os nomes dos comandos', () => {
    const casa = montarCasa()
    const geral = rodar('en', casa, 'ajuda').out
    for (const x of ['biblioteca <action>', 'perfil [name]', 'ajuda [command]']) expect(geral).toContain(x)
    for (const x of ['<ação>', '[nome]', '[comando]']) expect(geral).not.toContain(x)
    const bib = rodar('en', casa, 'ajuda', 'biblioteca').out
    for (const x of ['[items...] [options]', 'guardar <items>', 'devolver <items>']) expect(bib).toContain(x)
    for (const x of ['[itens...]', '[opções]', '<itens>']) expect(bib).not.toContain(x)
    expect(rodar('en', casa, 'ajuda', 'perfil').out).toContain('perfil [name]')
  })
})

describe('inglês no conector MCP', { timeout: 30000 }, () => {
  it('as descrições saem no idioma do processo; a do roteador continua em inglês', async () => {
    const lista = (lang: 'pt' | 'en') => noIdioma(lang, () => listaDeFerramentas(false).map((x) => ({ nome: x.name, descricao: x.description, esquema: JSON.stringify(x.inputSchema) })))
    const pt = await lista('pt')
    const en = await lista('en')
    expect(pt.map((x) => x.nome)).toEqual(en.map((x) => x.nome))
    expect(en.find((x) => x.nome === 'achar_skills')!.descricao).toMatch(/^Find the user/)
    expect(pt.find((x) => x.nome === 'achar_skills')!.descricao).toMatch(/^Acha as skills/)
    expect(en.find((x) => x.nome === 'achar_skills')!.esquema).toContain('The task in a few words')
    expect(pt.find((x) => x.nome === 'achar_skills')!.esquema).toContain('A tarefa em poucas palavras')
    expect(await noIdioma('en', () => listaDeFerramentas(true).find((x) => x.name === 'ativar_perfil')!.description)).toMatch(/Never changes anything/)
    expect(DESCRICAO_ROTEADOR).toMatch(/^Task needs a skill/)
  })

  it('as respostas e os erros saem no idioma do processo', async () => {
    const casa = montarCasa()
    const ctl = criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux', catalog })
    const semCliente = createTools({ controlador: () => ctl })
    const chamar = (lang: 'pt' | 'en', nome: string, args: Record<string, unknown>) =>
      noIdioma(lang, async () => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: nome, arguments: args } }, semCliente, 'v1')) as any).result.content[0].text))
    expect((await chamar('en', 'ativar_perfil', { nome: 'video' })).error).toMatch(/^Unknown MCP client/)
    expect((await chamar('pt', 'ativar_perfil', { nome: 'video' })).error).toMatch(/^Cliente MCP desconhecido/)
    expect((await chamar('en', 'achar_skills', {})).error).toBe('Missing "tarefa".')
    expect((await chamar('pt', 'achar_skills', {})).error).toBe('Falta "tarefa".')

    const tools = createTools({ controlador: () => ctl, ia: () => 'claude' })
    expect((await noIdioma('en', () => tools.ativar_perfil!({ nome: 'nao-existe' }))).error).toMatch(/^Unknown profile: nao-existe/)
    expect((await noIdioma('pt', () => tools.ativar_perfil!({ nome: 'nao-existe' }))).error).toMatch(/^Perfil desconhecido: nao-existe/)
    expect((await noIdioma('en', () => tools.carregar_skill!({ id: 'nao-existe' }))).error).toMatch(/^Could not find "nao-existe"/)
  })
})
