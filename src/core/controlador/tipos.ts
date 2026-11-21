// Tipos do controlador de contexto: o que cada IA carrega em toda conversa, a biblioteca e os perfis.
// Roda no navegador e no Node (sem node:*). A leitura do disco fica em ../node/controlador.

/** As IAs atendidas. O ChatGPT entra depois, pelo conector MCP remoto, com um adaptador próprio. */
export type IA = 'claude' | 'cursor' | 'codex'
export const IAS: readonly IA[] = ['claude', 'cursor', 'codex']
export const NOME_IA: Record<IA, string> = { claude: 'Claude Code', cursor: 'Cursor', codex: 'Codex' }

export type TipoItem = 'skill' | 'agente' | 'comando' | 'plugin' | 'mcp' | 'regra' | 'instrucoes'
export type Escopo = 'usuario' | 'projeto'

/**
 * Como tirar um item do contexto sem apagar nada:
 * - arquivo: move o arquivo ou a pasta para a biblioteca;
 * - json: tira a entrada (por exemplo mcpServers.nome) do arquivo e guarda na biblioteca;
 * - toml: põe enabled = false na tabela (o Codex aceita) e guarda o valor de antes;
 * - flag: grava false na chave (enabledPlugins do Claude Code) e guarda o valor de antes.
 */
export type Alavanca =
  | { modo: 'arquivo'; caminho: string }
  | { modo: 'json'; arquivo: string; chave: string[] }
  | { modo: 'toml'; arquivo: string; tabela: string[] }
  | { modo: 'flag'; arquivo: string; chave: string[] }

/** Uma parte de um plugin (skill, agente ou comando), que dá para achar e carregar sozinha. */
export interface ParteDoPlugin {
  id: string
  tipo: 'skill' | 'agente' | 'comando'
  nome: string
  descricao: string
  arquivo: string
}

export interface ItemContexto {
  /** "ia:tipo:nome" (no projeto, "ia:projeto:tipo:nome"). */
  id: string
  ia: IA
  tipo: TipoItem
  nome: string
  descricao: string
  escopo: Escopo
  /** O arquivo ou a pasta do item (ou o arquivo de configuração, no caso de MCP e plugin). */
  caminho: string
  /** Carrega no contexto agora. */
  ligado: boolean
  /** Tokens que entram em toda conversa (estimativa, ~4 caracteres por token). 0 quando desligado. */
  tokens: number
  /** Quanto custaria em toda conversa se estivesse ligado (igual a tokens quando está ligado). */
  custo?: number
  /** Tokens com tudo carregado (MCP: os esquemas inteiros das ferramentas). */
  tokensCheio?: number
  /** MCP que ainda não foi medido: o custo é uma estimativa média. */
  estimado?: boolean
  tags: string[]
  /** Pode ir para a biblioteca (só itens do usuário; nunca o roteador nem o conector). */
  gerenciavel: boolean
  /** Por que não é gerenciável, ou por que fica sempre ligado. */
  motivo?: string
  /** Está guardado na biblioteca do Specialist Agent. */
  naBiblioteca?: boolean
  alavanca?: Alavanca
  /** Arquivo com as instruções (SKILL.md, o .md do agente ou do comando). */
  instrucoes?: string
  /** Plugin: o que vem dentro. */
  partes?: ParteDoPlugin[]
  /** Plugin com hooks: desligar mudaria o comportamento, então fica ligado nos perfis. */
  temHooks?: boolean
  /** MCP: nomes das ferramentas, quando medidas. */
  ferramentas?: string[]
  /** Id do item num catálogo, quando reconhecido. */
  catalogo?: string
}

/** Um item guardado na biblioteca, com o caminho de volta. */
export interface Guardado {
  id: string
  ia: IA
  tipo: TipoItem
  nome: string
  descricao: string
  tags: string[]
  /** Quanto o item custa ligado, em toda conversa. */
  tokens: number
  /** MCP: os esquemas inteiros. */
  tokensCheio?: number
  alavanca: Alavanca
  /** Onde ficou na biblioteca (arquivo, pasta ou a cópia da configuração). */
  para: string | null
  /** toml e flag: o valor de antes (null = a chave não existia). */
  anterior?: unknown
  instrucoes?: string
  catalogo?: string
  em: string
}

/** Algo que o Specialist Agent criou (o roteador e o registro do conector) e que sai na restauração. */
export interface Criado {
  ia: IA
  alavanca: Alavanca
  /** O conteúdo gravado: só sai se continuar igual. */
  valor: unknown
  /** O arquivo, ou a chave de cima (mcpServers), não existiam: saem junto se ficarem vazios. */
  novo?: { arquivo: boolean; pai: boolean }
}

export interface EstadoPerfil {
  ativo: string
  /** Ids que estavam na biblioteca antes do primeiro perfil: a restauração volta para isto. */
  antes: string[]
  em: string
}

export interface Manifesto {
  versao: 1
  guardados: Guardado[]
  criados: Criado[]
  perfis: Partial<Record<IA, EstadoPerfil>>
  /** A ordem das chaves dos objetos de onde saíram conectores ("arquivo#mcpServers"), para a volta ficar igual. */
  ordens?: Record<string, string[]>
}

export interface Perfil {
  id: string
  nome: string
  descricao: string
  /** Palavras da tarefa que puxam o perfil e os itens dele. */
  palavras: string[]
  /** Categorias do catálogo (cats) que entram no perfil. */
  categorias: string[]
  /** Ids do catálogo dos packs do tema. */
  itensCatalogo: string[]
  /** Ids ou nomes que entram sempre / nunca. */
  incluir: string[]
  excluir: string[]
}

/** perfis.json: os perfis da pessoa (por cima dos padrões) e o que fica sempre ligado. */
export interface ConfigPerfis {
  versao: 1
  fixos: string[]
  perfis: Record<string, Partial<Perfil>>
}
