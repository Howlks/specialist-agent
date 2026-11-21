// Codex: skills em ~/.agents/skills (e ~/.codex/skills, o lugar antigo), AGENTS.md (CODEX_HOME e projeto)
// e conectores MCP nas tabelas [mcp_servers.<nome>] do config.toml, que aceitam enabled = false.
import { join, resolve } from 'node:path'
import { NOME_CONECTOR, NOME_ROTEADOR, skillRoteador } from '../../controlador/roteador.ts'
import { custoListagem } from '../../controlador/tokens.ts'
import { t } from '../../textos.ts'
import { lerToml, tabelaPorCaminho, type TabelaToml } from '../../controlador/toml.ts'
import type { ItemContexto } from '../../controlador/tipos.ts'
import { type Adaptador, type Ambiente, type ConfigMcp, type Medidas, comandoDoConector, instrucoesEm, itemMcp, roteadorEm, skillsEm } from './adaptador.ts'
import { existe, lerTexto } from './arquivos.ts'

/** O Codex para de juntar AGENTS.md em 32 KiB (project_doc_max_bytes). */
const LIMITE_AGENTS = 32 * 1024

export function pastasCodex(amb: Ambiente) {
  const dir = amb.env.CODEX_HOME || join(amb.home, '.codex')
  return { dir, config: join(dir, 'config.toml'), skills: join(amb.home, '.agents', 'skills'), antigas: join(dir, 'skills') }
}

const tabelas = (arquivo: string): TabelaToml[] => lerToml(lerTexto(arquivo) || '')

/** Conectores do config.toml: tabelas [mcp_servers.<nome>]. */
function servidores(ts: readonly TabelaToml[]): { nome: string; config: ConfigMcp }[] {
  return ts
    .filter((t) => !t.lista && t.caminho.length === 2 && t.caminho[0] === 'mcp_servers')
    .map((t) => ({ nome: t.caminho[1]!, config: t.valores as ConfigMcp }))
}

const agentsMd = (dir: string) => {
  const override = join(dir, 'AGENTS.override.md')
  return (lerTexto(override) || '').trim() ? override : join(dir, 'AGENTS.md')
}

export function criarCodex(amb: Ambiente): Adaptador {
  const p = pastasCodex(amb)
  const proj = amb.projeto

  function inventario(medidas: Medidas): ItemContexto[] {
    const ts = tabelas(p.config)
    // [[skills.config]] com enabled = false desliga uma skill pelo caminho do SKILL.md ou pelo nome.
    const desligadas = ts.filter((t) => t.lista && t.caminho.join('.') === 'skills.config' && t.valores.enabled === false)
    const desligada = (nome: string, arquivo: string) => desligadas.some((t) => t.valores.name === nome || (typeof t.valores.path === 'string' && resolve(t.valores.path) === resolve(arquivo)))
    const custo = (nome: string, descricao: string, arquivo: string) => custoListagem(nome, descricao, { extra: arquivo })
    const skills = (dir: string, escopo: 'usuario' | 'projeto') => skillsEm(dir, { ia: 'codex', escopo, gerenciavel: escopo === 'usuario', motivo: escopo === 'projeto' ? t().motivo.skillProjeto : undefined, custo, desligada })
    const mcps = (arquivo: string, lista: TabelaToml[], escopo: 'usuario' | 'projeto') =>
      servidores(lista).map(({ nome, config }) =>
        itemMcp(nome, config, { ia: 'codex', escopo, arquivo, gerenciavel: escopo === 'usuario', motivo: escopo === 'projeto' ? t().motivo.conectorProjeto : undefined, alavanca: (n) => ({ modo: 'toml', arquivo, tabela: ['mcp_servers', n] }) }, medidas),
      )
    return [
      ...skills(p.skills, 'usuario'),
      ...skills(p.antigas, 'usuario'),
      ...mcps(p.config, ts, 'usuario'),
      ...instrucoesEm('codex', agentsMd(p.dir), 'usuario', LIMITE_AGENTS),
      ...(proj
        ? [
            ...skills(join(proj, '.agents', 'skills'), 'projeto'),
            ...mcps(join(proj, '.codex', 'config.toml'), tabelas(join(proj, '.codex', 'config.toml')), 'projeto'),
            ...instrucoesEm('codex', agentsMd(proj), 'projeto', LIMITE_AGENTS),
          ]
        : []),
    ]
  }

  return {
    ia: 'codex',
    nome: 'Codex',
    pasta: p.dir,
    presente: () => existe(p.dir),
    inventario,
    conectores: () => servidores(tabelas(p.config)),
    roteador() {
      const temConector = !!tabelaPorCaminho(tabelas(p.config), ['mcp_servers', NOME_CONECTOR])
      const registro = { alavanca: { modo: 'toml' as const, arquivo: p.config, tabela: ['mcp_servers', NOME_CONECTOR] }, valor: comandoDoConector(amb.os) as ConfigMcp }
      return {
        arquivo: join(p.skills, NOME_ROTEADOR, 'SKILL.md'),
        texto: skillRoteador(),
        jaVisivel: roteadorEm([p.skills, p.antigas]),
        conector: temConector ? null : registro,
        registro,
      }
    },
  }
}
