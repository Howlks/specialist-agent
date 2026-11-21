// A biblioteca do Specialist Agent (~/.specialist-agent/biblioteca): o que sai do contexto vai para cá, nunca para
// o lixo. O manifesto guarda o caminho de volta de cada item, o que o Specialist Agent criou (roteador e conector)
// e o estado de antes do primeiro perfil, para a restauração.
import { rmdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { descricaoSemSegredo } from '../../controlador/descricao-mcp.ts'
import { NOME_ROTEADOR } from '../../controlador/roteador.ts'
import { acrescentarTabela, definirChave, lerToml, removerTabela, tabelaPorCaminho } from '../../controlador/toml.ts'
import type { Alavanca, Criado, EstadoPerfil, Guardado, IA, ItemContexto, Manifesto } from '../../controlador/tipos.ts'
import { type CopiasDaOperacao, ErroArquivo, caminhoLivre, existe, gravarConfig, gravarJson, gravarTexto, lerConfigJson, lerJson, lerTexto, lerTextoEstrito, mover, nomeSeguro } from './arquivos.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function pegar(o: unknown, chave: readonly string[]): unknown {
  let x = o
  for (const k of chave) x = isObj(x) ? x[k] : undefined
  return x
}

function gravarEm(o: Obj, chave: readonly string[], valor: unknown): void {
  let x = o
  for (const k of chave.slice(0, -1)) {
    if (!isObj(x[k])) x[k] = {}
    x = x[k] as Obj
  }
  x[chave[chave.length - 1]!] = valor
}

/** Põe as chaves na ordem de antes; as que a pessoa criou depois ficam no fim, na ordem em que estão. */
function ordenar(o: unknown, ordem: readonly string[]): void {
  if (!isObj(o)) return
  const pares = [...ordem.filter((k) => k in o).map((k) => [k, o[k]] as const), ...Object.entries(o).filter(([k]) => !ordem.includes(k))]
  for (const k of Object.keys(o)) delete o[k]
  for (const [k, v] of pares) o[k] = v
}

function tirar(o: Obj, chave: readonly string[]): void {
  const pai = pegar(o, chave.slice(0, -1))
  if (isObj(pai)) delete pai[chave[chave.length - 1]!]
}

const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Grava o JSON com o recuo, a quebra de linha e o fim de arquivo que ele já tinha, guardando a cópia .sa-bak. */
function gravarJsonComo(arquivo: string, dados: unknown, copias: CopiasDaOperacao): void {
  const antes = lerTexto(arquivo)
  const eol = antes?.includes('\r\n') ? '\r\n' : '\n'
  const recuo = (antes && /\n([ \t]+)\S/.exec(antes)?.[1]) || '  '
  const fim = antes === null || /\n$/.test(antes) ? eol : ''
  const texto = JSON.stringify(dados, null, recuo)
  gravarConfig(arquivo, (eol === '\r\n' ? texto.replace(/\n/g, '\r\n') : texto) + fim, copias)
}

export class ErroBiblioteca extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ErroBiblioteca'
  }
}

const vazio = (): Manifesto => ({ versao: 1, guardados: [], criados: [], perfis: {} })

