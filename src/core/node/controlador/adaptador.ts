// A interface de cada IA (Claude Code, Cursor, Codex) e as leituras que elas dividem: pastas de skills,
// arquivos .md com cabeçalho e conectores MCP em JSON. Um adaptador novo (ChatGPT, pelo conector remoto)
// só precisa listar o que carrega, dizer como desligar cada item e onde mora o roteador.
import { createHash } from 'node:crypto'
import { basename, join, relative } from 'node:path'
import type { OS } from '../../types.ts'
import { descricaoDeConector } from '../../controlador/descricao-mcp.ts'
import { lerCabecalho, primeiraLinha, texto } from '../../controlador/frontmatter.ts'
import { ARGS_CONECTOR, NOME_CONECTOR, NOME_ROTEADOR } from '../../controlador/roteador.ts'
import { MCP_SEM_MEDIDA, custoListagem, custoMcpCheio, custoMcpNomes, estimarTokens, type FerramentaMcp } from '../../controlador/tokens.ts'
import type { Alavanca, Escopo, IA, ItemContexto, TipoItem } from '../../controlador/tipos.ts'
import { existe, lerTexto, listarArquivos, listarPastas } from './arquivos.ts'

export type Env = Record<string, string | undefined>

export interface Ambiente {
  home: string
  /** Pasta do projeto aberto (cwd), ou null. */
  projeto: string | null
  env: Env
  os: OS
}

/** Configuração de um conector MCP, como as IAs guardam. */
export interface ConfigMcp {
  type?: string
  command?: string
  args?: string[]
  url?: string
  env?: Record<string, string>
  alwaysLoad?: boolean
  enabled?: boolean
  [k: string]: unknown
}

/** Ferramentas medidas de cada conector (contexto --medir), pela impressão digital da configuração. */
export type Medidas = Record<string, { ferramentas: FerramentaMcp[]; em: string }>

/** Impressão digital da configuração (comando, argumentos e endereço; nunca as variáveis de ambiente). */
export const digital = (c: ConfigMcp) => createHash('sha256').update(JSON.stringify([c.command || '', c.args || [], c.url || ''])).digest('hex').slice(0, 16)

export interface PlanoRoteador {
  /** Arquivo da skill ou regra do roteador. */
  arquivo: string
  texto: string
  /** A IA já enxerga um roteador (por exemplo, o Cursor lê ~/.claude/skills): não cria outro. */
  jaVisivel: boolean
  /** Registro do conector, se ele ainda não está ligado nesta IA. */
  conector: { alavanca: Alavanca; valor: ConfigMcp } | null
  /** O registro que o Specialist Agent faz hoje nesta IA (no Windows, `cmd /c npx`), esteja o conector ligado ou não. */
  registro: { alavanca: Alavanca; valor: ConfigMcp }
}

/** O comando do conector do Specialist Agent: no Windows os clientes precisam do `cmd /c` para rodar o npx. */
export const comandoDoConector = (os: OS): { command: string; args: string[] } => (os === 'win' ? { command: 'cmd', args: ['/c', 'npx', ...ARGS_CONECTOR] } : { command: 'npx', args: [...ARGS_CONECTOR] })

export interface Adaptador {
  ia: IA
  nome: string
  /** Pasta de configuração da IA (~/.claude, ~/.cursor, ~/.codex). */
  pasta: string
  presente(): boolean
  /** Tudo o que esta IA carrega, ligado ou não. */
  inventario(medidas: Medidas): ItemContexto[]
  /** Conectores MCP do usuário, para medir. */
  conectores(): { nome: string; config: ConfigMcp }[]
  roteador(opcoes?: { projeto?: boolean }): PlanoRoteador
}

export const idItem = (ia: IA, tipo: TipoItem, nome: string, escopo: Escopo) => (escopo === 'projeto' ? `${ia}:projeto:${tipo}:${nome}` : `${ia}:${tipo}:${nome}`)

