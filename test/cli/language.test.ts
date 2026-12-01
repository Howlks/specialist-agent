// Terminal and connector in English and Portuguese. Everything in a fake user home.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createController } from '../../src/core/node/controller/controller.ts'
import { language } from '../../src/core/language.ts'
import { ROUTER_DESCRIPTION } from '../../src/core/controller/router.ts'
import { handleMessage } from '../../src/cli/mcp/server.ts'
import { createTools, toolList } from '../../src/cli/mcp/tools.ts'
import { makeHome } from '../core/fake-home.ts'
import { catalog } from '../core/fake-catalog.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli', 'main.ts')

/** Runs the real terminal, with the fake home and the asked language. */
function run(lang: 'pt' | 'en', home: ReturnType<typeof makeHome>, ...args: string[]) {
  const env = { ...process.env, NO_COLOR: '1', SPECIALIST_LANG: lang, LC_ALL: '', LC_MESSAGES: '', LANG: '', HOME: home.home, USERPROFILE: home.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', ENABLE_TOOL_SEARCH: '', SPECIALIST_CATALOG_URL: '' }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: home.project, timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

/** Runs the block with SPECIALIST_LANG changed and puts the environment back as it was. */
async function inLanguage<T>(lang: 'pt' | 'en', fn: () => Promise<T> | T): Promise<T> {
  const keys = ['SPECIALIST_LANG', 'LC_ALL', 'LC_MESSAGES', 'LANG'] as const
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  for (const k of keys) delete process.env[k]
  process.env.SPECIALIST_LANG = lang
  try {
    return await fn()
  } finally {
    for (const k of keys) {
      if (before[k] === undefined) delete process.env[k]
      else process.env[k] = before[k]
    }
  }
}

describe('the process language', () => {
  it('SPECIALIST_LANG wins; then LC_ALL, LC_MESSAGES and LANG; without them, the Intl locale', () => {
    expect(language({ SPECIALIST_LANG: 'en', LANG: 'pt_BR.UTF-8' })).toBe('en')
    expect(language({ SPECIALIST_LANG: 'PT', LANG: 'en_US.UTF-8' })).toBe('pt')
    expect(language({ LANG: 'pt_BR.UTF-8' })).toBe('pt')
    expect(language({ LC_MESSAGES: 'pt_PT' })).toBe('pt')
    expect(language({ LC_ALL: 'en_US.UTF-8', LANG: 'pt_BR.UTF-8' })).toBe('en')
    expect(language({ LANG: 'C' })).toBe('en')
    // An invalid SPECIALIST_LANG value is ignored.
    expect(language({ SPECIALIST_LANG: 'fr', LANG: 'pt_BR' })).toBe('pt')
    expect(language({})).toBe(/^pt/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'pt' : 'en')
  })
})

describe('Portuguese in the terminal', { timeout: 120000 }, () => {
  it('the help comes in Portuguese with SPECIALIST_LANG=pt, and in English otherwise', () => {
    const home = makeHome()
    const general = run('pt', home, 'help')
    expect(general.code).toBe(0)
    expect(general.out).toContain('Controlador de contexto para IA')
    expect(general.out).toContain('Uso')
    expect(general.out).not.toContain('Context controller for AI')
    expect(run('pt', home, 'ajuda', 'perfil').out).toContain('Um perfil liga só o que uma tarefa usa')
    expect(run('en', home, 'help').out).toContain('Context controller for AI')
  })

  it('a usage error comes in Portuguese, with exit code 1', () => {
    const home = makeHome()
    const r = run('pt', home, 'context', 'x')
    expect(r.code).toBe(1)
    expect(r.out + r.err).toContain('O comando context não recebe "x"')
    expect(r.out + r.err).toContain('Veja a ajuda')
    expect(run('en', home, 'context', 'x').err).toContain('does not take "x"')
    const op = run('pt', home, 'context', '--ai')
    expect(op.out + op.err).toContain('Falta o valor de --ai')
    expect(run('pt', home, 'profile', 'xyz').err).toContain('Perfil desconhecido: xyz')
  })

  it('the context table comes in Portuguese', () => {
    const r = run('pt', makeHome(), 'context', '--ai', 'claude')
    expect(r.code).toBe(0)
    expect(r.out).toContain('Sempre carregado')
    expect(r.out).toContain('Contexto que carrega em toda conversa')
    expect(r.out).not.toContain('Always loaded')
  })

  it('in Cursor, an item of another AI folder shows as "outra IA" (not "fixo") and the tokens come in Portuguese', () => {
    const home = makeHome()
    const en = run('en', home, 'context', '--ai', 'cursor', '--all')
    const pt = run('pt', home, 'contexto', '--ia', 'cursor', '--todos')
    expect(en.code).toBe(0)
    expect(en.out).toContain('other AI')
    expect(pt.out).toContain('outra IA')
    // The same "other AI" items in both languages.
    const count = (s: string, x: string) => s.split('\n').filter((l) => l.trimEnd().endsWith(x)).length
    expect(count(en.out, 'other AI')).toBe(count(pt.out, 'outra IA'))
    expect(count(en.out, 'pinned')).toBe(count(pt.out, 'fixo'))
    // No decimal comma nor "mil" in English.
    expect(en.out).not.toMatch(/\d,\d mil|\bmil\b/)
    expect(en.out).toMatch(/Always loaded: ~[\d.]+k? tokens/)
    expect(pt.out).not.toMatch(/\d\.\dk/)
  })

  it('the Portuguese help translates the argument placeholders, not the command names', () => {
    const home = makeHome()
    const general = run('pt', home, 'help').out
    for (const x of ['library <ação>', 'profile [nome]', 'help [comando]']) expect(general).toContain(x)
    for (const x of ['<action>', '[name]', '[command]']) expect(general).not.toContain(x)
    const lib = run('pt', home, 'help', 'library').out
    for (const x of ['[itens...] [opções]', 'store <itens>', 'return <itens>']) expect(lib).toContain(x)
    for (const x of ['[items...]', '[options]', '<items>']) expect(lib).not.toContain(x)
    expect(run('pt', home, 'help', 'profile').out).toContain('profile [nome]')
  })
})

describe('Portuguese in the MCP connector', { timeout: 30000 }, () => {
  it('the descriptions come in the process language; the router one stays in English', async () => {
    const list = (lang: 'pt' | 'en') => inLanguage(lang, () => toolList(false).map((x) => ({ name: x.name, description: x.description, schema: JSON.stringify(x.inputSchema) })))
    const pt = await list('pt')
    const en = await list('en')
    expect(pt.map((x) => x.name)).toEqual(en.map((x) => x.name))
    expect(en.find((x) => x.name === 'find_skills')!.description).toMatch(/^Find the user/)
    expect(pt.find((x) => x.name === 'find_skills')!.description).toMatch(/^Acha as skills/)
    expect(en.find((x) => x.name === 'find_skills')!.schema).toContain('The task in a few words')
    expect(pt.find((x) => x.name === 'find_skills')!.schema).toContain('A tarefa em poucas palavras')
    expect(await inLanguage('en', () => toolList(true).find((x) => x.name === 'activate_profile')!.description)).toMatch(/Never changes anything/)
    expect(ROUTER_DESCRIPTION).toMatch(/^Task needs a skill/)
  })

  it('the answers and the errors come in the process language', async () => {
    const home = makeHome()
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog })
    const noClient = createTools({ controller: () => ctl })
    const call = (lang: 'pt' | 'en', name: string, args: Record<string, unknown>) =>
      inLanguage(lang, async () => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, noClient, 'v1')) as any).result.content[0].text))
    expect((await call('en', 'activate_profile', { name: 'video' })).error).toMatch(/^Unknown MCP client/)
    expect((await call('pt', 'activate_profile', { name: 'video' })).error).toMatch(/^Cliente MCP desconhecido/)
    expect((await call('en', 'find_skills', {})).error).toBe('Missing "task".')
    expect((await call('pt', 'find_skills', {})).error).toBe('Falta "task".')

    const tools = createTools({ controller: () => ctl, ai: () => 'claude' })
    expect((await inLanguage('en', () => tools.activate_profile!({ name: 'missing' }))).error).toMatch(/^Unknown profile: missing/)
    expect((await inLanguage('pt', () => tools.activate_profile!({ name: 'missing' }))).error).toMatch(/^Perfil desconhecido: missing/)
    expect((await inLanguage('pt', () => tools.load_skill!({ id: 'missing' }))).error).toMatch(/^Não achei "missing"/)
  })
})
