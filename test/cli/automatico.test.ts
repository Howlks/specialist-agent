// O modo automático: ligar pede confirmação, desligado só sugere, ligado aplica o perfil de confiança alta (no
// máximo uma troca a cada 10 minutos), falha no meio desfaz, arquivo ilegível vale desligado.
// Tudo numa pasta de usuário falsa: o ~/.claude e o ~/.specialist-agent de verdade não são tocados.
import { describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, utimesSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COMANDO_DESFAZER, MAX_CONTEXTO, comandoDesfazer, contextoAutomatico, contextoDoGancho } from '../../src/core/controlador/gancho.ts'
import { skillRoteador } from '../../src/core/controlador/roteador.ts'
import { perfilConfiante, perfisPadrao, pontosDoPerfil } from '../../src/core/controlador/perfis.ts'
import { criarControlador } from '../../src/core/node/controlador/controlador.ts'
import { COMMANDS, checkFlags } from '../../src/cli/args.ts'
import { respostaDoGancho } from '../../src/cli/commands/sugerir.ts'
import { handleMessage } from '../../src/cli/mcp/server.ts'
import { createTools } from '../../src/cli/mcp/tools.ts'
import { escrever, fotografar, montarCasa } from '../core/casa-falsa.ts'
import { t } from '../../src/core/textos.ts'
import { catalog } from '../core/catalogo-falso.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli', 'main.ts')
type Casa = ReturnType<typeof montarCasa>

function rodar(casa: Casa, args: string[], { lang = 'pt' }: { lang?: string } = {}) {
  const env = { ...process.env, NO_COLOR: '1', HOME: casa.home, USERPROFILE: casa.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SPECIALIST_LANG: lang }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: casa.projeto, input: '', timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

const estadoDe = (casa: Casa) => join(casa.home, '.specialist-agent', 'controlador.json')
const lerEstado = (casa: Casa) => JSON.parse(readFileSync(estadoDe(casa), 'utf8'))
const ligar = (casa: Casa, estado: object = { automatico: true, desde: '2026-01-01T00:00:00.000Z' }) => escrever(estadoDe(casa), estado)
const pedido = (prompt: string) => JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt })
const VIDEO = 'edit a video with captions using remotion'
const WEB = 'build a web page with react and tailwind css'

/** Um controlador com a hora na mão: avance `relogio.agora` para passar o tempo. */
function comRelogio(casa: Casa) {
  const relogio = { agora: new Date('2026-06-01T12:00:00.000Z') }
  const ctl = criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux', catalog, agora: () => relogio.agora })
  return { relogio, ctl }
}
const minutos = (d: Date, n: number) => new Date(d.getTime() + n * 60_000)
const ativo = (casa: Casa) => criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux', catalog }).biblioteca.ler().perfis.claude?.ativo

describe('argumentos do comando automatico', () => {
  it('comando, apelidos e a opção --sim', () => {
    expect(COMMANDS.automatico).toBe('automatico')
    expect(COMMANDS.automatic).toBe('automatico')
    expect(COMMANDS['automático']).toBe('automatico')
    expect(() => checkFlags('automatico', { sim: true })).not.toThrow()
    expect(() => checkFlags('automatico', { simular: true })).toThrow()
  })
})

