// O controlador de contexto: junta os adaptadores (Claude Code, Cursor, Codex), a biblioteca e os perfis.
// O terminal (contexto, biblioteca, perfil) e o conector MCP (achar_skills, carregar_skill, ativar_perfil) usam isto.
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { currentOS } from '../../hardware.ts'
import type { Catalog, OS } from '../../types.ts'
import { criarLigacao } from '../../controlador/catalogo.ts'
import { lerCabecalho } from '../../controlador/frontmatter.ts'
import { combina, mesclarPerfis, perfilConfiante, perfisPadrao, sugerirPerfil } from '../../controlador/perfis.ts'
import { buscar, criarIndice } from '../../controlador/ranking.ts'
import { ARGS_CONECTOR, NOME_CONECTOR } from '../../controlador/roteador.ts'
import { IAS, NOME_IA, type ConfigPerfis, type EstadoPerfil, type Guardado, type IA, type ItemContexto, type ParteDoPlugin, type Perfil } from '../../controlador/tipos.ts'
import {
  CONVERSAS_MINIMAS,
  DIAS_PADRAO,
  MAX_SUGESTOES,
  combinacoes,
  conversasDeItens,
  conversasDoIndice,
  criarLigacaoDeUso,
  idDePerfil,
  idLivre,
  palavrasDoPerfil,
  porProjeto,
  type Combinacao,
  type Conversa,
} from '../../controlador/uso.ts'
import { type Adaptador, type Ambiente, type Env, protegido } from './adaptador.ts'
import { ErroArquivo, gravarJson, lerConfigJson, lerJson, lerTexto, listarArquivos } from './arquivos.ts'
import { comTrava, esperando, gravarAutomatico, lerAutomatico, type EstadoAutomatico } from './automatico.ts'
import { ErroBiblioteca, criarBiblioteca } from './biblioteca.ts'
import { criarClaude, pastasClaude } from './claude.ts'
import { criarUso } from './uso.ts'
import { criarCodex } from './codex.ts'
import { criarCursor } from './cursor.ts'
import { lerMedidas, medirTodos } from './medir.ts'
import { t } from '../../textos.ts'

export { ErroBiblioteca }

export interface OpcoesControlador {
  home?: string
  /** Pasta do projeto aberto (o cwd). null = só o que é do usuário. */
  projeto?: string | null
  env?: Env
  os?: OS
  catalog?: Catalog | null
  agora?: () => Date
  /** Adaptadores trocados (testes, ou uma IA nova). */
  adaptadores?: Partial<Record<IA, (amb: Ambiente) => Adaptador>>
}

export interface Resumo {
  ia: IA
  nome: string
  pasta: string
  itens: ItemContexto[]
  /** Tokens que carregam em toda conversa. */
  total: number
  biblioteca: { itens: number; tokens: number }
  perfil: string | null
}

export interface Recomendacao {
  ia: IA
  texto: string
  comando?: string
  economia: number
}

export interface Mudanca {
  ia: IA
  ligar: ItemContexto[]
  guardar: ItemContexto[]
  fixos: ItemContexto[]
}

export interface ResultadoMudanca extends Mudanca {
  perfil?: string
  erros: { id: string; erro: string }[]
  roteador: string[]
  /** Tokens a menos por conversa (negativo = a mais). */
  economia: number
  /** Conectores MCP mudaram: só valem numa sessão nova. */
  reiniciar: boolean
  simulado: boolean
}

/** O que o modo automático fez com um perfil. Só `aplicado: true` mudou o disco. */
export type ResultadoAutomatico =
  | { aplicado: true; resultado: ResultadoMudanca }
  | { aplicado: false; motivo: 'desligado' | 'ativo' | 'espera' | 'ocupado' | 'falhou'; erro?: string }

export interface Achado {
  id: string
  nome: string
  tipo: string
  ia: IA
  resumo: string
  ligado: boolean
  pontos: number
}

/** Uma linha de uso: um item instalado (ou, se não está instalado, a chave do histórico). */
export interface UsoDeItem {
  id: string
  nome: string
  tipo: string
  instalado: boolean
  usos: number
  conversas: number
  ultimo: string
}

export interface CombinacaoDeUso {
  itens: { id: string; nome: string; tipo: string }[]
  conversas: number
  ultimo: string
}

export interface UsoDeProjeto {
  projeto: string | null
  conversas: number
  itens: UsoDeItem[]
  combinacoes: CombinacaoDeUso[]
}

export interface ResumoDeUso {
  dias: number
  /** Há histórico do Claude Code para ler. */
  historico: boolean
  /** Pasta do histórico lido. */
  pasta: string
  conversas: number
  itens: UsoDeItem[]
  projetos: UsoDeProjeto[]
  combinacoes: CombinacaoDeUso[]
  /** Instalados, ligados e sem nenhum uso na janela: candidatos a ficar guardados. */
  parados: { id: string; nome: string; tipo: string; tokens: number }[]
  atualizadoEm: string | null
}

export interface SugestaoDeUso {
  numero: number
  /** Nome sugerido (livre: não existe perfil com ele). */
  id: string
  projeto: string | null
  itens: { id: string; nome: string; tipo: string; tokens: number }[]
  conversas: number
  ultimo: string
  /** Tokens a menos por conversa se o perfil fosse aplicado agora no Claude Code (negativo = a mais). */
  economia: number
  /** O perfil como seria gravado em perfis.json, com o id sugerido. */
  perfil: Perfil
}

/** Palavras do comando perfil: não servem de nome de perfil. */
export const NOMES_RESERVADOS = ['fixar', 'soltar', 'sugerir', 'criar', 'suggest', 'create']
const ID_PERFIL_VALIDO = /^[a-z0-9][a-z0-9-]{0,31}$/

