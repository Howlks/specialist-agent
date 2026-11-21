// Ferramentas MCP do controlador de contexto: a IA acha e carrega só o que a tarefa precisa, sob demanda,
// e vê o que um perfil ligaria. Ranking local: sem rede e sem modelo. Nenhuma ferramenta muda o disco, salvo
// ativar_perfil quando a pessoa ligou o modo automático (`automatico ligar`): aí a confirmação foi dada de antemão.
import { comandoDesfazer } from '../../core/controlador/gancho.ts'
import type { IA } from '../../core/controlador/tipos.ts'
import type { Controlador } from '../../core/node/controlador/controlador.ts'
import { t } from '../../core/textos.ts'
import { CLIENTES_MCP } from '../controlador.ts'

// As descrições saem no idioma do processo (getters: o idioma é lido a cada tools/list). Nomes e campos não mudam.
export const TOOLS_CONTROLADOR = [
  {
    name: 'achar_skills',
    get description() {
      return t().mcp.achar.descricao
    },
    get curta() {
      return t().mcp.achar.curta
    },
    get inputSchema() {
      return { type: 'object', properties: { tarefa: { type: 'string', description: t().mcp.achar.tarefa }, limite: { type: 'number', minimum: 1, maximum: 10 } }, required: ['tarefa'] }
    },
  },
  {
    name: 'carregar_skill',
    get description() {
      return t().mcp.carregar.descricao
    },
    get curta() {
      return t().mcp.carregar.curta
    },
    get inputSchema() {
      return { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
    },
  },
  {
    name: 'ativar_perfil',
    get description() {
      return t().mcp.ativar.descricao
    },
    get curta() {
      return t().mcp.ativar.curta
    },
    get inputSchema() {
      return { type: 'object', properties: { nome: { type: 'string' } }, required: ['nome'] }
    },
  },
]

type Args = Record<string, unknown>

/** O cliente MCP não se identificou como um dos atendidos: nada é lido nem mudado em nenhuma IA. */
const desconhecido = () => t().mcp.clienteDesconhecido(CLIENTES_MCP)

export function ferramentasDoControlador(ctl: () => Controlador, ia: () => IA | null) {
  return {
    achar_skills({ tarefa, limite = 5 }: Args) {
      const texto = String(tarefa || '').trim()
      if (!texto) return { error: t().mcp.faltaTarefa }
      const quem = ia()
      if (!quem) return { itens: [], perfil: null, aviso: desconhecido() }
      const r = ctl().achar(texto, { ia: quem, limite: Number(limite) || 5 })
      return {
        itens: r.itens.map((i) => ({ id: i.id, nome: i.nome, tipo: i.tipo, resumo: i.resumo })),
        perfil: r.perfil?.id || null,
        dica: r.itens.length ? t().mcp.dicaComItens : t().mcp.dicaSemItens,
      }
    },
    carregar_skill({ id }: Args) {
      if (!id) return { error: t().mcp.faltaId }
      const quem = ia()
      if (!quem) return { error: desconhecido() }
      const r = ctl().carregar(String(id), { ia: quem }) as Record<string, unknown>
      return r.erro ? { error: r.erro } : r
    },
    ativar_perfil({ nome }: Args) {
      if (!nome) return { error: t().mcp.faltaNome }
      const quem = ia()
      if (!quem) return { error: desconhecido() }
      try {
        // Com o modo automático desligado (o padrão), só simula: quem muda o disco é a pessoa, no terminal. Não existe
        // "confirmado": a IA não confirma por ela. Com ele ligado, a confirmação foi dada de antemão pela pessoa.
        const auto = ctl().aplicarAutomatico(String(nome), quem)
        const x = t().mcp.automatico
        if (auto.aplicado) {
          const r = auto.resultado
          return {
            perfil: r.perfil,
            aplicado: true,
            ligados: r.ligar.map((i) => i.id),
            guardados: r.guardar.length,
            economia: r.economia,
            reiniciar: r.reiniciar ? t().mcp.reiniciar : null,
            desfazer: comandoDesfazer(quem),
            aviso: x.aplicado(String(r.perfil), comandoDesfazer(quem)),
          }
        }
        if (auto.motivo === 'falhou') return { error: x.falhou(auto.erro || '') }
        const r = ctl().aplicarPerfil(String(nome), quem, { simular: true })
        const aviso = auto.motivo === 'ativo' ? x.ativo(String(r.perfil)) : auto.motivo === 'espera' ? x.espera : auto.motivo === 'ocupado' ? x.ocupado : t().mcp.avisoPerfil
        return {
          perfil: r.perfil,
          ligados: r.ligar.map((i) => i.id),
          guardados: r.guardar.length,
          economia: r.economia,
          reiniciar: r.reiniciar ? t().mcp.reiniciar : null,
          comando: `specialist-agent perfil ${r.perfil}`,
          aviso,
        }
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) }
      }
    },
  }
}
