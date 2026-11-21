// Cursor: skills em ~/.cursor/skills e ~/.agents/skills (e as do Claude Code e do Codex, que ele também lê),
// regras .mdc em .cursor/rules, AGENTS.md e conectores MCP em ~/.cursor/mcp.json e .cursor/mcp.json.
// As regras do usuário ficam nas configurações do Cursor, não em arquivo: não dá para ler nem mexer.
import { join } from 'node:path'
import { NOME_CONECTOR, NOME_ROTEADOR, regraRoteador, skillRoteador } from '../../controlador/roteador.ts'
import { custoListagem, estimarTokens } from '../../controlador/tokens.ts'
import { t } from '../../textos.ts'
import type { ItemContexto } from '../../controlador/tipos.ts'
import { type Adaptador, type Ambiente, type ConfigMcp, type Medidas, comandoDoConector, instrucoesEm, markdownsEm, mcpsDeJson, roteadorEm, skillsEm } from './adaptador.ts'
import { existe, lerJson } from './arquivos.ts'

export function pastasCursor(amb: Ambiente) {
  const dir = join(amb.home, '.cursor')
  return {
    dir,
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    agentes: join(amb.home, '.agents', 'skills'),
    claude: join(amb.home, '.claude', 'skills'),
    codex: join(amb.home, '.codex', 'skills'),
  }
}

/** Custo de uma regra: sempre aplicada = o texto todo; aplicada pela IA = a descrição; por arquivo ou manual = 0. */
export function custoRegra(nome: string, descricao: string, campos: Record<string, unknown>, corpo: string): number {
  if (campos.alwaysApply === true) return estimarTokens(corpo) + estimarTokens(descricao)
  if (descricao && !campos.globs) return custoListagem(nome, descricao)
  return 0
}

export function criarCursor(amb: Ambiente): Adaptador {
  const p = pastasCursor(amb)
  const proj = amb.projeto
  const codexPresente = () => existe(amb.env.CODEX_HOME || join(amb.home, '.codex'))

  function inventario(medidas: Medidas): ItemContexto[] {
    const skills = (dir: string, gerenciavel: boolean, motivo?: string, escopo: 'usuario' | 'projeto' = 'usuario') => skillsEm(dir, { ia: 'cursor', escopo, gerenciavel, motivo })
    const agentesDoCursor = !codexPresente()
    return [
      ...skills(p.skills, true),
      ...skills(p.agentes, agentesDoCursor, agentesDoCursor ? undefined : t().motivo.pastaDividida),
      ...skills(p.claude, false, t().motivo.pastaClaude),
      ...skills(p.codex, false, t().motivo.pastaCodex),
      ...mcpsDeJson(lerJson<{ mcpServers?: Record<string, ConfigMcp> }>(p.mcp, {}).mcpServers, { ia: 'cursor', escopo: 'usuario', arquivo: p.mcp, gerenciavel: true }, medidas),
      ...(proj
        ? [
            ...['.cursor', '.agents', '.claude', '.codex'].flatMap((d) => skills(join(proj, d, 'skills'), false, t().motivo.skillProjeto, 'projeto')),
            ...markdownsEm(join(proj, '.cursor', 'rules'), { ia: 'cursor', tipo: 'regra', escopo: 'projeto', ext: '.mdc', gerenciavel: false, motivo: t().motivo.regraProjeto, custo: custoRegra }),
            ...mcpsDeJson(lerJson<{ mcpServers?: Record<string, ConfigMcp> }>(join(proj, '.cursor', 'mcp.json'), {}).mcpServers, { ia: 'cursor', escopo: 'projeto', arquivo: join(proj, '.cursor', 'mcp.json'), gerenciavel: false, motivo: t().motivo.conectorProjeto }, medidas),
            ...instrucoesEm('cursor', join(proj, 'AGENTS.md'), 'projeto'),
          ]
        : []),
    ]
  }

  return {
    ia: 'cursor',
    nome: 'Cursor',
    pasta: p.dir,
    presente: () => existe(p.dir),
    inventario,
    conectores: () => Object.entries(lerJson<{ mcpServers?: Record<string, ConfigMcp> }>(p.mcp, {}).mcpServers || {}).map(([nome, config]) => ({ nome, config })),
    roteador({ projeto = false } = {}) {
      const temConector = !!lerJson<{ mcpServers?: Record<string, ConfigMcp> }>(p.mcp, {}).mcpServers?.[NOME_CONECTOR]
      const registro = { alavanca: { modo: 'json' as const, arquivo: p.mcp, chave: ['mcpServers', NOME_CONECTOR] }, valor: comandoDoConector(amb.os) as ConfigMcp }
      const conector = temConector ? null : registro
      // Com --projeto, vira uma regra do projeto (.cursor/rules); sem, uma skill do usuário (vale em todos os projetos).
      if (projeto && proj) {
        const arquivo = join(proj, '.cursor', 'rules', `${NOME_ROTEADOR}.mdc`)
        return { arquivo, texto: regraRoteador(), jaVisivel: existe(arquivo), conector, registro }
      }
      return { arquivo: join(p.skills, NOME_ROTEADOR, 'SKILL.md'), texto: skillRoteador(), jaVisivel: roteadorEm([p.skills, p.agentes, p.claude, p.codex]), conector, registro }
    },
  }
}