/** O roteador e o conector do próprio Specialist Agent nunca vão para a biblioteca. */
export const protegido = (tipo: TipoItem, nome: string) =>
  ((tipo === 'skill' || tipo === 'regra') && nome === NOME_ROTEADOR) || (tipo === 'mcp' && nome === NOME_CONECTOR) || (tipo === 'plugin' && nome.split('@')[0] === NOME_CONECTOR)

export interface OpcoesSkills {
  ia: IA
  escopo: Escopo
  /** Pode ir para a biblioteca (pasta que é desta IA). */
  gerenciavel: boolean
  motivo?: string
  /** Custo de cada skill na lista (o Codex mostra também o caminho). */
  custo?: (nome: string, descricao: string, arquivo: string) => number
  /** Skill desligada pela configuração da IA (skillOverrides, skills.config): custo 0 e ligada = false. */
  desligada?: (nome: string, arquivo: string) => boolean
  /** Skill que mostra só o nome (skillOverrides name-only). */
  soNome?: (nome: string) => boolean
}

/** Skills numa pasta: cada subpasta com SKILL.md. */
export function skillsEm(dir: string, op: OpcoesSkills): ItemContexto[] {
  return listarPastas(dir).flatMap((pasta) => {
    const arquivo = join(dir, pasta, 'SKILL.md')
    const t = lerTexto(arquivo)
    if (t === null) return []
    const { campos, corpo } = lerCabecalho(t)
    const nome = texto(campos.name) || pasta
    const descricao = [texto(campos.description) || primeiraLinha(corpo), texto(campos.when_to_use)].filter(Boolean).join(' ')
    const manual = campos['disable-model-invocation'] === true
    const desligada = !!op.desligada?.(nome, arquivo)
    const custo = op.custo ? op.custo(nome, descricao, arquivo) : custoListagem(nome, descricao)
    const ligada = manual ? 0 : op.soNome?.(nome) ? estimarTokens(`- ${nome}`) : custo
    const tokens = desligada ? 0 : ligada
    const prot = protegido('skill', nome)
    return [
      {
        id: idItem(op.ia, 'skill', pasta, op.escopo),
        ia: op.ia,
        tipo: 'skill' as const,
        nome,
        descricao,
        escopo: op.escopo,
        caminho: join(dir, pasta),
        ligado: !desligada,
        tokens,
        custo: ligada,
        tags: [],
        gerenciavel: op.gerenciavel && !prot,
        motivo: prot ? 'roteador do Specialist Agent' : op.motivo,
        alavanca: { modo: 'arquivo' as const, caminho: join(dir, pasta) },
        instrucoes: arquivo,
      },
    ]
  })
}

export interface OpcoesMarkdown {
  ia: IA
  tipo: 'agente' | 'comando' | 'regra'
  escopo: Escopo
  gerenciavel: boolean
  motivo?: string
  ext?: string
  /** Custo e se carrega, a partir do cabeçalho e do corpo. */
  custo?: (nome: string, descricao: string, campos: Record<string, unknown>, corpo: string) => number
}

