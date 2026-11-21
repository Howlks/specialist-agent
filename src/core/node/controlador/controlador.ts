// O controlador de contexto: junta os adaptadores (Claude Code, Cursor, Codex), a biblioteca e os perfis.
// O terminal (contexto, biblioteca, perfil) e o conector MCP (achar_skills, carregar_skill, ativar_perfil) usam isto.
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { currentOS } from '../../hardware.ts'
import type { Catalog, OS } from '../../types.ts'
import { criarLigacao } from '../../controlador/catalogo.ts'
import { lerCabecalho } from '../../controlador/frontmatter.ts'
import { combina, mesclarPerfis, perfisPadrao, sugerirPerfil } from '../../controlador/perfis.ts'
import { buscar, criarIndice } from '../../controlador/ranking.ts'
import { ARGS_CONECTOR, NOME_CONECTOR } from '../../controlador/roteador.ts'
import { IAS, NOME_IA, type ConfigPerfis, type Guardado, type IA, type ItemContexto, type ParteDoPlugin, type Perfil } from '../../controlador/tipos.ts'
import { type Adaptador, type Ambiente, type Env, protegido } from './adaptador.ts'
import { gravarJson, lerJson, lerTexto, listarArquivos } from './arquivos.ts'
import { ErroBiblioteca, criarBiblioteca } from './biblioteca.ts'
import { criarClaude } from './claude.ts'
import { criarCodex } from './codex.ts'
import { criarCursor } from './cursor.ts'
import { lerMedidas, medirTodos } from './medir.ts'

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

export interface Achado {
  id: string
  nome: string
  tipo: string
  ia: IA
  resumo: string
  ligado: boolean
  pontos: number
}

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

  const presentes = (): IA[] => IAS.filter((ia) => adaptadores[ia].presente())
  const configPerfis = (): ConfigPerfis => {
    const c = lerJson<Partial<ConfigPerfis>>(arquivoPerfis, {})
    return { versao: 1, fixos: Array.isArray(c.fixos) ? c.fixos.map(String) : [], perfis: c.perfis && typeof c.perfis === 'object' ? c.perfis : {} }
  }
  const perfis = (): Perfil[] => mesclarPerfis(perfisPadrao(op.catalog), configPerfis())
  const perfil = (nome: string): Perfil => {
    const p = perfis().find((x) => x.id === String(nome || '').toLowerCase())
    if (!p) throw ERRO(`Perfil desconhecido: ${nome}. Perfis: ${perfis().map((x) => x.id).join(', ')}`)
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
          texto: `O conector ${i.nome} custa ~${i.tokens} tokens por conversa${i.estimado ? ' (estimativa)' : ''}${ativo ? ` e não está no perfil ${ativo.id}` : ''}.`,
          comando: `biblioteca guardar ${i.id}`,
          economia: i.tokens,
        })
      }
      // A descrição do conector não guarda os argumentos (podem levar segredo): quem diz é a configuração.
      const conector = r.itens.find((i) => i.tipo === 'mcp' && i.nome === NOME_CONECTOR && i.ligado)
      const config = conector ? adaptadores[r.ia].conectores().find((c) => c.nome === NOME_CONECTOR)?.config : undefined
      const linha = config ? [config.command, ...(config.args || [])].filter(Boolean).join(' ') : ''
      if (conector && !/--compacto\b/.test(linha) && /specialist-agent\b.*\bmcp\b/.test(linha)) {
        out.push({ ia: r.ia, texto: 'O conector do Specialist Agent roda sem --compacto: as respostas dele saem mais longas.', comando: undefined, economia: 0 })
      }
      const busca = amb.env.ENABLE_TOOL_SEARCH
      if (r.ia === 'claude' && busca && busca !== 'true' && busca !== '1' && r.itens.some((i) => i.tipo === 'mcp' && i.ligado)) {
        out.push({ ia: r.ia, texto: `ENABLE_TOOL_SEARCH=${busca}: as ferramentas MCP carregam inteiras. Sem essa variável, o Claude Code carrega só os nomes.`, economia: 0 })
      }
    }
    return out.sort((a, b) => b.economia - a.economia)
  }

  const ehFixo = (i: ItemContexto, fixos: ReadonlySet<string>) => fixos.has(i.id) || fixos.has(i.nome) || (i.tipo === 'plugin' && !!i.temHooks)
  const partesComoItens = (i: ItemContexto) => (i.partes || []).map((p) => ({ id: p.id, nome: p.nome, descricao: p.descricao, tags: i.tags }))

  function planoPerfil(nome: string, ia: IA): Mudanca & { perfil: Perfil } {
    const p = perfil(nome)
    const fixos = new Set(configPerfis().fixos)
    const m: Mudanca & { perfil: Perfil } = { ia, perfil: p, ligar: [], guardar: [], fixos: [] }
    for (const i of universo(ia)) {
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
          if (!g) throw new ErroBiblioteca('não está na biblioteca')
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
  const NAO_ACHEI = (alvo: string) => ERRO(`Não achei "${alvo}". Veja os ids com: specialist-agent contexto`)
  const AMBIGUO = (alvo: string, achados: readonly ItemContexto[]) => ERRO(`"${alvo}" é ambíguo: ${achados.map((i) => i.id).sort().join(', ')}`)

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
    if (!parte && !item) return { erro: `Não achei "${id}". Use achar_skills primeiro.` }
    if (item && (item.tipo === 'mcp' || item.tipo === 'plugin') && !parte) {
      return {
        id: item.id,
        nome: item.nome,
        tipo: item.tipo,
        ligado: item.ligado && !item.naBiblioteca,
        ...(item.partes?.length ? { partes: item.partes.map((p) => ({ id: p.id, nome: p.nome, tipo: p.tipo })) } : {}),
        comoLigar: item.naBiblioteca ? `specialist-agent biblioteca devolver ${item.id} (vale na próxima sessão), ou ativar_perfil` : null,
      }
    }
    const arquivo = parte ? parte.parte.arquivo : item!.instrucoes
    const texto = arquivo ? lerTexto(arquivo) : null
    if (texto === null) return { erro: `Não consegui ler as instruções de ${id}.` }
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
      ...((parte ? parte.parte.tipo : item!.tipo) === 'agente' ? { nota: 'Subagent instructions: follow them here, or turn it on with ativar_perfil to use it as a subagent.' } : {}),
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
    restaurar,
    guardar,
    devolver,
    garantirRoteador,
    achar,
    carregar,
    fixar: (ids: readonly string[]) => mudarFixos(ids, true),
    soltar: (ids: readonly string[]) => mudarFixos(ids, false),
    medir,
    argsConector: ARGS_CONECTOR,
  }
}

export type Controlador = ReturnType<typeof criarControlador>
