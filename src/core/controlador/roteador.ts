// O roteador: uma skill (Claude Code, Codex, Cursor) ou regra (Cursor) pequena que manda a IA pedir ao conector
// do Specialist Agent só o que a tarefa precisa. A descrição é o que fica sempre no contexto: precisa ser curta.

export const NOME_ROTEADOR = 'specialist-roteador'
export const NOME_CONECTOR = 'specialist-agent'

export const DESCRICAO_ROTEADOR = 'Task needs a skill, agent or tool not loaded (video, web, data, games...)? Call achar_skills (specialist-agent MCP).'

const CORPO = `# Specialist Agent: router

The user's skills, agents and MCP servers that are not needed every day stay in the Specialist Agent library, out of the context.

1. Before work in a new area, call the MCP tool \`achar_skills\` with the task in a few words.
2. If an item fits, call \`carregar_skill\` with its id and follow the instructions it returns.
3. If the task needs several items of one area, call \`ativar_perfil\` with the suggested profile: unless the user turned on automatic mode, it changes nothing: it shows what the profile would turn on and the command the user runs in a terminal to apply it. With automatic mode on, it really applies the profile and tells how to undo it (MCP servers come back in a new session).

Skip this for simple questions.
`

/** SKILL.md do roteador (Claude Code, Codex e Cursor). */
export const skillRoteador = () => `---\nname: ${NOME_ROTEADOR}\ndescription: ${JSON.stringify(DESCRICAO_ROTEADOR)}\n---\n\n${CORPO}`

/** Regra .mdc do Cursor (Apply Intelligently: só a descrição fica no contexto). */
export const regraRoteador = () => `---\ndescription: ${JSON.stringify(DESCRICAO_ROTEADOR)}\nalwaysApply: false\n---\n\n${CORPO}`

/** Argumentos do conector com a saída curta. */
export const ARGS_CONECTOR = ['-y', 'specialist-agent', 'mcp', '--compacto']