describe('automatico ligar, desligar e status', { timeout: 60000 }, () => {
  it('ligar pede confirmação: sem terminal e sem --sim, não grava e sai com 1', () => {
    const casa = montarCasa()
    const r = rodar(casa, ['automatico', 'ligar'])
    expect(r.code).toBe(1)
    expect(r.out).toContain('Nada mudou')
    expect(existsSync(estadoDe(casa))).toBe(false)
  })

  it('com --sim (a confirmação de antemão) grava automatico e a data; status mostra; desligar volta ao padrão', () => {
    const casa = montarCasa()
    expect(rodar(casa, ['automatico', 'status']).out).toContain('desligado')
    const liga = rodar(casa, ['automatico', 'ligar', '--sim'])
    expect(liga.code, liga.err).toBe(0)
    expect(liga.out).toContain('perfil --restaurar')
    const e = lerEstado(casa)
    expect(e.automatico).toBe(true)
    expect(new Date(e.desde).toISOString()).toBe(e.desde)
    expect(rodar(casa, ['automatico', 'status']).out).toContain('Modo automático ligado')
    expect(rodar(casa, ['automatico', 'ligar', '--sim']).out).toContain('já está ligado')
    expect(lerEstado(casa).desde).toBe(e.desde)
    const desliga = rodar(casa, ['automatico', 'desligar'])
    expect(desliga.code, desliga.err).toBe(0)
    expect(lerEstado(casa).automatico).toBe(false)
    expect(rodar(casa, ['automatico', 'desligar']).out).toContain('já está desligado')
  })

  it('ligar só mexe no controlador.json: o resto da pasta do usuário fica igual', () => {
    const casa = montarCasa()
    const antes = fotografar(casa.raiz)
    expect(rodar(casa, ['automatico', 'ligar', '--sim']).code).toBe(0)
    const depois = fotografar(casa.raiz)
    expect(Object.keys(depois).filter((f) => antes[f] !== depois[f])).toEqual(['home/.specialist-agent/controlador.json'])
  })

  it('ação ausente ou desconhecida é erro de uso; texto em inglês com SPECIALIST_LANG=en', () => {
    const casa = montarCasa()
    expect(rodar(casa, ['automatico']).code).toBe(1)
    expect(rodar(casa, ['automatico', 'talvez']).err).toContain('Ação desconhecida')
    expect(rodar(casa, ['automatico', 'status'], { lang: 'en' }).out).toContain('Automatic mode off')
    expect(rodar(casa, ['automatico', 'ligar'], { lang: 'en' }).out).toContain('Nothing changed')
    expect(rodar(casa, ['automatico', 'ligar', '--sim'], { lang: 'en' }).out).toContain('Automatic mode on')
    expect(rodar(casa, ['ajuda', 'automatico']).out).toContain('perfil --restaurar')
  })
})

describe('confiança alta no perfil', () => {
  const perfis = perfisPadrao(catalog)
  it('exige 2 pontos e uma diferença clara para o segundo colocado', () => {
    expect(perfilConfiante(perfis, VIDEO)?.id).toBe('video')
    expect(perfilConfiante(perfis, WEB)?.id).toBe('web')
    // uma palavra fraca só (1 ponto), duas áreas empatadas, ou nada que combine: sem confiança
    expect(perfilConfiante(perfis, 'remotion')).toBeNull()
    expect(perfilConfiante(perfis, 'build a web game')).toBeNull()
    expect(perfilConfiante(perfis, 'zzqx wvut qqq')).toBeNull()
    expect(perfilConfiante(perfis, '')).toBeNull()
    const video = perfis.find((p) => p.id === 'video')!
    expect(pontosDoPerfil(video, 'video')).toBe(2)
    expect(pontosDoPerfil(video, 'remotion')).toBe(1)
  })
})

