// Claude Code: skills, agentes e comandos em ~/.claude, plugins (installed_plugins.json e enabledPlugins),
// conectores MCP em ~/.claude.json (usuário e local) e .mcp.json (projeto), e o CLAUDE.md.
// CLAUDE_CONFIG_DIR troca a pasta, como no próprio Claude Code.
import { join } from 'node:path'
import { lerCabecalho, primeiraLinha, texto } from '../../controlador/frontmatter.ts'
import { NOME_CONECTOR, NOME_ROTEADOR, skillRoteador } from '../../controlador/roteador.ts'
import { custoListagem } from '../../controlador/tokens.ts'
import { t } from '../../textos.ts'
import type { ItemContexto, ParteDoPlugin } from '../../controlador/tipos.ts'
import { type Adaptador, type Ambiente, type ConfigMcp, type Medidas, comandoDoConector, idItem, instrucoesEm, itemMcp, markdownsEm, mcpsDeJson, protegido, roteadorEm, skillsEm } from './adaptador.ts'
import { existe, lerJson, lerTexto, listarArquivos, listarPastas } from './arquivos.ts'

interface ClaudeJson {
  mcpServers?: Record<string, ConfigMcp>
  projects?: Record<string, { mcpServers?: Record<string, ConfigMcp>; disabledMcpServers?: string[] }>
}

interface Settings {
  enabledPlugins?: Record<string, boolean>
  skillOverrides?: Record<string, string>
  env?: Record<string, string>
}

interface RegistroPlugin {
  scope?: string
  installPath?: string
  version?: string
  projectPath?: string
}

export function pastasClaude(amb: Ambiente) {
  const custom = amb.env.CLAUDE_CONFIG_DIR
  const dir = custom || join(amb.home, '.claude')
  return {
    dir,
    json: custom ? join(custom, '.claude.json') : join(amb.home, '.claude.json'),
    settings: join(dir, 'settings.json'),
    skills: join(dir, 'skills'),
    agentes: join(dir, 'agents'),
    comandos: join(dir, 'commands'),
    plugins: join(dir, 'plugins', 'installed_plugins.json'),
  }
}

// O projeto aparece no ~/.claude.json com barras normais no Windows.
const chaveProjeto = (p: string) => p.replace(/\\/g, '/')