export function criarBiblioteca({ raiz, agora = () => new Date() }: { raiz: string; agora?: () => Date }) {
  const pasta = join(raiz, 'biblioteca')
  const arquivo = join(pasta, 'manifesto.json')

  // Uma operação (um comando do terminal, uma chamada do conector, uma tarefa) guarda a cópia .sa-bak de cada
  // arquivo de configuração uma vez, na primeira gravação. Operações dentro de operações contam como uma só.
  let copias: CopiasDaOperacao = new Set()
  let fundo = 0
  function operacao<T>(fn: () => T): T {
    if (fundo === 0) copias = new Set()
    fundo++
    try {
      return fn()
    } finally {
      fundo--
    }
  }

  const normalizar = (m: Partial<Manifesto>): Manifesto => ({
    versao: 1,
    // A descrição de um conector gravada antes com a linha inteira (que podia levar segredo) é trocada na leitura.
    guardados: (Array.isArray(m.guardados) ? m.guardados : []).map((g) => (g.tipo === 'mcp' && typeof g.descricao === 'string' ? { ...g, descricao: descricaoSemSegredo(g.descricao) } : g)),
    criados: Array.isArray(m.criados) ? m.criados : [],
    perfis: isObj(m.perfis) ? m.perfis : {},
    ...(isObj(m.ordens) ? { ordens: m.ordens as Record<string, string[]> } : {}),
  })

  /** Para ler e mostrar: um manifesto que não dá para ler vale vazio. */
  function ler(): Manifesto {
    const m = lerJson<Partial<Manifesto> | null>(arquivo, null)
    return !m || m.versao !== 1 ? vazio() : normalizar(m)
  }

  /** Para mudar: manifesto ilegível ou de outra versão para com o caminho no erro, em vez de ser regravado vazio. */
  function lerEstrito(): Manifesto {
    if (!existe(arquivo)) return vazio()
    const m = lerConfigJson(arquivo)
    if (m.versao !== 1) throw new ErroArquivo(`O manifesto da biblioteca (${arquivo}) é de outra versão. Não mudei nada nele.`)
    return normalizar(m as Partial<Manifesto>)
  }
  // A ordem das chaves de um objeto (mcpServers) antes da primeira saída: a volta deixa o arquivo igual.
  const chaveOrdem = (arq: string, pai: readonly string[]) => `${arq}#${pai.join('.')}`
  const gravar = (m: Manifesto) => gravarJson(arquivo, m)
  const mudar = (fn: (m: Manifesto) => void) => {
    const m = lerEstrito()
    fn(m)
    gravar(m)
  }

  /**
   * Tira o item do contexto. Primeiro anota no manifesto, depois mexe: se parar no meio, o item fica nos dois
   * lugares (a volta avisa que já existe) e nunca some. Se a mudança falhar, a anotação sai.
   */
  function guardar(item: ItemContexto): Guardado {
    const a = item.alavanca
    if (!a || !item.gerenciavel) throw new ErroBiblioteca(`${item.id} não pode ir para a biblioteca${item.motivo ? ` (${item.motivo})` : ''}`)
    let para: string | null = null
    let anterior: unknown
    let instrucoes = item.instrucoes
    let ordem: { chave: string; atual: string[] } | null = null
    let fazer: () => void
    switch (a.modo) {
      case 'arquivo': {
        const destino = caminhoLivre(join(pasta, item.ia, item.tipo, nomeSeguro(basename(a.caminho))))
        para = destino
        if (instrucoes && instrucoes.startsWith(a.caminho)) instrucoes = destino + instrucoes.slice(a.caminho.length)
        fazer = () => mover(a.caminho, destino)
        break
      }
      case 'json': {
        const dados = lerConfigJson(a.arquivo)
        const valor = pegar(dados, a.chave)
        if (valor === undefined) throw new ErroBiblioteca(`não achei ${a.chave.join('.')} em ${a.arquivo}`)
        const destino = caminhoLivre(join(pasta, item.ia, item.tipo, nomeSeguro(item.nome) + '.json'))
        para = destino
        const pai = a.chave.slice(0, -1)
        ordem = { chave: chaveOrdem(a.arquivo, pai), atual: Object.keys((pegar(dados, pai) as Obj) || {}) }
        fazer = () => {
          gravarJson(destino, valor, { modo: 0o600 })
          tirar(dados, a.chave)
          gravarJsonComo(a.arquivo, dados, copias)
        }
        break
      }
      case 'toml': {
        const texto = lerTextoEstrito(a.arquivo) || ''
        const tabela = tabelaPorCaminho(lerToml(texto), a.tabela)
        const novo = tabela ? definirChave(texto, a.tabela, 'enabled', 'false') : null
        if (!tabela || novo === null) throw new ErroBiblioteca(`não achei [${a.tabela.join('.')}] em ${a.arquivo}`)
        anterior = tabela.valores.enabled ?? null
        fazer = () => gravarConfig(a.arquivo, novo, copias)
        break
      }
      case 'flag': {
        const dados = lerConfigJson(a.arquivo)
        anterior = pegar(dados, a.chave) ?? null
        fazer = () => {
          gravarEm(dados, a.chave, false)
          gravarJsonComo(a.arquivo, dados, copias)
        }
        break
      }
    }
    const g: Guardado = {
      id: item.id,
      ia: item.ia,
      tipo: item.tipo,
      nome: item.nome,
      descricao: item.descricao,
      tags: item.tags,
      tokens: item.custo ?? item.tokens,
      ...(item.tokensCheio !== undefined ? { tokensCheio: item.tokensCheio } : {}),
      alavanca: a,
      para,
      ...(anterior !== undefined ? { anterior } : {}),
      ...(instrucoes ? { instrucoes } : {}),
      ...(item.catalogo ? { catalogo: item.catalogo } : {}),
      em: agora().toISOString(),
    }
    const ordensAntes = ler().ordens
    mudar((m) => {
      m.guardados.push(g)
      if (ordem) {
        const antes = m.ordens?.[ordem.chave]
        m.ordens = { ...m.ordens, [ordem.chave]: antes ? [...antes, ...ordem.atual.filter((x) => !antes.includes(x))] : ordem.atual }
      }
    })
    try {
      fazer()
    } catch (e) {
      mudar((m) => {
        m.guardados = m.guardados.filter((x) => x !== g && !(x.id === g.id && x.em === g.em && x.para === g.para))
        if (ordensAntes) m.ordens = ordensAntes
        else delete m.ordens
      })
      throw e
    }
    return g
  }

  /** Devolve o item ao lugar de antes. Se a pessoa pôs outro no lugar, não sobrescreve: avisa. */
  function devolver(g: Guardado): void {
    const a = g.alavanca
    lerEstrito()
    switch (a.modo) {
      case 'arquivo':
        if (existe(a.caminho)) throw new ErroBiblioteca(`já existe outro em ${a.caminho}; o guardado continua em ${g.para}`)
        if (!g.para || !existe(g.para)) throw new ErroBiblioteca(`sumiu da biblioteca: ${g.para}`)
        mover(g.para, a.caminho)
        break
      case 'json': {
        const dados = lerConfigJson(a.arquivo)
        if (pegar(dados, a.chave) !== undefined) throw new ErroBiblioteca(`já existe ${a.chave.join('.')} em ${a.arquivo}; o guardado continua em ${g.para}`)
        const valor = g.para ? lerJson<unknown>(g.para, undefined) : undefined
        if (valor === undefined) throw new ErroBiblioteca(`sumiu da biblioteca: ${g.para}`)
        gravarEm(dados, a.chave, valor)
        const ordem = ler().ordens?.[chaveOrdem(a.arquivo, a.chave.slice(0, -1))]
        if (ordem) ordenar(pegar(dados, a.chave.slice(0, -1)), ordem)
        gravarJsonComo(a.arquivo, dados, copias)
        // A cópia é do próprio Specialist Agent: depois de devolver, sai.
        rmSync(g.para!, { force: true })
        break
      }
      case 'toml': {
        const texto = lerTextoEstrito(a.arquivo)
        const anterior = g.anterior === null || g.anterior === undefined ? null : String(g.anterior)
        const novo = texto === null ? null : definirChave(texto, a.tabela, 'enabled', anterior)
        // Se a pessoa tirou o conector do arquivo nesse meio tempo, não há o que devolver.
        if (novo !== null) gravarConfig(a.arquivo, novo, copias)
        break
      }
      case 'flag': {
        const dados = lerConfigJson(a.arquivo)
        if (g.anterior === null || g.anterior === undefined) tirar(dados, a.chave)
        else gravarEm(dados, a.chave, g.anterior)
        gravarJsonComo(a.arquivo, dados, copias)
        break
      }
    }
    mudar((m) => {
      m.guardados = m.guardados.filter((x) => !(x.id === g.id && x.ia === g.ia && x.em === g.em))
      // Sem mais nada guardado daquele objeto, a ordem anotada sai.
      if (a.modo === 'json' && m.ordens) {
        const k = chaveOrdem(a.arquivo, a.chave.slice(0, -1))
        if (!m.guardados.some((x) => x.alavanca.modo === 'json' && chaveOrdem(x.alavanca.arquivo, x.alavanca.chave.slice(0, -1)) === k)) delete m.ordens[k]
        if (!Object.keys(m.ordens).length) delete m.ordens
      }
    })
  }

  /** Cria o roteador ou o registro do conector, se ainda não existe. Devolve false quando já existia. */
  function criar(c: Criado): boolean {
    const a = c.alavanca
    const registro: Criado = { ...c }
    lerEstrito()
    switch (a.modo) {
      case 'arquivo':
        if (existe(a.caminho)) return false
        gravarTexto(a.caminho, String(c.valor))
        break
      case 'json': {
        const dados = lerConfigJson(a.arquivo)
        if (pegar(dados, a.chave) !== undefined) return false
        registro.novo = { arquivo: !existe(a.arquivo), pai: pegar(dados, a.chave.slice(0, -1)) === undefined }
        gravarEm(dados, a.chave, c.valor)
        gravarJsonComo(a.arquivo, dados, copias)
        break
      }
      case 'toml': {
        const texto = lerTextoEstrito(a.arquivo)
        if (tabelaPorCaminho(lerToml(texto || ''), a.tabela)) return false
        registro.novo = { arquivo: texto === null, pai: false }
        gravarConfig(a.arquivo, acrescentarTabela(texto || '', a.tabela, c.valor as Record<string, string | string[]>), copias)
        break
      }
      default:
        return false
    }
    mudar((m) => m.criados.push(registro))
    return true
  }

  /**
   * Põe o registro do conector no formato de hoje (no Windows, `cmd /c npx`), mas só se o que está no arquivo ainda é
   * exatamente o que o Specialist Agent criou. Registro da pessoa, ou que ela mexeu depois, fica como está.
   */
  function atualizarConector(ia: IA, registro: { alavanca: Alavanca; valor: Record<string, unknown> }): boolean {
    const m = lerEstrito()
    const a = registro.alavanca
    const c = m.criados.find((x) => x.ia === ia && x.alavanca.modo === a.modo && ('chave' in a ? 'chave' in x.alavanca && igual(x.alavanca.chave, a.chave) && x.alavanca.arquivo === a.arquivo : 'tabela' in a && 'tabela' in x.alavanca && igual(x.alavanca.tabela, a.tabela) && x.alavanca.arquivo === a.arquivo))
    if (!c || igual(c.valor, registro.valor)) return false
    if (a.modo === 'json') {
      const dados = lerConfigJson(a.arquivo)
      if (!igual(pegar(dados, a.chave), c.valor)) return false
      gravarEm(dados, a.chave, registro.valor)
      gravarJsonComo(a.arquivo, dados, copias)
    } else if (a.modo === 'toml') {
      const texto = lerTextoEstrito(a.arquivo)
      const t = texto === null ? undefined : tabelaPorCaminho(lerToml(texto), a.tabela)
      const antes = c.valor as Obj
      if (!t || texto === null || !igual(t.valores.command, antes.command) || !igual(t.valores.args, antes.args)) return false
      const lista = JSON.stringify(registro.valor.args).replace(/","/g, '", "')
      const novo = definirChave(definirChave(texto, a.tabela, 'command', JSON.stringify(registro.valor.command)) ?? texto, a.tabela, 'args', lista)
      if (novo === null) return false
      gravarConfig(a.arquivo, novo, copias)
    } else return false
    mudar((mm) => {
      const x = mm.criados.find((y) => y.ia === ia && igual(y.alavanca, c.alavanca))
      if (x) x.valor = registro.valor
    })
    return true
  }

  /** Confere que dá para ler cada arquivo que o agente criou nesta IA. Um que não lê lança o erro, sem mudar nada. */
  function conferirCriados(ia: IA): void {
    for (const c of lerEstrito().criados.filter((x) => x.ia === ia)) {
      if (c.alavanca.modo === 'json' || c.alavanca.modo === 'flag') lerConfigJson(c.alavanca.arquivo)
      else if (c.alavanca.modo === 'toml') lerTextoEstrito(c.alavanca.arquivo)
    }
  }

  /** Tira o que o Specialist Agent criou para esta IA. O que a pessoa mudou depois fica. */
  function removerCriados(ia: IA): { removidos: string[]; mantidos: string[] } {
    const removidos: string[] = []
    const mantidos: string[] = []
    const onde = (a: Alavanca) => (a.modo === 'arquivo' ? a.caminho : `${a.arquivo} (${'chave' in a ? a.chave.join('.') : a.tabela.join('.')})`)
    conferirCriados(ia)
    const meus = lerEstrito().criados.filter((x) => x.ia === ia)
    for (const c of meus) {
      const a = c.alavanca
      let saiu = false
      if (a.modo === 'arquivo') {
        if (lerTexto(a.caminho) === String(c.valor)) {
          rmSync(a.caminho, { force: true })
          if (basename(dirname(a.caminho)) === NOME_ROTEADOR) {
            try {
              rmdirSync(dirname(a.caminho))
            } catch {
              // a pasta tem outros arquivos da pessoa: fica
            }
          }
          saiu = true
        }
      } else if (a.modo === 'json') {
        const dados = lerConfigJson(a.arquivo)
        if (igual(pegar(dados, a.chave), c.valor)) {
          tirar(dados, a.chave)
          const pai = a.chave.slice(0, -1)
          if (c.novo?.pai && pai.length && !Object.keys((pegar(dados, pai) as Obj) || {}).length) tirar(dados, pai)
          if (c.novo?.arquivo && !Object.keys(dados).length) rmSync(a.arquivo, { force: true })
          else gravarJsonComo(a.arquivo, dados, copias)
          saiu = true
        }
      } else if (a.modo === 'toml') {
        const texto = lerTextoEstrito(a.arquivo) || ''
        const t = tabelaPorCaminho(lerToml(texto), a.tabela)
        const novo = t && t.valores.command === (c.valor as Obj).command ? removerTabela(texto, a.tabela) : null
        if (novo !== null) {
          if (c.novo?.arquivo && !novo.trim()) rmSync(a.arquivo, { force: true })
          else gravarConfig(a.arquivo, novo, copias)
          saiu = true
        }
      }
      ;(saiu ? removidos : mantidos).push(onde(a))
    }
    mudar((m) => (m.criados = m.criados.filter((x) => x.ia !== ia)))
    return { removidos, mantidos }
  }

  function definirPerfil(ia: IA, estado: EstadoPerfil | null): void {
    mudar((m) => {
      if (estado) m.perfis[ia] = estado
      else delete m.perfis[ia]
    })
  }

  function atualizarAntes(ia: IA, id: string, entra: boolean): void {
    mudar((m) => {
      const e = m.perfis[ia]
      if (!e) return
      e.antes = entra ? [...new Set([...e.antes, id])] : e.antes.filter((x) => x !== id)
    })
  }

  return {
    pasta,
    arquivo,
    ler,
    /** Confere que o manifesto dá para ler e mudar; senão para com o caminho no erro. */
    conferir: () => void lerEstrito(),
    operacao,
    guardar: (item: ItemContexto) => operacao(() => guardar(item)),
    devolver: (g: Guardado) => operacao(() => devolver(g)),
    criar: (c: Criado) => operacao(() => criar(c)),
    conferirCriados: (ia: IA) => operacao(() => conferirCriados(ia)),
    removerCriados: (ia: IA) => operacao(() => removerCriados(ia)),
    atualizarConector: (ia: IA, registro: { alavanca: Alavanca; valor: Record<string, unknown> }) => operacao(() => atualizarConector(ia, registro)),
    definirPerfil,
    atualizarAntes,
  }
}

export type Biblioteca = ReturnType<typeof criarBiblioteca>