describe('gancho com o modo automático', { timeout: 60000 }, () => {
  it('desligado (o padrão) só sugere: o disco não muda e não nasce controlador.json', () => {
    const casa = montarCasa()
    const { ctl } = comRelogio(casa)
    ctl.guardar(['remotion-video'], { ia: 'claude' })
    const antes = fotografar(casa.raiz)
    const saida = respostaDoGancho(pedido(VIDEO), () => comRelogio(casa).ctl)
    const texto: string = JSON.parse(saida).hookSpecificOutput.additionalContext
    expect(texto).toContain('Suggested profile: video')
    expect(texto).not.toContain('automatic mode')
    expect(fotografar(casa.raiz)).toEqual(antes)
    expect(existsSync(estadoDe(casa))).toBe(false)
  })

  it('ligado aplica o perfil como o comando perfil faz e diz à IA, em inglês, o que aconteceu e como desfazer', () => {
    const casa = montarCasa()
    const { ctl } = comRelogio(casa)
    ctl.guardar(['remotion-video'], { ia: 'claude' })
    ctl.fixar(['caveman'])
    ligar(casa)
    const projetoAntes = fotografar(casa.projeto)
    const saida = respostaDoGancho(pedido(VIDEO), () => comRelogio(casa).ctl)
    const j = JSON.parse(saida)
    expect(j.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
    const texto: string = j.hookSpecificOutput.additionalContext
    expect(texto.length).toBeLessThanOrEqual(MAX_CONTEXTO)
    expect(texto).toContain('"video"')
    expect(texto).toMatch(/next conversation/)
    expect(texto).toMatch(/MCP connectors and skills load at the start/)
    expect(texto).toContain('carregar_skill')
    expect(texto).toContain(COMANDO_DESFAZER)
    expect(COMANDO_DESFAZER).toBe('specialist-agent perfil --restaurar')
    // o disco mudou como no comando perfil: o que serve voltou, o que não serve saiu, o fixo e o projeto ficaram
    expect(ativo(casa)).toBe('video')
    expect(existsSync(join(casa.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(false)
    expect(existsSync(join(casa.home, '.claude', 'skills', 'caveman', 'SKILL.md'))).toBe(true)
    expect(fotografar(casa.projeto)).toEqual(projetoAntes)
    // anota a troca, mantendo o resto do estado
    const e = lerEstado(casa)
    expect(e.automatico).toBe(true)
    expect(e.desde).toBe('2026-01-01T00:00:00.000Z')
    expect(e.ultimaTroca).toBe('2026-06-01T12:00:00.000Z')
    // e o comando perfil --restaurar desfaz tudo
    expect(rodar(casa, ['perfil', '--restaurar']).code).toBe(0)
    expect(ativo(casa)).toBeUndefined()
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })

  it('de verdade, pelo terminal: o gancho aplica e responde no formato do Claude Code', () => {
    const casa = montarCasa()
    ligar(casa)
    const env = { ...process.env, NO_COLOR: '1', HOME: casa.home, USERPROFILE: casa.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SPECIALIST_LANG: 'pt' }
    const p = spawnSync(process.execPath, [MAIN, 'sugerir', '--gancho'], { encoding: 'utf8', env, cwd: casa.projeto, input: pedido(VIDEO), timeout: 60000 })
    expect(p.status).toBe(0)
    expect(JSON.parse(p.stdout).hookSpecificOutput.additionalContext).toContain(COMANDO_DESFAZER)
    expect(ativo(casa)).toBe('video')
  })

  it('sem confiança alta, ou com o perfil já ativo, só sugere (nada muda)', () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl } = comRelogio(casa)
    ctl.guardar(['remotion-video'], { ia: 'claude' })
    const antes = fotografar(casa.raiz)
    const texto = (p: string) => JSON.parse(respostaDoGancho(pedido(p), () => comRelogio(casa).ctl) || '{"hookSpecificOutput":{"additionalContext":""}}').hookSpecificOutput.additionalContext as string
    expect(texto('remotion')).not.toContain('automatic mode')
    expect(texto('build a web game')).not.toContain('automatic mode')
    expect(fotografar(casa.raiz)).toEqual(antes)
    // já aplicado: a segunda mensagem do mesmo assunto não troca de novo
    expect(texto(VIDEO)).toContain('automatic mode')
    const depois = fotografar(casa.raiz)
    expect(texto(VIDEO)).not.toContain('automatic mode')
    expect(fotografar(casa.raiz)).toEqual(depois)
  })

  it('respeita os 10 minutos: não troca antes, troca depois', () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl, relogio } = comRelogio(casa)
    const dizer = (p: string) => respostaDoGancho(pedido(p), () => ctl)
    expect(dizer(VIDEO)).toContain('automatic mode')
    expect(ativo(casa)).toBe('video')
    relogio.agora = minutos(relogio.agora, 9)
    const cedo = dizer(WEB)
    expect(cedo).not.toContain('automatic mode')
    expect(ativo(casa)).toBe('video')
    expect(lerEstado(casa).ultimaTroca).toBe('2026-06-01T12:00:00.000Z')
    relogio.agora = minutos(relogio.agora, 2)
    expect(JSON.parse(dizer(WEB)).hookSpecificOutput.additionalContext).toContain('"web"')
    expect(ativo(casa)).toBe('web')
    expect(lerEstado(casa).ultimaTroca).toBe(relogio.agora.toISOString())
  })

  it('falha no meio desfaz o que fez, não diz que ligou e não deixa perfil ativo', () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl, relogio } = comRelogio(casa)
    ctl.guardar(['remotion-video'], { ia: 'claude' })
    const foto = () => fotografar(casa.raiz, (rel) => rel.endsWith('.sa-bak') || rel.endsWith('controlador.json'))
    const antes = foto()
    // a primeira skill sai (feito); a segunda falha no meio
    const real = ctl.biblioteca.guardar
    let n = 0
    const espia = vi.spyOn(ctl.biblioteca, 'guardar').mockImplementation((item) => {
      if (++n === 2) throw new Error('disco cheio')
      return real(item)
    })
    const saida = respostaDoGancho(pedido(VIDEO), () => ctl)
    espia.mockRestore()
    expect(n).toBeGreaterThanOrEqual(2)
    expect(saida).not.toContain('automatic mode')
    expect(saida).not.toContain(COMANDO_DESFAZER)
    expect(ctl.biblioteca.ler().perfis.claude).toBeUndefined()
    expect(foto()).toEqual(antes)
    expect(lerEstado(casa).ultimaTroca).toBeUndefined()
    // a falha também conta para a espera: não repete a cada mensagem
    expect(lerEstado(casa).ultimaFalha).toBe(relogio.agora.toISOString())
    expect(ctl.aplicarAutomatico('video')).toEqual({ aplicado: false, motivo: 'espera' })
    // passada a espera e sem o erro, aplica
    relogio.agora = minutos(relogio.agora, 11)
    expect(respostaDoGancho(pedido(VIDEO), () => ctl)).toContain('automatic mode')
  })

  it('falha com o perfil anterior ativo: volta o estado do perfil anterior', () => {
    const casa = montarCasa()
    const { ctl, relogio } = comRelogio(casa)
    ctl.aplicarPerfil('web', 'claude')
    ligar(casa)
    const antes = ctl.biblioteca.ler()
    // O manifesto guarda a ordem e a hora das entradas: é comparado pelo conteúdo, não pelo texto.
    const foto = () => fotografar(casa.raiz, (rel) => rel.endsWith('.sa-bak') || rel.endsWith('controlador.json') || rel.endsWith('manifesto.json'))
    const guardados = () => ctl.biblioteca.ler().guardados.map((g) => g.id).sort()
    const fotoAntes = foto()
    const guardadosAntes = guardados()
    relogio.agora = minutos(relogio.agora, 30)
    const real = ctl.biblioteca.devolver
    // só a primeira devolução falha (o lugar da skill foi ocupado); a volta, depois, funciona
    let n = 0
    vi.spyOn(ctl.biblioteca, 'devolver').mockImplementation((g) => {
      if (++n === 1) throw new Error('lugar ocupado')
      return real(g)
    })
    const r = ctl.aplicarAutomatico('video')
    vi.restoreAllMocks()
    expect(n).toBeGreaterThan(1)
    expect(r).toMatchObject({ aplicado: false, motivo: 'falhou' })
    expect(ctl.biblioteca.ler().perfis).toEqual(antes.perfis)
    expect(foto()).toEqual(fotoAntes)
    expect(guardados()).toEqual(guardadosAntes)
  })

  it('nunca mexe em item fixo nem em item de projeto, e não aplica perfil desconhecido', () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl } = comRelogio(casa)
    ctl.fixar(['frontend-ui', 'sql-helper'])
    const projetoAntes = fotografar(casa.projeto)
    expect(respostaDoGancho(pedido(VIDEO), () => ctl)).toContain('automatic mode')
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(casa.home, '.claude', 'skills', 'sql-helper', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(casa.home, '.claude', 'skills', 'caveman', 'SKILL.md'))).toBe(false)
    expect(fotografar(casa.projeto)).toEqual(projetoAntes)
    expect(() => ctl.aplicarAutomatico('nao-existe')).toThrow(/Perfil desconhecido/)
  })
})