/** Quanto o item custa ligado, em toda conversa. */
const custo = (i: ItemContexto) => i.custo ?? i.tokens
const ERRO = (msg: string) => Object.assign(new Error(msg), { userInput: true })

export function criarControlador(op: OpcoesControlador = {}) {
  const home = op.home || homedir()
  const amb: Ambiente = { home, projeto: op.projeto === undefined ? process.cwd() : op.projeto, env: op.env || process.env, os: op.os || currentOS(process.platform) }
  const fabricas = { claude: criarClaude, cursor: criarCursor, codex: criarCodex, ...op.adaptadores }
  const adaptadores = Object.fromEntries(IAS.map((ia) => [ia, fabricas[ia](amb)])) as Record<IA, Adaptador>
  const raiz = join(home, '.specialist-agent')
  const agora = op.agora || (() => new Date())
  const bib = criarBiblioteca({ raiz, agora })
  const arquivoMedidas = join(raiz, 'mcp-medidas.json')
  const arquivoPerfis = join(raiz, 'perfis.json')
  const ligar = criarLigacao(op.catalog)
  const uso = criarUso({ pasta: join(pastasClaude(amb).dir, 'projects'), indice: join(raiz, 'uso.json') })

  const presentes = (): IA[] => IAS.filter((ia) => adaptadores[ia].presente())
  const configPerfis = (): ConfigPerfis => {
    const c = lerJson<Partial<ConfigPerfis>>(arquivoPerfis, {})
    return { versao: 1, fixos: Array.isArray(c.fixos) ? c.fixos.map(String) : [], perfis: c.perfis && typeof c.perfis === 'object' ? c.perfis : {} }
  }
  const perfis = (): Perfil[] => mesclarPerfis(perfisPadrao(op.catalog), configPerfis())
  const perfil = (nome: string): Perfil => {
    const p = perfis().find((x) => x.id === String(nome || '').toLowerCase())
    if (!p) throw ERRO(t().err.perfilDesconhecido(nome, perfis().map((x) => x.id).join(', ')))
    return p
  }

  function etiquetar(item: ItemContexto): ItemContexto {
    const e = ligar(item.nome) || ligar(basename(item.caminho).replace(/\.mdc?$/, ''))
    if (e) {
      item.catalogo = e.id
      item.tags = [...new Set([...item.tags, ...e.cats, ...e.temas])]
    }
    return item
  }

  const doGuardado = (g: Guardado): ItemContexto => ({
    id: g.id,
    ia: g.ia,
    tipo: g.tipo,
    nome: g.nome,
    descricao: g.descricao,
    escopo: 'usuario',
    caminho: g.para || ('arquivo' in g.alavanca ? g.alavanca.arquivo : g.alavanca.caminho),
    ligado: false,
    tokens: 0,
    custo: g.tokens,
    tokensCheio: g.tokensCheio,
    tags: g.tags,
    gerenciavel: true,
    naBiblioteca: true,
    alavanca: g.alavanca,
    instrucoes: g.instrucoes,
    catalogo: g.catalogo,
  })

  /** Tudo o que a IA carrega, mais o que está guardado na biblioteca. */
  function universo(ia: IA): ItemContexto[] {
    const inv = adaptadores[ia].inventario(lerMedidas(arquivoMedidas)).map(etiquetar)
    const guardados = bib.ler().guardados.filter((g) => g.ia === ia)
    // toml e flag: o item continua no arquivo, desligado. arquivo e json: ele só existe na biblioteca.
    const noLugar = new Map(guardados.filter((g) => g.alavanca.modo === 'toml' || g.alavanca.modo === 'flag').map((g) => [g.id, g]))
    for (const it of inv) if (noLugar.has(it.id) && !it.ligado) it.naBiblioteca = true
    const todos = [...inv, ...guardados.filter((g) => !noLugar.has(g.id)).map(doGuardado)]
    const vistos = new Map<string, number>()
    for (const it of todos) {
      const n = (vistos.get(it.id) || 0) + 1
      vistos.set(it.id, n)
      if (n > 1) it.id = `${it.id}#${n}`
    }
    return todos
  }

  function contexto(ias: readonly IA[] = presentes()): Resumo[] {
    const estado = bib.ler().perfis
    return ias.map((ia) => {
      const itens = universo(ia).sort((a, b) => b.tokens - a.tokens || custo(b) - custo(a) || a.id.localeCompare(b.id))
      const guardados = itens.filter((i) => i.naBiblioteca)
      return {
        ia,
        nome: NOME_IA[ia],
        pasta: adaptadores[ia].pasta,
        itens,
        total: itens.reduce((s, i) => s + (i.ligado ? i.tokens : 0), 0),
        biblioteca: { itens: guardados.length, tokens: guardados.reduce((s, i) => s + custo(i), 0) },
        perfil: estado[ia]?.ativo || null,
      }
    })
  }

  /** Onde economizar: conectores pesados fora do perfil ativo, o conector sem --compacto e a busca de ferramentas. */
  function recomendacoes(resumos: readonly Resumo[]): Recomendacao[] {
    const out: Recomendacao[] = []
    for (const r of resumos) {
      const ativo = r.perfil ? perfis().find((p) => p.id === r.perfil) : null
      for (const i of r.itens) {
        if (i.tipo !== 'mcp' || !i.ligado || !i.gerenciavel || i.naBiblioteca || i.tokens < 300) continue
        if (ativo && combina(ativo, i)) continue
        out.push({
          ia: r.ia,
          texto: t().rec.conectorCusta(i.nome, i.tokens, !!i.estimado, ativo?.id),
          comando: `biblioteca guardar ${i.id}`,
          economia: i.tokens,
        })
      }
      // A descrição do conector não guarda os argumentos (podem levar segredo): quem diz é a configuração.
      const conector = r.itens.find((i) => i.tipo === 'mcp' && i.nome === NOME_CONECTOR && i.ligado)
      const config = conector ? adaptadores[r.ia].conectores().find((c) => c.nome === NOME_CONECTOR)?.config : undefined
      const linha = config ? [config.command, ...(config.args || [])].filter(Boolean).join(' ') : ''
      if (conector && !/--compacto\b/.test(linha) && /specialist-agent\b.*\bmcp\b/.test(linha)) {
        out.push({ ia: r.ia, texto: t().rec.semCompacto, comando: undefined, economia: 0 })
      }
      const busca = amb.env.ENABLE_TOOL_SEARCH
      if (r.ia === 'claude' && busca && busca !== 'true' && busca !== '1' && r.itens.some((i) => i.tipo === 'mcp' && i.ligado)) {
        out.push({ ia: r.ia, texto: t().rec.buscaFerramentas(busca), economia: 0 })
      }
    }
    return out.sort((a, b) => b.economia - a.economia)
  }

  const ehFixo = (i: ItemContexto, fixos: ReadonlySet<string>) => fixos.has(i.id) || fixos.has(i.nome) || (i.tipo === 'plugin' && !!i.temHooks)
  const partesComoItens = (i: ItemContexto) => (i.partes || []).map((p) => ({ id: p.id, nome: p.nome, descricao: p.descricao, tags: i.tags }))

  function planoPerfil(nome: string, ia: IA): Mudanca & { perfil: Perfil } {
    return planoDe(perfil(nome), ia)
  }

  /** O que um perfil ligaria e guardaria, mesmo que ainda não esteja gravado (perfil sugerido pelo uso). */
  function planoDe(p: Perfil, ia: IA, itens: readonly ItemContexto[] = universo(ia)): Mudanca & { perfil: Perfil } {
    const fixos = new Set(configPerfis().fixos)
    const m: Mudanca & { perfil: Perfil } = { ia, perfil: p, ligar: [], guardar: [], fixos: [] }
    for (const i of itens) {
      if (!i.gerenciavel) continue
      const fixo = ehFixo(i, fixos)
      const quer = fixo || combina(p, i) || partesComoItens(i).some((x) => combina(p, x))
      if (fixo && (i.ligado || i.naBiblioteca)) m.fixos.push(i)
      if (quer && i.naBiblioteca) m.ligar.push(i)
      // Só guarda o que custa: skill manual (custo 0) continua no / da pessoa.
      else if (!quer && i.ligado && !i.naBiblioteca && i.tokens > 0) m.guardar.push(i)
    }
    return m
  }

  /** Garante o roteador (e o registro do conector) na IA. Devolve o que criou. */
  function garantirRoteador(ia: IA, { projeto = false }: { projeto?: boolean } = {}): string[] {
    return bib.operacao(() => garantirRoteadorAqui(ia, { projeto }))
  }

  function garantirRoteadorAqui(ia: IA, { projeto }: { projeto: boolean }): string[] {
    const plano = adaptadores[ia].roteador({ projeto })
    const criados: string[] = []
    if (!plano.jaVisivel && bib.criar({ ia, alavanca: { modo: 'arquivo', caminho: plano.arquivo }, valor: plano.texto })) criados.push(plano.arquivo)
    if (plano.conector && bib.criar({ ia, alavanca: plano.conector.alavanca, valor: plano.conector.valor })) criados.push(`${NOME_CONECTOR} (MCP)`)
    // No Windows, o registro npx que o próprio Specialist Agent criou antes passa a ser cmd /c npx.
    else if (amb.os === 'win' && bib.atualizarConector(ia, plano.registro)) criados.push(`${NOME_CONECTOR} (MCP, cmd /c npx)`)
    return criados
  }

  function executar(m: Mudanca, { simular = false, perfil: nomePerfil }: { simular?: boolean; perfil?: string } = {}): ResultadoMudanca {
    const erros: ResultadoMudanca['erros'] = []
    // Manifesto que não dá para ler: para antes de mexer em qualquer item.
    if (!simular) bib.conferir()
    const feitosLigar: ItemContexto[] = []
    const feitosGuardar: ItemContexto[] = []
    if (!simular) {
      const porId = new Map(bib.ler().guardados.filter((g) => g.ia === m.ia).map((g) => [g.id, g]))
      for (const i of m.ligar) {
        try {
          const g = porId.get(i.id) || porId.get(i.id.replace(/#\d+$/, ''))
          if (!g) throw new ErroBiblioteca(t().err.naoEstaNaBiblioteca)
          bib.devolver(g)
          feitosLigar.push(i)
        } catch (e) {
          erros.push({ id: i.id, erro: e instanceof Error ? e.message : String(e) })
        }
      }
      for (const i of m.guardar) {
        try {
          bib.guardar(i)
          feitosGuardar.push(i)
        } catch (e) {
          erros.push({ id: i.id, erro: e instanceof Error ? e.message : String(e) })
        }
      }
    }
    const ligados = simular ? m.ligar : feitosLigar
    const guardados = simular ? m.guardar : feitosGuardar
    let roteador: string[] = []
    if (!simular) {
      const resta = bib.ler().guardados.some((g) => g.ia === m.ia)
      if (resta) roteador = garantirRoteador(m.ia)
      else if (!bib.ler().perfis[m.ia]) roteador = bib.removerCriados(m.ia).removidos.map((x) => `- ${x}`)
    }
    return {
      ...m,
      ligar: ligados,
      guardar: guardados,
      perfil: nomePerfil,
      erros,
      roteador,
      economia: guardados.reduce((s, i) => s + i.tokens, 0) - ligados.reduce((s, i) => s + custo(i), 0),
      reiniciar: [...ligados, ...guardados].some((i) => i.tipo === 'mcp' || i.tipo === 'plugin' || i.tipo === 'agente'),
      simulado: simular,
    }
  }

  function aplicarPerfil(nome: string, ia: IA = 'claude', { simular = false }: { simular?: boolean } = {}): ResultadoMudanca {
    return bib.operacao(() => aplicarPerfilAqui(nome, ia, simular))
  }

  function aplicarPerfilAqui(nome: string, ia: IA, simular: boolean): ResultadoMudanca {
    if (!simular) bib.conferir()
    const plano = planoPerfil(nome, ia)
    if (!simular) {
      const atual = bib.ler().perfis[ia]
      const antes = atual ? atual.antes : bib.ler().guardados.filter((g) => g.ia === ia).map((g) => g.id)
      bib.definirPerfil(ia, { ativo: plano.perfil.id, antes, em: agora().toISOString() })
    }
    return executar(plano, { simular, perfil: plano.perfil.id })
  }

  const automatico = (): EstadoAutomatico => lerAutomatico(raiz)

  /** Liga o modo automático (a confirmação é de quem chama). Já ligado: não mexe, nem na data de `desde`. */
  function ligarAutomatico(): EstadoAutomatico {
    const atual = automatico()
    if (atual.automatico) return atual
    const novo = { automatico: true, desde: agora().toISOString() }
    gravarAutomatico(raiz, novo)
    return novo
  }

  /** Desliga o modo automático. Não mexe no perfil que está aplicado: quem desfaz é `perfil --restaurar`. */
  function desligarAutomatico(): EstadoAutomatico {
    const novo = { automatico: false }
    gravarAutomatico(raiz, novo)
    return novo
  }

  /**
   * Aplica o perfil sozinho, só com o modo automático ligado, pelo mesmo caminho do comando `perfil` (guarda o que
   * sai, devolve o que entra, só itens do usuário, sem tocar nos fixos). Não troca se o perfil já é o ativo nem
   * se a última troca (ou falha) foi há menos de 10 minutos. Se qualquer item falha, desfaz o que fez, volta o
   * estado do perfil e devolve `falhou`: nunca fica pela metade nem diz que ligou.
   * Uma trava entre processos (controlador.lock) deixa só uma troca por vez; quem não pega a trava devolve `ocupado`
   * e não troca. As checagens são refeitas já com a trava, e o controlador.json é relido depois de aplicar: se a
   * pessoa desligou no meio, o que foi feito é desfeito e nada é anotado por cima da escolha dela.
   */
  function aplicarAutomatico(nome: string, ia: IA = 'claude'): ResultadoAutomatico {
    const previo = automatico()
    if (!previo.automatico) return { aplicado: false, motivo: 'desligado' }
    const p = perfil(nome)
    if (bib.ler().perfis[ia]?.ativo === p.id) return { aplicado: false, motivo: 'ativo' }
    if (esperando(previo, agora())) return { aplicado: false, motivo: 'espera' }
    const dentro = comTrava(raiz, () => bib.operacao(() => trocarAutomatico(p, ia)))
    return dentro ? dentro.feito : { aplicado: false, motivo: 'ocupado' }
  }

  function trocarAutomatico(p: Perfil, ia: IA): ResultadoAutomatico {
    // Com a trava na mão, o que outro processo fez até agora vale: tudo é lido de novo.
    const estado = automatico()
    if (!estado.automatico) return { aplicado: false, motivo: 'desligado' }
    if (bib.ler().perfis[ia]?.ativo === p.id) return { aplicado: false, motivo: 'ativo' }
    if (esperando(estado, agora())) return { aplicado: false, motivo: 'espera' }
    // A marca da troca vai antes de mexer nas pastas: se nem ela dá para gravar, nada é movido (sem marca, a
    // espera não valeria e cada mensagem trocaria o perfil de novo).
    try {
      gravarAutomatico(raiz, { ...estado, ultimaTroca: agora().toISOString() })
    } catch (e) {
      return { aplicado: false, motivo: 'falhou', erro: e instanceof Error ? e.message : String(e) }
    }
    const perfilAntes = bib.ler().perfis[ia]
    const estadoAntes = perfilAntes ? { ...perfilAntes, antes: [...perfilAntes.antes] } : null
    const guardadosAntes = new Set(bib.ler().guardados.filter((g) => g.ia === ia).map((g) => g.id))
    let erro = ''
    let feito: ResultadoMudanca | null = null
    try {
      feito = aplicarPerfilAqui(p.id, ia, false)
      if (feito.erros.length) erro = feito.erros.map((e) => `${e.id}: ${e.erro}`).join('; ')
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e)
    }
    // Desligar no meio vale: relê o arquivo e, se a pessoa já desligou, desfaz e não anota troca nenhuma.
    const atual = automatico()
    const desligouNoMeio = !atual.automatico
    if (!erro && feito && !desligouNoMeio) return { aplicado: true, resultado: feito }
    try {
      desfazerAqui(ia, guardadosAntes, estadoAntes)
    } catch (e) {
      erro += ` (${t().err.naoDesfez(e instanceof Error ? e.message : String(e))})`
    }
    if (desligouNoMeio) return { aplicado: false, motivo: 'desligado' }
    try {
      // Troca que não valeu: volta a data da troca anterior e anota a falha. Se nem isso grava, a marca de antes fica e a espera vale.
      gravarAutomatico(raiz, { ...atual, ultimaTroca: estado.ultimaTroca, ultimaFalha: agora().toISOString() })
    } catch {
      // sem como anotar a falha: o perfil já foi desfeito
    }
    return { aplicado: false, motivo: 'falhou', erro }
  }

  /** Volta ao que estava guardado e ao estado de perfil de antes de uma troca que falhou. */
  function desfazerAqui(ia: IA, guardadosAntes: ReadonlySet<string>, estadoAntes: EstadoPerfil | null): void {
    const m: Mudanca = { ia, ligar: [], guardar: [], fixos: [] }
    for (const i of universo(ia)) {
      const id = i.id.replace(/#\d+$/, '')
      if (i.naBiblioteca && !guardadosAntes.has(id)) m.ligar.push(i)
      else if (!i.naBiblioteca && i.ligado && i.gerenciavel && guardadosAntes.has(id)) m.guardar.push(i)
    }
    bib.definirPerfil(ia, estadoAntes)
    const r = executar(m, {})
    if (r.erros.length) throw new ErroBiblioteca(r.erros.map((e) => `${e.id}: ${e.erro}`).join('; '))
  }

  /** Volta ao estado de antes do primeiro perfil. */
  function restaurar(ia: IA = 'claude', { simular = false }: { simular?: boolean } = {}): ResultadoMudanca | null {
    return bib.operacao(() => restaurarAqui(ia, simular))
  }

  function restaurarAqui(ia: IA, simular: boolean): ResultadoMudanca | null {
    if (!simular) bib.conferir()
    const estado = bib.ler().perfis[ia]
    if (!estado) return null
    const antes = new Set(estado.antes)
    const m: Mudanca = { ia, ligar: [], guardar: [], fixos: [] }
    for (const i of universo(ia)) {
      const id = i.id.replace(/#\d+$/, '')
      if (i.naBiblioteca && !antes.has(id)) m.ligar.push(i)
      else if (!i.naBiblioteca && i.ligado && i.gerenciavel && antes.has(id)) m.guardar.push(i)
    }
    if (!simular) bib.definirPerfil(ia, null)
    return executar(m, { simular })
  }

  /** Os itens que um alvo (id inteiro, nome ou fim do id) designa. */
  function candidatos(alvo: string, itens: readonly ItemContexto[]): ItemContexto[] {
    const a = String(alvo).trim().toLowerCase()
    const exato = itens.filter((i) => i.id.toLowerCase() === a)
    return exato.length ? exato : itens.filter((i) => i.nome.toLowerCase() === a || i.id.toLowerCase().endsWith(':' + a))
  }
  const NAO_ACHEI = (alvo: string) => ERRO(t().err.naoAchei(alvo, 'specialist-agent'))
  const AMBIGUO = (alvo: string, achados: readonly ItemContexto[]) => ERRO(t().err.ambiguo(alvo, achados.map((i) => i.id).sort().join(', ')))

  function resolver(alvos: readonly string[], itens: readonly ItemContexto[]): ItemContexto[] {
    return alvos.map((alvo) => {
      const achados = candidatos(alvo, itens)
      if (achados.length === 1) return achados[0]!
      throw achados.length ? AMBIGUO(alvo, achados) : NAO_ACHEI(alvo)
    })
  }

  const iasDe = (ia?: IA | 'todas') => (!ia || ia === 'todas' ? presentes() : [ia])

  /** Guarda itens (por id ou nome) na biblioteca. Com todos, guarda tudo o que pode, menos os fixos. */
  function guardar(alvos: readonly string[], opcoes: { ia?: IA | 'todas'; todos?: boolean; simular?: boolean } = {}): ResultadoMudanca[] {
    return bib.operacao(() => guardarAqui(alvos, opcoes))
  }

  function guardarAqui(alvos: readonly string[], { ia, todos = false, simular = false }: { ia?: IA | 'todas'; todos?: boolean; simular?: boolean }): ResultadoMudanca[] {
    const fixos = new Set(configPerfis().fixos)
    const podem = new Map(iasDe(ia).map((x) => [x, universo(x).filter((i) => i.gerenciavel && i.ligado && !i.naBiblioteca)] as const))
    // Os alvos são conferidos todos antes de mudar qualquer coisa.
    const escolhidos = todos || !alvos.length ? null : resolverEntre(alvos, podem, ia)
    return [...podem].flatMap(([x, pode]) => {
      const lista = todos ? pode.filter((i) => !ehFixo(i, fixos) && i.tokens > 0) : escolhidos?.get(x) || []
      if (!lista.length) return []
      const r = executar({ ia: x, ligar: [], guardar: lista, fixos: [] }, { simular })
      if (!simular) for (const i of r.guardar) bib.atualizarAntes(x, i.id, true)
      return [r]
    })
  }

  /**
   * Resolve os alvos de todas as IAs antes de mudar qualquer coisa. Com --ia de uma IA só, cada alvo tem de existir
   * nela. Sem --ia (ou com todas), cada alvo vale onde ele existe: não existir em nenhuma IA presente, ou ser
   * ambíguo dentro de uma delas, é erro, e nada muda, nem os outros alvos.
   */
  function resolverEntre(alvos: readonly string[], porIa: ReadonlyMap<IA, readonly ItemContexto[]>, pedida?: IA | 'todas'): Map<IA, ItemContexto[]> {
    const out = new Map<IA, ItemContexto[]>([...porIa.keys()].map((ia) => [ia, []]))
    if (pedida && pedida !== 'todas') {
      for (const [ia, itens] of porIa) out.set(ia, resolver(alvos, itens))
      return out
    }
    for (const alvo of alvos) {
      const a = String(alvo).trim().toLowerCase()
      const deUmaIa = IAS.some((x) => a.startsWith(x + ':'))
      let achou = 0
      for (const [ia, itens] of porIa) {
        if (deUmaIa && !a.startsWith(ia + ':')) continue
        const achados = candidatos(a, itens)
        if (achados.length > 1) throw AMBIGUO(alvo, achados)
        if (achados.length === 1 && !out.get(ia)!.includes(achados[0]!)) out.get(ia)!.push(achados[0]!)
        achou += achados.length
      }
      if (!achou) throw NAO_ACHEI(alvo)
    }
    return out
  }

  function devolver(alvos: readonly string[], opcoes: { ia?: IA | 'todas'; todos?: boolean; simular?: boolean } = {}): ResultadoMudanca[] {
    return bib.operacao(() => devolverAqui(alvos, opcoes))
  }

  function devolverAqui(alvos: readonly string[], { ia, todos = false, simular = false }: { ia?: IA | 'todas'; todos?: boolean; simular?: boolean }): ResultadoMudanca[] {
    const guardadosPorIa = new Map(iasDe(ia).map((x) => [x, universo(x).filter((i) => i.naBiblioteca)] as const))
    const escolhidos = todos || !alvos.length ? null : resolverEntre(alvos, guardadosPorIa, ia)
    return [...guardadosPorIa].flatMap(([x, guardados]) => {
      const lista = todos ? guardados : escolhidos?.get(x) || []
      if (!lista.length) return []
      const r = executar({ ia: x, ligar: lista, guardar: [], fixos: [] }, { simular })
      if (!simular) for (const i of r.ligar) bib.atualizarAntes(x, i.id.replace(/#\d+$/, ''), false)
      return [r]
    })
  }

  /** Os itens que mais combinam com a tarefa. Por padrão só os que não estão carregados (o resto a IA já vê). */
  function achar(tarefa: string, { ia = 'claude', limite = 5, todos = false }: { ia?: IA; limite?: number; todos?: boolean } = {}) {
    type Doc = { id: string; nome: string; descricao: string; tags: string[]; tipo: string; ligado: boolean }
    const docs: Doc[] = []
    for (const i of universo(ia)) {
      if (protegido(i.tipo, i.nome) || i.tipo === 'instrucoes') continue
      const fora = !i.ligado || !!i.naBiblioteca
      if (todos || fora) docs.push({ id: i.id, nome: i.nome, descricao: i.descricao, tags: i.tags, tipo: i.tipo, ligado: !fora })
      if (i.tipo === 'plugin' && (todos || fora)) for (const p of i.partes || []) docs.push({ id: p.id, nome: p.nome, descricao: p.descricao, tags: i.tags, tipo: p.tipo, ligado: !fora })
    }
    const achados: Achado[] = buscar(criarIndice(docs), tarefa, { limite: Math.min(10, Math.max(1, limite)) }).map(({ doc, pontos }) => ({
      id: doc.id,
      nome: doc.nome,
      tipo: doc.tipo,
      ia,
      resumo: doc.descricao.length > 160 ? doc.descricao.slice(0, 157) + '...' : doc.descricao,
      ligado: doc.ligado,
      pontos,
    }))
    const p = sugerirPerfil(perfis(), tarefa)
    return { itens: achados, perfil: p ? { id: p.id, nome: p.nome } : null }
  }

  function acharParte(id: string, itens: readonly ItemContexto[]): { parte: ParteDoPlugin; plugin: ItemContexto } | null {
    for (const i of itens) for (const parte of i.partes || []) if (parte.id.toLowerCase() === id) return { parte, plugin: i }
    return null
  }

  /** As instruções de um item, sob demanda. */
  function carregar(id: string, { ia = 'claude' }: { ia?: IA } = {}) {
    const alvo = String(id || '').trim().toLowerCase()
    const itens = universo(ia)
    const parte = acharParte(alvo, itens)
    const item = parte ? null : itens.find((i) => i.id.toLowerCase() === alvo) || itens.find((i) => i.nome.toLowerCase() === alvo)
    if (!parte && !item) return { erro: t().mcp.naoAcheiCarregar(id) }
    if (item && (item.tipo === 'mcp' || item.tipo === 'plugin') && !parte) {
      return {
        id: item.id,
        nome: item.nome,
        tipo: item.tipo,
        ligado: item.ligado && !item.naBiblioteca,
        ...(item.partes?.length ? { partes: item.partes.map((p) => ({ id: p.id, nome: p.nome, tipo: p.tipo })) } : {}),
        comoLigar: item.naBiblioteca ? t().mcp.comoLigar(item.id, 'specialist-agent') : null,
      }
    }
    const arquivo = parte ? parte.parte.arquivo : item!.instrucoes
    const texto = arquivo ? lerTexto(arquivo) : null
    if (texto === null) return { erro: t().mcp.naoLerInstrucoes(id) }
    const { corpo } = lerCabecalho(texto)
    const ehSkill = (parte ? parte.parte.tipo : item!.tipo) === 'skill'
    const pasta = ehSkill ? dirname(arquivo!) : null
    const arquivos = pasta ? listarTodos(pasta).filter((f) => f !== arquivo).slice(0, 40).map((f) => relative(pasta, f).replace(/\\/g, '/')) : []
    const LIMITE = 60000
    return {
      id: parte ? parte.parte.id : item!.id,
      nome: parte ? parte.parte.nome : item!.nome,
      tipo: parte ? parte.parte.tipo : item!.tipo,
      instrucoes: corpo.length > LIMITE ? corpo.slice(0, LIMITE) + '\n[...]' : corpo.trim(),
      ...(pasta ? { pasta, arquivos } : {}),
      ...((parte ? parte.parte.tipo : item!.tipo) === 'agente' ? { nota: t().mcp.notaAgente } : {}),
    }
  }

  function listarTodos(pasta: string): string[] {
    const exts = ['.md', '.txt', '.py', '.js', '.mjs', '.ts', '.sh', '.ps1', '.json', '.yaml', '.yml', '.html', '.css', '.csv']
    return exts.flatMap((e) => listarArquivos(pasta, e)).sort()
  }

  function mudarFixos(ids: readonly string[], fixar: boolean): string[] {
    const c = configPerfis()
    const set = new Set(c.fixos)
    for (const id of ids) fixar ? set.add(id) : set.delete(id)
    const novo = { ...lerJson<Record<string, unknown>>(arquivoPerfis, {}), versao: 1, fixos: [...set] }
    gravarJson(arquivoPerfis, novo)
    return [...set]
  }

  // --- Uso aprendido do histórico do Claude Code. Só lê o histórico e grava o índice (uso.json); perfis.json só
  // muda em gravarPerfilNovo, depois da confirmação de quem chama.

  /** Lê o que é novo no histórico e liga as chaves aos itens instalados do Claude Code. */
  function analisarUso(dias: number) {
    const agoraMs = agora().getTime()
    const indice = uso.atualizar(agoraMs)
    const itens = universo('claude')
    const ligarChave = criarLigacaoDeUso(itens)
    const conversas = conversasDoIndice(indice, dias, agoraMs)
    return { indice, itens, porId: new Map(itens.map((i) => [i.id, i] as const)), ligarChave, conversas, deItens: conversasDeItens(conversas, ligarChave) }
  }

  const comoCombinacao = (c: Combinacao, porId: ReadonlyMap<string, ItemContexto>): CombinacaoDeUso => ({
    itens: c.itens.map((id) => ({ id, nome: porId.get(id)!.nome, tipo: porId.get(id)!.tipo })),
    conversas: c.conversas,
    ultimo: c.ultimo,
  })

  function linhasDeUso(conversas: readonly Conversa[], ligarChave: (chave: string) => ItemContexto | null): UsoDeItem[] {
    const mapa = new Map<string, UsoDeItem>()
    for (const c of conversas) {
      const nestaConversa = new Set<string>()
      for (const [k, v] of Object.entries(c.itens)) {
        const item = ligarChave(k)
        const id = item ? item.id : k
        let l = mapa.get(id)
        if (!l) mapa.set(id, (l = { id, nome: item ? item.nome : k, tipo: item ? item.tipo : k.slice(0, k.indexOf(':')), instalado: !!item, usos: 0, conversas: 0, ultimo: v.ultimo }))
        l.usos += v.usos
        if (v.ultimo > l.ultimo) l.ultimo = v.ultimo
        if (!nestaConversa.has(id)) {
          nestaConversa.add(id)
          l.conversas++
        }
      }
    }
    return [...mapa.values()].sort((a, b) => b.usos - a.usos || b.conversas - a.conversas || a.id.localeCompare(b.id))
  }

  /** O que foi usado nos últimos `dias` dias: por item, por projeto, em combinações e o que está parado. */
  function usoDoClaude(dias = DIAS_PADRAO): ResumoDeUso {
    const pasta = join(pastasClaude(amb).dir, 'projects')
    const historico = uso.temHistorico()
    const a = analisarUso(dias)
    const fixos = new Set(configPerfis().fixos)
    const usados = new Set(a.deItens.flatMap((c) => Object.keys(c.itens)))
    const projetos = [...porProjeto(a.conversas)].map(([projeto, cs]): UsoDeProjeto => ({
      projeto,
      conversas: cs.length,
      itens: linhasDeUso(cs, a.ligarChave),
      combinacoes: combinacoes(a.deItens.filter((c) => c.projeto === projeto)).map((c) => comoCombinacao(c, a.porId)),
    }))
    return {
      dias,
      historico,
      pasta,
      conversas: a.conversas.length,
      itens: linhasDeUso(a.conversas, a.ligarChave),
      projetos: projetos.sort((x, y) => y.conversas - x.conversas || String(x.projeto).localeCompare(String(y.projeto))),
      combinacoes: combinacoes(a.deItens).map((c) => comoCombinacao(c, a.porId)),
      // Sem nenhuma conversa na janela não dá para dizer que algo está parado.
      parados: a.conversas.length
        ? a.itens
            .filter((i) => i.gerenciavel && i.ligado && !i.naBiblioteca && i.tokens > 0 && !ehFixo(i, fixos) && !usados.has(i.id))
            .sort((x, y) => y.tokens - x.tokens || x.id.localeCompare(y.id))
            .map((i) => ({ id: i.id, nome: i.nome, tipo: i.tipo, tokens: i.tokens }))
        : [],
      atualizadoEm: a.indice.atualizadoEm || null,
    }
  }

  const nomeDaPasta = (caminho: string) => caminho.split(/[\\/]/).filter(Boolean).pop() || caminho

  /**
   * Até 5 perfis propostos a partir das combinações de uso (por projeto e no geral), com o nome sugerido, os itens e
   * quanto cada um economiza em tokens por conversa. Só propõe o que economiza. A ordem é a que `criarPerfilDoUso` usa
   * para o número da sugestão.
   */
  function sugerirDoUso(dias = DIAS_PADRAO): SugestaoDeUso[] {
    const a = analisarUso(dias)
    const candidatos = new Map<string, { c: Combinacao; projeto: string | null }>()
    for (const c of combinacoes(a.deItens)) candidatos.set(c.itens.join('\0'), { c, projeto: null })
    for (const [projeto, cs] of porProjeto(a.deItens)) {
      if (!projeto) continue
      for (const c of combinacoes(cs)) {
        const chave = c.itens.join('\0')
        const atual = candidatos.get(chave)
        // O mesmo grupo no geral e num projeto só, com a mesma contagem: é daquele projeto.
        if (!atual || (atual.projeto === null && atual.c.conversas === c.conversas)) candidatos.set(chave, { c, projeto })
      }
    }
    const ordem = [...candidatos.values()]
      .sort((x, y) => y.c.conversas - x.c.conversas || y.c.itens.length - x.c.itens.length || y.c.ultimo.localeCompare(x.c.ultimo) || x.c.itens.join().localeCompare(y.c.itens.join()))
      .slice(0, 20)
    const usosPorItem = new Map<string, number>()
    for (const c of a.deItens) for (const [id, v] of Object.entries(c.itens)) usosPorItem.set(id, (usosPorItem.get(id) || 0) + v.usos)
    const usados = new Set([...perfis().map((p) => p.id), ...NOMES_RESERVADOS])
    const out: SugestaoDeUso[] = []
    for (const { c, projeto } of ordem) {
      if (out.length >= MAX_SUGESTOES) break
      const its = c.itens.map((id) => a.porId.get(id)!)
      const principal = [...its].sort((x, y) => (usosPorItem.get(y.id) || 0) - (usosPorItem.get(x.id) || 0) || x.id.localeCompare(y.id))[0]!
      const base = projeto ? nomeDaPasta(projeto) : principal.nome.split('@')[0]!
      const id = idLivre(idDePerfil(base), usados)
      const perfilNovo: Perfil = {
        id,
        nome: id,
        descricao: t().uso.descricaoPerfil(its.length, c.conversas),
        palavras: palavrasDoPerfil(its, projeto ? nomeDaPasta(projeto) : null),
        categorias: [],
        itensCatalogo: [],
        incluir: its.map((i) => i.id),
        excluir: [],
      }
      const plano = planoDe(perfilNovo, 'claude', a.itens)
      const economia = plano.guardar.reduce((s, i) => s + i.tokens, 0) - plano.ligar.reduce((s, i) => s + custo(i), 0)
      if (economia <= 0) continue
      usados.add(id)
      out.push({
        numero: out.length + 1,
        id,
        projeto,
        itens: its.map((i) => ({ id: i.id, nome: i.nome, tipo: i.tipo, tokens: custo(i) })),
        conversas: c.conversas,
        ultimo: c.ultimo,
        economia,
        perfil: perfilNovo,
      })
    }
    return out
  }

  /**
   * Confere o nome e o número da sugestão e devolve o perfil que seria gravado, sem gravar nada. O número é o de
   * `sugerirDoUso` (a mesma janela de dias).
   */
  function prepararPerfilDoUso(nome: string, numero: string, dias = DIAS_PADRAO) {
    const id = String(nome || '').trim().toLowerCase()
    if (!ID_PERFIL_VALIDO.test(id)) throw ERRO(t().uso.nomeInvalido(nome))
    if (NOMES_RESERVADOS.includes(id)) throw ERRO(t().uso.nomeReservado(id))
    if (perfis().some((p) => p.id === id)) throw ERRO(t().uso.jaExiste(id))
    const sugestoes = sugerirDoUso(dias)
    if (!sugestoes.length) throw ERRO(t().uso.semSugestoes)
    const sugestao = /^\d+$/.test(String(numero).trim()) ? sugestoes[Number(numero) - 1] : undefined
    if (!sugestao) throw ERRO(t().uso.numeroInvalido(String(numero), sugestoes.length))
    return { sugestao, perfil: { ...sugestao.perfil, id, nome: id }, arquivo: arquivoPerfis }
  }

  /**
   * Grava um perfil novo em perfis.json, sem mexer no resto do arquivo. perfis.json que não dá para ler (ou com
   * "perfis" num formato estranho) não é regravado. Não aplica nada: quem chama já teve a confirmação.
   */
  function gravarPerfilNovo(p: Perfil): void {
    const bruto = lerConfigJson(arquivoPerfis)
    const atuais = bruto.perfis
    if (atuais !== undefined && (!atuais || typeof atuais !== 'object' || Array.isArray(atuais))) throw new ErroArquivo(t().uso.formatoPerfis(arquivoPerfis))
    if (atuais && Object.prototype.hasOwnProperty.call(atuais, p.id)) throw ERRO(t().uso.jaExiste(p.id))
    const { id, ...campos } = p
    gravarJson(arquivoPerfis, { ...bruto, versao: 1, perfis: { ...(atuais as Record<string, unknown> | undefined), [id]: campos } })
  }

  async function medir(ias: readonly IA[] = presentes(), opcoes?: Parameters<typeof medirTodos>[2]) {
    const conectores = ias.flatMap((ia) => adaptadores[ia].conectores().filter((c) => c.nome !== NOME_CONECTOR))
    return medirTodos(conectores, arquivoMedidas, opcoes)
  }

  return {
    amb,
    adaptadores,
    biblioteca: bib,
    presentes,
    perfis,
    configPerfis,
    universo,
    contexto,
    recomendacoes,
    planoPerfil,
    aplicarPerfil,
    automatico,
    ligarAutomatico,
    desligarAutomatico,
    aplicarAutomatico,
    /** O perfil de que há confiança alta para a tarefa (ver `perfilConfiante`), ou null. */
    perfilConfiante: (tarefa: string) => perfilConfiante(perfis(), tarefa),
    restaurar,
    guardar,
    devolver,
    garantirRoteador,
    achar,
    carregar,
    usoDoClaude,
    sugerirDoUso,
    prepararPerfilDoUso,
    gravarPerfilNovo,
    fixar: (ids: readonly string[]) => mudarFixos(ids, true),
    soltar: (ids: readonly string[]) => mudarFixos(ids, false),
    medir,
    argsConector: ARGS_CONECTOR,
  }
}

export type Controlador = ReturnType<typeof criarControlador>