export function criarClaude(amb: Ambiente): Adaptador {
  const p = pastasClaude(amb)
  const proj = amb.projeto
  const settingsDoProjeto = (): Settings[] => (proj ? [lerJson<Settings>(join(proj, '.claude', 'settings.json'), {}), lerJson<Settings>(join(proj, '.claude', 'settings.local.json'), {})] : [])

  function overrides(): Record<string, string> {
    return Object.assign({}, lerJson<Settings>(p.settings, {}).skillOverrides, ...settingsDoProjeto().map((s) => s.skillOverrides || {}))
  }

  /** Busca de ferramentas ligada (o padrão): só os nomes das ferramentas MCP entram no contexto. */
  function buscaDeFerramentas(): boolean {
    const v = amb.env.ENABLE_TOOL_SEARCH ?? lerJson<Settings>(p.settings, {}).env?.ENABLE_TOOL_SEARCH
    // "auto" carrega tudo enquanto cabe em 10% do contexto: conta como carregado inteiro.
    return v === undefined || v === '' || v === 'true' || v === '1'
  }

  function partesDoPlugin(nomePlugin: string, raiz: string): ParteDoPlugin[] {
    const curto = nomePlugin.split('@')[0]!
    const out: ParteDoPlugin[] = []
    for (const s of listarPastas(join(raiz, 'skills'))) {
      const arquivo = join(raiz, 'skills', s, 'SKILL.md')
      const t = lerTexto(arquivo)
      if (t === null) continue
      const { campos, corpo } = lerCabecalho(t)
      if (campos['disable-model-invocation'] === true) continue
      out.push({ id: `claude:skill:${curto}:${s}`, tipo: 'skill', nome: `${curto}:${texto(campos.name) || s}`, descricao: texto(campos.description) || primeiraLinha(corpo), arquivo })
    }
    for (const [sub, tipo] of [['agents', 'agente'], ['commands', 'comando']] as const) {
      for (const arquivo of listarArquivos(join(raiz, sub), '.md')) {
        const { campos, corpo } = lerCabecalho(lerTexto(arquivo) || '')
        if (campos['disable-model-invocation'] === true) continue
        const nome = (texto(campos.name) || arquivo.slice(join(raiz, sub).length + 1).replace(/\\/g, '/').replace(/\.md$/, '')).replace(/\//g, ':')
        out.push({ id: `claude:${tipo}:${curto}:${nome}`, tipo, nome: `${curto}:${nome}`, descricao: texto(campos.description) || primeiraLinha(corpo), arquivo })
      }
    }
    return out
  }

  function plugins(medidas: Medidas, soNomes: boolean): ItemContexto[] {
    const instalados = lerJson<{ plugins?: Record<string, RegistroPlugin | RegistroPlugin[]> }>(p.plugins, {}).plugins || {}
    const ligados = lerJson<Settings>(p.settings, {}).enabledPlugins || {}
    const doProjeto = Object.assign({}, ...settingsDoProjeto().map((s) => s.enabledPlugins || {})) as Record<string, boolean>
    const out: ItemContexto[] = []
    for (const [id, regs] of Object.entries(instalados)) {
      for (const r of Array.isArray(regs) ? regs : [regs]) {
        if (!r || !r.installPath) continue
        const usuario = (r.scope || 'user') === 'user'
        if (!usuario && (!proj || chaveProjeto(r.projectPath || '') !== chaveProjeto(proj))) continue
        const ligado = usuario ? ligados[id] !== false && doProjeto[id] !== false : doProjeto[id] === true || ligados[id] === true
        const raiz = r.installPath
        const manifesto = lerJson<{ description?: string; mcpServers?: Record<string, ConfigMcp>; hooks?: unknown }>(join(raiz, '.claude-plugin', 'plugin.json'), {})
        const partes = partesDoPlugin(id, raiz)
        const mcp = lerJson<{ mcpServers?: Record<string, ConfigMcp> }>(join(raiz, '.mcp.json'), {}).mcpServers || (typeof manifesto.mcpServers === 'object' ? manifesto.mcpServers : {})
        const custoMcp = Object.entries(mcp || {}).reduce((s, [n, c]) => s + itemMcp(n, c, { ia: 'claude', escopo: 'usuario', arquivo: raiz, gerenciavel: false, soNomes: () => soNomes && c.alwaysLoad !== true }, medidas).tokens, 0)
        const custo = partes.reduce((s, x) => s + custoListagem(x.nome, x.descricao), 0) + custoMcp
        const temHooks = existe(join(raiz, 'hooks', 'hooks.json')) || !!manifesto.hooks
        const prot = protegido('plugin', id)
        const escopo = usuario ? 'usuario' : 'projeto'
        out.push({
          id: idItem('claude', 'plugin', id, escopo),
          ia: 'claude',
          tipo: 'plugin',
          nome: id,
          descricao: manifesto.description || '',
          escopo,
          caminho: raiz,
          ligado,
          tokens: ligado ? custo : 0,
          custo,
          tags: [],
          gerenciavel: usuario && !prot,
          motivo: prot ? t().motivo.conector : usuario ? (temHooks ? t().motivo.temHooks : undefined) : t().motivo.pluginProjeto,
          alavanca: { modo: 'flag', arquivo: p.settings, chave: ['enabledPlugins', id] },
          partes,
          temHooks,
        })
      }
    }
    return out
  }

  function inventario(medidas: Medidas): ItemContexto[] {
    const ov = overrides()
    const soNomes = buscaDeFerramentas()
    const json = lerJson<ClaudeJson>(p.json, {})
    const local = proj ? json.projects?.[chaveProjeto(proj)] || json.projects?.[proj] : undefined
    const desligadosMcp = new Set(local?.disabledMcpServers || [])
    const opMcp = { soNomes: (_: string, c: ConfigMcp) => soNomes && c.alwaysLoad !== true, desligado: (n: string) => desligadosMcp.has(n) }
    const skills = (dir: string, escopo: 'usuario' | 'projeto') =>
      skillsEm(dir, {
        ia: 'claude',
        escopo,
        gerenciavel: escopo === 'usuario',
        motivo: escopo === 'projeto' ? t().motivo.skillProjeto : undefined,
        desligada: (nome) => ov[nome] === 'off' || ov[nome] === 'user-invocable-only',
        soNome: (nome) => ov[nome] === 'name-only',
      })
    const md = (dir: string, tipo: 'agente' | 'comando', escopo: 'usuario' | 'projeto') => markdownsEm(dir, { ia: 'claude', tipo, escopo, gerenciavel: escopo === 'usuario', motivo: escopo === 'projeto' ? t().motivo.doProjeto : undefined })
    return [
      ...skills(p.skills, 'usuario'),
      ...md(p.agentes, 'agente', 'usuario'),
      ...md(p.comandos, 'comando', 'usuario'),
      ...plugins(medidas, soNomes),
      ...mcpsDeJson(json.mcpServers, { ia: 'claude', escopo: 'usuario', arquivo: p.json, gerenciavel: true, ...opMcp }, medidas),
      ...instrucoesEm('claude', join(p.dir, 'CLAUDE.md'), 'usuario'),
      ...(proj
        ? [
            ...skills(join(proj, '.claude', 'skills'), 'projeto'),
            ...md(join(proj, '.claude', 'agents'), 'agente', 'projeto'),
            ...md(join(proj, '.claude', 'commands'), 'comando', 'projeto'),
            ...mcpsDeJson(local?.mcpServers, { ia: 'claude', escopo: 'projeto', arquivo: p.json, gerenciavel: false, motivo: t().motivo.conectorLocal, ...opMcp }, medidas),
            ...mcpsDeJson(lerJson<{ mcpServers?: Record<string, ConfigMcp> }>(join(proj, '.mcp.json'), {}).mcpServers, { ia: 'claude', escopo: 'projeto', arquivo: join(proj, '.mcp.json'), gerenciavel: false, motivo: t().motivo.conectorMcpJson, ...opMcp }, medidas),
            ...instrucoesEm('claude', join(proj, 'CLAUDE.md'), 'projeto'),
            ...instrucoesEm('claude', join(proj, '.claude', 'CLAUDE.md'), 'projeto'),
            ...instrucoesEm('claude', join(proj, 'CLAUDE.local.md'), 'projeto'),
          ]
        : []),
    ]
  }

  return {
    ia: 'claude',
    nome: 'Claude Code',
    pasta: p.dir,
    presente: () => existe(p.dir) || existe(p.json),
    inventario,
    conectores: () => Object.entries(lerJson<ClaudeJson>(p.json, {}).mcpServers || {}).map(([nome, config]) => ({ nome, config })),
    roteador() {
      const json = lerJson<ClaudeJson>(p.json, {})
      const instalados = Object.keys(lerJson<{ plugins?: Record<string, unknown> }>(p.plugins, {}).plugins || {})
      const ligados = lerJson<Settings>(p.settings, {}).enabledPlugins || {}
      const temConector = !!json.mcpServers?.[NOME_CONECTOR] || instalados.some((id) => id.split('@')[0] === NOME_CONECTOR && ligados[id] !== false)
      // No Windows, o Claude Code precisa do cmd /c para rodar o npx.
      const valor: ConfigMcp = { type: 'stdio', ...comandoDoConector(amb.os) }
      const alavanca = { modo: 'json' as const, arquivo: p.json, chave: ['mcpServers', NOME_CONECTOR] }
      return {
        arquivo: join(p.skills, NOME_ROTEADOR, 'SKILL.md'),
        texto: skillRoteador(),
        jaVisivel: roteadorEm([p.skills]),
        conector: temConector ? null : { alavanca, valor },
        registro: { alavanca, valor },
      }
    },
  }
}