describe('arquivo de estado ilegível vale desligado', { timeout: 60000 }, () => {
  it.each([['JSON quebrado', '{ ilegível'], ['automatico como texto', '{"automatico":"true"}'], ['topo que não é objeto', '[true]'], ['automatico falso', '{"automatico":false}']])('%s: só sugere e o status diz desligado', (_n, texto) => {
    const casa = montarCasa()
    const { ctl } = comRelogio(casa)
    ctl.guardar(['remotion-video'], { ia: 'claude' })
    escrever(estadoDe(casa), texto)
    const antes = fotografar(casa.raiz)
    const saida = respostaDoGancho(pedido(VIDEO), () => comRelogio(casa).ctl)
    expect(JSON.parse(saida).hookSpecificOutput.additionalContext).toContain('Suggested profile: video')
    expect(fotografar(casa.raiz)).toEqual(antes)
    expect(rodar(casa, ['automatico', 'status']).out).toContain('desligado')
  })

  it('ligar por cima de um arquivo ilegível o regrava (é arquivo nosso) e passa a valer ligado', () => {
    const casa = montarCasa()
    escrever(estadoDe(casa), '{ ilegível')
    expect(rodar(casa, ['automatico', 'ligar', '--sim']).code).toBe(0)
    expect(lerEstado(casa).automatico).toBe(true)
  })
})