/** Agentes, comandos e regras: arquivos .md (ou .mdc) com cabeçalho, também em subpastas. */
export function markdownsEm(dir: string, op: OpcoesMarkdown): ItemContexto[] {
  return listarArquivos(dir, op.ext || '.md').flatMap((arquivo) => {
    const t = lerTexto(arquivo)
    if (t === null) return []
    const { campos, corpo } = lerCabecalho(t)
    const rel = relative(dir, arquivo).replace(/\\/g, '/').replace(/\.mdc?$/i, '')
    const nome = op.tipo === 'agente' ? texto(campos.name) || basename(rel) : rel.replace(/\//g, ':')
    const descricao = texto(campos.description) || (op.tipo === 'regra' ? '' : primeiraLinha(corpo))
    const tokens = op.custo ? op.custo(nome, descricao, campos, corpo) : campos['disable-model-invocation'] === true ? 0 : custoListagem(nome, descricao)
    const prot = protegido(op.tipo, nome)
    return [
      {
        id: idItem(op.ia, op.tipo, rel.replace(/\//g, ':'), op.escopo),
        ia: op.ia,
        tipo: op.tipo,
        nome,
        descricao,
        escopo: op.escopo,
        caminho: arquivo,
        ligado: true,
        tokens,
        tags: [],
        gerenciavel: op.gerenciavel && !prot,
        motivo: prot ? 'roteador do Specialist Agent' : op.motivo,
        alavanca: { modo: 'arquivo' as const, caminho: arquivo },
        instrucoes: arquivo,
      },
    ]
  })
}

/** Instruções que carregam inteiras (CLAUDE.md, AGENTS.md). */
export function instrucoesEm(ia: IA, arquivo: string, escopo: Escopo, limite = Infinity): ItemContexto[] {
  const t = lerTexto(arquivo)
  if (t === null || !t.trim()) return []
  return [
    {
      id: idItem(ia, 'instrucoes', basename(arquivo), escopo),
      ia,
      tipo: 'instrucoes',
      nome: basename(arquivo),
      descricao: primeiraLinha(t).slice(0, 120),
      escopo,
      caminho: arquivo,
      ligado: true,
      tokens: estimarTokens(t.slice(0, limite)),
      tags: [],
      gerenciavel: false,
      motivo: 'instruções da pessoa: carregam inteiras, edite o arquivo para encurtar',
    },
  ]
}

export interface OpcoesMcp {
  ia: IA
  escopo: Escopo
  arquivo: string
  gerenciavel: boolean
  motivo?: string
  /** Só os nomes das ferramentas entram no contexto (busca de ferramentas do Claude Code). */
  soNomes?: (nome: string, c: ConfigMcp) => boolean
  desligado?: (nome: string, c: ConfigMcp) => boolean
  alavanca?: (nome: string) => Alavanca
}

/** Um conector MCP com o custo das ferramentas (medido, ou a média quando ainda não foi medido). */
export function itemMcp(nome: string, c: ConfigMcp, op: OpcoesMcp, medidas: Medidas): ItemContexto {
  const medida = medidas[digital(c)]
  const ferramentas = medida?.ferramentas
  const cheio = ferramentas ? custoMcpCheio(ferramentas) : MCP_SEM_MEDIDA.ferramentas * MCP_SEM_MEDIDA.porFerramenta
  const nomes = ferramentas ? custoMcpNomes(nome, ferramentas) : MCP_SEM_MEDIDA.ferramentas * MCP_SEM_MEDIDA.porNome
  const desligado = !!op.desligado?.(nome, c) || c.enabled === false || c.disabled === true
  const prot = protegido('mcp', nome)
  return {
    id: idItem(op.ia, 'mcp', nome, op.escopo),
    ia: op.ia,
    tipo: 'mcp',
    nome,
    // Só o que identifica o conector: argumentos e endereço podem levar segredo.
    descricao: descricaoDeConector(c),
    escopo: op.escopo,
    caminho: op.arquivo,
    ligado: !desligado,
    tokens: desligado ? 0 : op.soNomes?.(nome, c) ? nomes : cheio,
    custo: op.soNomes?.(nome, c) ? nomes : cheio,
    tokensCheio: cheio,
    estimado: !ferramentas,
    ferramentas: ferramentas?.map((f) => f.name),
    tags: [],
    gerenciavel: op.gerenciavel && !prot,
    motivo: prot ? 'conector do Specialist Agent' : op.motivo,
    alavanca: op.alavanca ? op.alavanca(nome) : { modo: 'json', arquivo: op.arquivo, chave: ['mcpServers', nome] },
  }
}

/** Conectores de um arquivo JSON com "mcpServers" (Claude Code e Cursor). */
export function mcpsDeJson(servidores: Record<string, ConfigMcp> | undefined | null, op: OpcoesMcp, medidas: Medidas): ItemContexto[] {
  return Object.entries(servidores || {})
    .filter(([, c]) => c && typeof c === 'object')
    .map(([nome, c]) => itemMcp(nome, c, op, medidas))
}

/** Uma skill do roteador já existe em alguma destas pastas. */
export const roteadorEm = (pastas: readonly string[]) => pastas.some((p) => existe(join(p, NOME_ROTEADOR, 'SKILL.md')))
