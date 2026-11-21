// O gancho a cada mensagem do Claude Code: sugerir, sugerir --gancho, o comando gancho (ligar, desligar, status) e o
// gancho do plugin. Tudo numa pasta de usuário falsa: o ~/.claude de verdade não é tocado.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COMANDO_GANCHO, COMANDO_GANCHO_PORTATIL, MAX_CONTEXTO, contextoDoGancho, promptDoGancho } from '../../src/core/controlador/gancho.ts'
import { criarControlador } from '../../src/core/node/controlador/controlador.ts'
import { COMMANDS, checkFlags, parseArgs } from '../../src/cli/args.ts'
import { respostaDoGancho } from '../../src/cli/commands/sugerir.ts'
import { escrever, fotografar, montarCasa } from '../core/casa-falsa.ts'
import { catalog } from '../core/catalogo-falso.ts'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MAIN = join(RAIZ, 'src', 'cli', 'main.ts')
type Casa = ReturnType<typeof montarCasa>

/** Roda o terminal de verdade com a pasta falsa como pasta do usuário e o projeto falso como pasta atual. */
function rodar(casa: Casa, args: string[], { input = '', lang = 'pt' }: { input?: string; lang?: string } = {}) {
  const env = { ...process.env, NO_COLOR: '1', HOME: casa.home, USERPROFILE: casa.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SPECIALIST_LANG: lang }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: casa.projeto, input, timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

const controlador = (casa: Casa) => criarControlador({ home: casa.home, projeto: casa.projeto, env: {}, os: 'linux', catalog })
const pedido = (prompt: string) => JSON.stringify({ session_id: 's', hook_event_name: 'UserPromptSubmit', prompt })

/** Uma casa com a skill de vídeo guardada na biblioteca. */
function casaComGuardado() {
  const casa = montarCasa()
  controlador(casa).guardar(['remotion-video'], { ia: 'claude' })
  return casa
}

describe('sugerir --gancho: formato e silêncio', { timeout: 60000 }, () => {
  it('responde no formato UserPromptSubmit do Claude Code, com ids e até 600 caracteres, em inglês', () => {
    const casa = casaComGuardado()
    const saida = respostaDoGancho(pedido('edit a video with captions using remotion'), () => controlador(casa))
    const j = JSON.parse(saida)
    expect(Object.keys(j)).toEqual(['hookSpecificOutput'])
    expect(j.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
    const texto: string = j.hookSpecificOutput.additionalContext
    expect(texto.length).toBeLessThanOrEqual(MAX_CONTEXTO)
    expect(texto).toContain('claude:skill:remotion-video')
    expect(texto).toContain('carregar_skill')
    expect(texto).toContain('ativar_perfil')
    expect(texto).toContain('specialist-agent')
    expect(texto).toMatch(/Suggested profile: video/)
    expect(saida).not.toContain('\n')
  })

  it('de verdade, pelo terminal: JSON do evento no stdin, saída no formato, código 0', () => {
    const casa = casaComGuardado()
    const r = rodar(casa, ['sugerir', '--gancho'], { input: pedido('edit a video with captions using remotion') })
    expect(r.code).toBe(0)
    expect(JSON.parse(r.out).hookSpecificOutput.additionalContext).toContain('claude:skill:remotion-video')
    expect(r.err).toBe('')
  })

  it('o texto nunca passa de 600 caracteres, nem com ids enormes', () => {
    const itens = Array.from({ length: 5 }, (_, n) => ({ id: `claude:skill:${'x'.repeat(250)}${n}` }))
    const texto = contextoDoGancho({ itens, perfil: { id: 'video' } })
    expect(texto.length).toBeLessThanOrEqual(MAX_CONTEXTO)
    expect(texto).toContain('Suggested profile: video')
    expect(texto).toContain('carregar_skill')
    expect(contextoDoGancho({ itens: [], perfil: { id: 'web' } })).toMatch(/profile that may fit.*Suggested profile: web/)
  })

  it('silêncio quando nada combina: sem saída e código 0', () => {
    const casa = casaComGuardado()
    expect(respostaDoGancho(pedido('zzqx wvut qqq'), () => controlador(casa))).toBe('')
    const r = rodar(casa, ['sugerir', '--gancho'], { input: pedido('zzqx wvut qqq') })
    expect(r.code).toBe(0)
    expect(r.out).toBe('')
    expect(contextoDoGancho({ itens: [], perfil: null })).toBe('')
  })

  it('erro vira saída vazia com código 0: JSON ruim, sem prompt, controlador que falha, opção errada', () => {
    const casa = casaComGuardado()
    const abrir = () => controlador(casa)
    for (const entrada of ['', 'não é json', '[]', 'null', '{"prompt":42}', '{"prompt":"  "}']) expect(respostaDoGancho(entrada, abrir), entrada).toBe('')
    expect(
      respostaDoGancho(pedido('edit a video'), () => {
        throw new Error('quebrou')
      }),
    ).toBe('')
    expect(promptDoGancho('{"prompt":" oi "}')).toBe('oi')
    for (const args of [['sugerir', '--gancho'], ['sugerir', '--gancho', '--opcao-que-nao-existe'], ['suggest', '--hook', '--ia']]) {
      const r = rodar(casa, args, { input: 'lixo' })
      expect(r.code, args.join(' ')).toBe(0)
      expect(r.out, args.join(' ')).toBe('')
    }
  })

  it('manifesto da biblioteca ilegível: não quebra, sai com 0 e sem erro (só o perfil, sem itens)', () => {
    const casa = casaComGuardado()
    const raiz = join(casa.home, '.specialist-agent')
    const jsons = Object.keys(fotografar(raiz)).filter((f) => f.endsWith('.json'))
    expect(jsons.length).toBeGreaterThan(0)
    for (const f of jsons) writeFileSync(join(raiz, f), '{ ilegível')
    const r = rodar(casa, ['sugerir', '--gancho'], { input: pedido('edit a video with captions') })
    expect(r.code).toBe(0)
    expect(r.err).toBe('')
    const texto: string = JSON.parse(r.out).hookSpecificOutput.additionalContext
    expect(texto).not.toContain('claude:skill:remotion-video')
    expect(texto).toContain('Suggested profile: video')
  })

  it('nunca muda o disco', () => {
    const casa = casaComGuardado()
    const antes = fotografar(casa.raiz)
    respostaDoGancho(pedido('edit a video with captions using remotion'), () => controlador(casa))
    rodar(casa, ['sugerir', '--gancho'], { input: pedido('edit a video with captions using remotion') })
    rodar(casa, ['sugerir', 'edit', 'a', 'video'])
    expect(fotografar(casa.raiz)).toEqual(antes)
  })

  it('rápido: menos de 300 ms por chamada no cache quente (teto da CI)', () => {
    const casa = casaComGuardado()
    respostaDoGancho(pedido('edit a video'), () => controlador(casa))
    const tempos: number[] = []
    for (let n = 0; n < 7; n++) {
      const ini = performance.now()
      respostaDoGancho(pedido('edit a video with captions using remotion'), () => controlador(casa))
      tempos.push(performance.now() - ini)
    }
    tempos.sort((a, b) => a - b)
    expect(tempos[Math.floor(tempos.length / 2)]!).toBeLessThan(300)
  })
})

describe('sugerir no terminal', { timeout: 60000 }, () => {
  it('diz o perfil e os itens guardados; sem nada que combine, não diz nada', () => {
    const casa = casaComGuardado()
    const r = rodar(casa, ['sugerir', 'edit', 'a', 'video', 'with', 'captions'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('Perfil que combina: video')
    expect(r.out).toContain('claude:skill:remotion-video')
    const nada = rodar(casa, ['sugerir', 'zzqx wvut qqq'])
    expect(nada.code).toBe(0)
    expect(nada.out).toBe('')
  })

  it('sem tarefa é erro de uso, e o texto sai no idioma do processo', () => {
    const casa = montarCasa()
    expect(rodar(casa, ['sugerir']).err).toContain('Diga a tarefa')
    const en = rodar(casa, ['sugerir'], { lang: 'en' })
    expect(en.code).toBe(1)
    expect(en.err).toContain('Say the task')
  })

  it('argumentos: comandos, apelidos e opções novos', () => {
    expect(COMMANDS.sugerir).toBe('sugerir')
    expect(COMMANDS.suggest).toBe('sugerir')
    expect(COMMANDS.gancho).toBe('gancho')
    expect(COMMANDS.hook).toBe('gancho')
    expect(parseArgs(['sugerir', 'x', '--gancho']).flags).toEqual({ gancho: true })
    expect(parseArgs(['gancho', 'ligar', '--yes']).flags).toEqual({ sim: true })
    expect(() => checkFlags('sugerir', { gancho: true })).not.toThrow()
    expect(() => checkFlags('gancho', { sim: true })).not.toThrow()
    expect(() => checkFlags('gancho', { gancho: true })).toThrow()
    expect(() => checkFlags('perfil', { sim: true })).toThrow()
  })
})

describe('gancho ligar, desligar e status', { timeout: 60000 }, () => {
  const settingsDe = (casa: Casa) => join(casa.home, '.claude', 'settings.json')
  const lerSettings = (casa: Casa) => JSON.parse(readFileSync(settingsDe(casa), 'utf8'))
  const comOutrosGanchos = (casa: Casa) => {
    const s = lerSettings(casa)
    s.hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo antes' }] }], UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo de-outra-ferramenta' }] }] }
    escrever(settingsDe(casa), s)
  }

  it('ligar grava só a entrada do gancho, com a cópia .sa-bak, e desligar tira só ela; o resto fica igual', () => {
    const casa = montarCasa()
    comOutrosGanchos(casa)
    const original = readFileSync(settingsDe(casa), 'utf8')
    const antes = JSON.parse(original)

    const liga = rodar(casa, ['gancho', 'ligar', '--sim'])
    expect(liga.code, liga.err).toBe(0)
    const depois = lerSettings(casa)
    expect(depois.theme).toBe('dark')
    expect(depois.enabledPlugins).toEqual(antes.enabledPlugins)
    expect(depois.hooks.PreToolUse).toEqual(antes.hooks.PreToolUse)
    expect(depois.hooks.UserPromptSubmit[0]).toEqual(antes.hooks.UserPromptSubmit[0])
    expect(depois.hooks.UserPromptSubmit).toHaveLength(2)
    expect(depois.hooks.UserPromptSubmit[1]).toEqual({ hooks: [{ type: 'command', command: COMANDO_GANCHO_PORTATIL }] })
    expect(readFileSync(settingsDe(casa) + '.sa-bak', 'utf8')).toBe(original)
    expect(rodar(casa, ['gancho', 'status']).out).toContain('Gancho ligado')
    // ligar de novo não muda nada
    const igual = readFileSync(settingsDe(casa), 'utf8')
    expect(rodar(casa, ['gancho', 'ligar', '--sim']).out).toContain('já está ligado')
    expect(readFileSync(settingsDe(casa), 'utf8')).toBe(igual)

    const desliga = rodar(casa, ['gancho', 'desligar', '--sim'])
    expect(desliga.code, desliga.err).toBe(0)
    expect(lerSettings(casa)).toEqual(antes)
    expect(rodar(casa, ['gancho', 'status']).out).toContain('não está ligado')
  })

  it('sem outros ganchos, desligar devolve o arquivo ao que era (sem a chave hooks)', () => {
    const casa = montarCasa()
    const antes = lerSettings(casa)
    rodar(casa, ['gancho', 'ligar', '--sim'])
    expect(lerSettings(casa).hooks.UserPromptSubmit).toHaveLength(1)
    rodar(casa, ['gancho', 'desligar', '--sim'])
    expect(lerSettings(casa)).toEqual(antes)
  })

  it('desligar com o gancho fora não grava nada, nem a cópia', () => {
    const casa = montarCasa()
    const antes = fotografar(casa.raiz)
    expect(rodar(casa, ['gancho', 'desligar', '--sim']).code).toBe(0)
    expect(fotografar(casa.raiz)).toEqual(antes)
  })

  it('pede confirmação: sem terminal e sem --sim, não grava e sai com 1', () => {
    const casa = montarCasa()
    const antes = fotografar(casa.raiz)
    const r = rodar(casa, ['gancho', 'ligar'])
    expect(r.code).toBe(1)
    expect(r.out).toContain('--sim')
    expect(fotografar(casa.raiz)).toEqual(antes)
  })

  it('settings.json ilegível: não grava, não cria cópia e diz o caminho (também no status)', () => {
    const casa = montarCasa()
    const arquivo = settingsDe(casa)
    const ruim = '{\n  // comentário\n  "theme": "dark",\n}\n'
    writeFileSync(arquivo, ruim)
    for (const args of [['ligar', '--sim'], ['desligar', '--sim'], ['status']]) {
      const r = rodar(casa, ['gancho', ...args])
      expect(r.code, args.join(' ')).toBe(1)
      expect(r.err, args.join(' ')).toContain(arquivo)
    }
    expect(readFileSync(arquivo, 'utf8')).toBe(ruim)
    expect(existsSync(arquivo + '.sa-bak')).toBe(false)
  })

  it('campo hooks num formato estranho: não grava', () => {
    const casa = montarCasa()
    const s = lerSettings(casa)
    s.hooks = 'quebrado'
    escrever(settingsDe(casa), s)
    const original = readFileSync(settingsDe(casa), 'utf8')
    const r = rodar(casa, ['gancho', 'ligar', '--sim'])
    expect(r.code).toBe(1)
    expect(r.err).toContain(settingsDe(casa))
    expect(readFileSync(settingsDe(casa), 'utf8')).toBe(original)
    expect(existsSync(settingsDe(casa) + '.sa-bak')).toBe(false)
  })

  it('com o plugin specialist-agent instalado e ligado, ligar não grava (o gancho vem dele)', () => {
    const casa = montarCasa()
    const lista = join(casa.home, '.claude', 'plugins', 'installed_plugins.json')
    const instalados = JSON.parse(readFileSync(lista, 'utf8'))
    instalados.plugins['specialist-agent@specialist-agent'] = [{ scope: 'user', installPath: join(casa.cache, 'sa'), version: '1.0.0' }]
    escrever(lista, instalados)
    const antes = fotografar(casa.raiz)
    const r = rodar(casa, ['gancho', 'ligar', '--sim'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('plugin')
    expect(fotografar(casa.raiz)).toEqual(antes)
  })

  it('texto no idioma do processo', () => {
    const casa = montarCasa()
    expect(rodar(casa, ['gancho', 'status'], { lang: 'en' }).out).toContain('The hook is not on')
    expect(rodar(casa, ['gancho'], { lang: 'en' }).err).toContain('Say the action')
    expect(rodar(casa, ['gancho', 'x'], { lang: 'pt' }).err).toContain('Ação desconhecida')
  })
})

describe('gancho do plugin', { timeout: 60000 }, () => {
  const hooks = JSON.parse(readFileSync(join(RAIZ, 'plugins', 'specialist-agent', 'hooks', 'hooks.json'), 'utf8'))
  const comando: string = hooks.hooks.UserPromptSubmit[0].hooks[0].command

  /** O ambiente só com as pastas dadas no PATH (o node e, se pedido, um specialist-agent falso). */
  const envComPath = (...pastas: string[]) => {
    const env: Record<string, string | undefined> = { ...process.env }
    for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k]
    env[process.platform === 'win32' ? 'Path' : 'PATH'] = pastas.join(delimiter)
    return env
  }

  it('hooks.json chama o comando instalado por um comando portátil', () => {
    expect(hooks.hooks.UserPromptSubmit).toHaveLength(1)
    expect(hooks.hooks.UserPromptSubmit[0].hooks).toHaveLength(1)
    expect(hooks.hooks.UserPromptSubmit[0].hooks[0].type).toBe('command')
    expect(comando).toBe(COMANDO_GANCHO_PORTATIL)
    expect(comando).toContain(COMANDO_GANCHO)
    expect(COMANDO_GANCHO).toBe('specialist-agent sugerir --gancho')
  })

  it('sem o specialist-agent no PATH, o comando sai calado com 0', () => {
    const p = spawnSync(comando, { shell: true, encoding: 'utf8', env: envComPath(dirname(process.execPath)), input: pedido('edit a video'), timeout: 30000 })
    expect(p.status).toBe(0)
    expect(p.stdout).toBe('')
  })

  it('com o specialist-agent no PATH, o comando o chama com sugerir --gancho e repassa a saída', () => {
    const casa = montarCasa()
    const falso = join(casa.raiz, 'bin')
    mkdirSync(falso, { recursive: true })
    if (process.platform === 'win32') writeFileSync(join(falso, 'specialist-agent.cmd'), '@echo off\r\necho ARGS:%*\r\n')
    else {
      writeFileSync(join(falso, 'specialist-agent'), '#!/bin/sh\necho "ARGS:$@"\n')
      chmodSync(join(falso, 'specialist-agent'), 0o755)
    }
    const p = spawnSync(comando, { shell: true, encoding: 'utf8', env: envComPath(falso, dirname(process.execPath)), input: pedido('x'), timeout: 30000 })
    expect(p.status).toBe(0)
    expect(p.stdout.trim()).toBe('ARGS:sugerir --gancho')
  })

  it('o plugin com ganchos nunca é guardado por perfil, nem pelo biblioteca guardar', () => {
    const casa = montarCasa()
    const instalado = join(casa.cache, 'sa')
    mkdirSync(join(instalado, 'hooks'), { recursive: true })
    mkdirSync(join(instalado, '.claude-plugin'), { recursive: true })
    copyFileSync(join(RAIZ, 'plugins', 'specialist-agent', 'hooks', 'hooks.json'), join(instalado, 'hooks', 'hooks.json'))
    copyFileSync(join(RAIZ, 'plugins', 'specialist-agent', '.claude-plugin', 'plugin.json'), join(instalado, '.claude-plugin', 'plugin.json'))
    escrever(join(instalado, 'skills', 'ajuda', 'SKILL.md'), '---\nname: ajuda\ndescription: Help with video tools and captions.\n---\n\nx\n')
    const lista = join(casa.home, '.claude', 'plugins', 'installed_plugins.json')
    const instalados = JSON.parse(readFileSync(lista, 'utf8'))
    instalados.plugins['specialist-agent@specialist-agent'] = [{ scope: 'user', installPath: instalado, version: '1.0.0' }]
    escrever(lista, instalados)
    const ctl = controlador(casa)
    const id = 'claude:plugin:specialist-agent@specialist-agent'
    const item = ctl.universo('claude').find((i) => i.id === id)!
    expect(item.temHooks).toBe(true)
    expect(item.gerenciavel).toBe(false)
    for (const perfil of ['video', 'web', 'dados']) expect(ctl.planoPerfil(perfil, 'claude').guardar.map((i) => i.id)).not.toContain(id)
    expect(() => ctl.guardar(['specialist-agent@specialist-agent'], { ia: 'claude' })).toThrow()
    expect(ctl.universo('claude').find((i) => i.id === id)!.naBiblioteca).toBeFalsy()
  })
})