describe('ativar_perfil no conector MCP', { timeout: 60000 }, () => {
  async function conector(casa: Casa, ctl: ReturnType<typeof criarControlador>) {
    const tools = createTools({ controlador: () => ctl, ia: () => 'claude' })
    const opcoes = { compacto: false, cliente: () => 'claude' as const }
    return async (nome: string) => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'ativar_perfil', arguments: { nome } } }, tools, 'v1', opcoes)) as any).result.content[0].text)
  }

  it('desligado só simula e devolve o comando; ligado aplica de verdade e diz como desfazer', async () => {
    const casa = montarCasa()
    const { ctl, relogio } = comRelogio(casa)
    const chamar = await conector(casa, ctl)
    const antes = fotografar(casa.raiz)
    const simulado = await chamar('video')
    expect(simulado.comando).toBe('specialist-agent perfil video')
    expect(simulado.aplicado).toBeUndefined()
    expect(fotografar(casa.raiz)).toEqual(antes)

    ligar(casa)
    const real = await chamar('video')
    expect(real.aplicado).toBe(true)
    expect(real.perfil).toBe('video')
    expect(real.desfazer).toBe(COMANDO_DESFAZER)
    expect(real.aviso).toContain(COMANDO_DESFAZER)
    expect(real.aviso).toContain('carregar_skill')
    expect(real.comando).toBeUndefined()
    expect(ativo(casa)).toBe('video')
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(false)

    // outra troca dentro dos 10 minutos: só simula, com o aviso
    const cedo = await chamar('web')
    expect(cedo.aplicado).toBeUndefined()
    expect(cedo.comando).toBe('specialist-agent perfil web')
    expect(cedo.aviso).toMatch(/10 minutos/)
    expect(ativo(casa)).toBe('video')
    // o perfil que já é o ativo não é aplicado de novo
    relogio.agora = minutos(relogio.agora, 20)
    expect((await chamar('video')).aviso).toMatch(/já está ativo/)
  })

  it('falha no meio desfaz e devolve erro, sem dizer que aplicou', async () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl } = comRelogio(casa)
    const chamar = await conector(casa, ctl)
    const real = ctl.biblioteca.guardar
    let n = 0
    vi.spyOn(ctl.biblioteca, 'guardar').mockImplementation((item) => {
      if (++n === 2) throw new Error('disco cheio')
      return real(item)
    })
    const r = await chamar('video')
    vi.restoreAllMocks()
    expect(r.error).toMatch(/desfiz/)
    expect(r.aplicado).toBeUndefined()
    expect(ctl.biblioteca.ler().perfis.claude).toBeUndefined()
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })
})

describe('texto do aviso para a IA', () => {
  it('é em inglês, curto e traz o perfil e o comando de desfazer', () => {
    const t = contextoAutomatico('video')
    expect(t.length).toBeLessThanOrEqual(MAX_CONTEXTO)
    expect(t).toContain('"video"')
    expect(t.endsWith(COMANDO_DESFAZER)).toBe(true)
    expect(contextoAutomatico('x'.repeat(32)).endsWith(COMANDO_DESFAZER)).toBe(true)
  })
})

describe('correções da revisão do modo automático', { timeout: 60000 }, () => {
  const conectorDe = (ctl: ReturnType<typeof criarControlador>, ia: 'claude' | 'cursor' | 'codex') => {
    const tools = createTools({ controlador: () => ctl, ia: () => ia })
    const opcoes = { compacto: false, cliente: () => ia }
    return async (nome: string) => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'ativar_perfil', arguments: { nome } } }, tools, 'v1', opcoes)) as any).result.content[0].text)
  }

  it('fora do Claude Code, o desfazer e o aviso levam --ia, e o comando dele de fato restaura', async () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl } = comRelogio(casa)
    const r = await conectorDe(ctl, 'cursor')('video')
    expect(r.aplicado).toBe(true)
    expect(r.desfazer).toBe(`${COMANDO_DESFAZER} --ia cursor`)
    expect(r.aviso).toContain(`${COMANDO_DESFAZER} --ia cursor`)
    expect(ctl.biblioteca.ler().perfis.cursor?.ativo).toBe('video')
    expect(ctl.restaurar('claude')).toBeNull()
    expect(ctl.restaurar('cursor')).not.toBeNull()
    expect(ctl.biblioteca.ler().perfis.cursor).toBeUndefined()
    expect(comandoDesfazer('codex')).toBe(`${COMANDO_DESFAZER} --ia codex`)
    expect(comandoDesfazer('claude')).toBe(COMANDO_DESFAZER)
  })

  it('desligar no meio da troca desfaz o que foi feito e não volta a ligar o modo', () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl } = comRelogio(casa)
    const outro = criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux', catalog })
    const real = ctl.biblioteca.guardar
    let n = 0
    vi.spyOn(ctl.biblioteca, 'guardar').mockImplementation((item) => {
      if (++n === 1) outro.desligarAutomatico()
      return real(item)
    })
    const r = ctl.aplicarAutomatico('video', 'claude')
    vi.restoreAllMocks()
    expect(r).toMatchObject({ aplicado: false, motivo: 'desligado' })
    expect(lerEstado(casa)).toEqual({ automatico: false })
    expect(ctl.biblioteca.ler().perfis.claude).toBeUndefined()
    expect(existsSync(join(casa.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })

  it('a trava entre processos: com outra troca em andamento não troca; trava esquecida some; a trava é solta no fim', async () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl, relogio } = comRelogio(casa)
    const trava = join(casa.home, '.specialist-agent', 'controlador.lock')
    escrever(trava, '999999')
    const antes = fotografar(casa.raiz)
    expect(ctl.aplicarAutomatico('video', 'claude')).toMatchObject({ aplicado: false, motivo: 'ocupado' })
    expect(fotografar(casa.raiz)).toEqual(antes)
    // pelo conector, o aviso diz que há outra troca em andamento e nada muda
    const aviso = await conectorDe(ctl, 'claude')('video')
    expect(aviso.aplicado).toBeUndefined()
    expect(aviso.aviso).toMatch(/em andamento/)
    // trava velha (processo morto): é tirada e a troca acontece
    const velha = new Date(Date.now() - 10 * 60_000)
    utimesSync(trava, velha, velha)
    expect(ctl.aplicarAutomatico('video', 'claude').aplicado).toBe(true)
    expect(existsSync(trava)).toBe(false)
    expect(relogio.agora).toBeTruthy()
  })

  it('a marca da troca é gravada antes de mexer nas pastas: se não grava, nada é movido', () => {
    const casa = montarCasa()
    ligar(casa)
    const { ctl } = comRelogio(casa)
    // uma pasta no lugar do temporário faz a gravação do controlador.json falhar, com o arquivo ainda legível
    mkdirSync(`${estadoDe(casa)}.${process.pid}.sa-tmp`)
    const antes = fotografar(casa.home, (rel) => rel.endsWith('.sa-tmp'))
    expect(ctl.aplicarAutomatico('video', 'claude')).toMatchObject({ aplicado: false, motivo: 'falhou' })
    expect(fotografar(casa.home, (rel) => rel.endsWith('.sa-tmp'))).toEqual(antes)
    expect(ctl.biblioteca.ler().perfis.claude).toBeUndefined()
  })

  it('uma palavra genérica só não dá confiança alta', () => {
    const perfis = perfisPadrao(catalog)
    for (const tarefa of ['update the docs', 'rode no ambiente local', 'rode isso local', 'explain the auto option', 'abre o terminal', 'fix the terminal colors']) expect(perfilConfiante(perfis, tarefa), tarefa).toBeNull()
    expect(perfilConfiante(perfis, VIDEO)?.id).toBe('video')
  })

  it('o gancho, com o modo ligado, não convida a chamar ativar_perfil, e o roteador diz a verdade', () => {
    const sug = { itens: [{ id: 'claude:skill:x' }], perfil: { id: 'web' } }
    expect(contextoDoGancho(sug)).toContain('ativar_perfil')
    expect(contextoDoGancho(sug, { automatico: true })).not.toContain('ativar_perfil')
    expect(skillRoteador()).toMatch(/automatic mode/)
  })

  it('a confirmação de ligar explica o gancho e o ativar_perfil aplicando de verdade em qualquer IA', () => {
    const antes = process.env.SPECIALIST_LANG
    try {
      process.env.SPECIALIST_LANG = 'pt'
      const pt = t().aut.confirmarLigar('specialist-agent')
      for (const x of ['ativar_perfil', 'Cursor', 'Codex', '--ia', 'confiança']) expect(pt).toContain(x)
      process.env.SPECIALIST_LANG = 'en'
      const en = t().aut.confirmarLigar('specialist-agent')
      for (const x of ['ativar_perfil', 'Cursor', 'Codex', '--ia', 'confidence']) expect(en).toContain(x)
    } finally {
      if (antes === undefined) delete process.env.SPECIALIST_LANG
      else process.env.SPECIALIST_LANG = antes
    }
    expect(rodar(montarCasa(), ['ajuda', 'automatico']).out).toContain('ativar_perfil')
  })
})
