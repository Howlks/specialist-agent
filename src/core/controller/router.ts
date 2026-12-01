// The router: a small skill (Claude Code, Codex, Cursor) or rule (Cursor) that tells the AI to ask the controller's
// connector only for what the task needs. The description is what always stays in the context: it must be short.

/** The router skill's name. The manager creates its own `specialist-roteador`: this name must differ from it. */
export const ROUTER_NAME = 'specialist-context-router'
/** The MCP connector's name in the AI configurations, and the npm package and command that run it. */
export const SERVER_NAME = 'specialist-context'

/**
 * Names an older build of this controller used, and that the manager still uses for its own router and connector.
 * Items with these names are never stored; entries this controller created with them are replaced (see legacy.ts).
 */
export const LEGACY_ROUTER_NAME = 'specialist-roteador'
export const LEGACY_SERVER_NAME = 'specialist-agent'

export const ROUTER_DESCRIPTION = 'Task needs a skill, agent or tool not loaded (video, web, data, games...)? Call find_skills (specialist-context MCP).'

const BODY = `# Specialist Context: router

The user's skills, agents and MCP servers that are not needed every day stay in the Specialist Context library, out of the context.

1. Before work in a new area, call the MCP tool \`find_skills\` with the task in a few words.
2. If an item fits, call \`load_skill\` with its id and follow the instructions it returns.
3. If the task needs several items of one area, call \`activate_profile\` with the suggested profile: unless the user turned on automatic mode, it changes nothing: it shows what the profile would turn on and the command the user runs in a terminal to apply it. With automatic mode on, it really applies the profile and tells how to undo it (MCP servers come back in a new session).

Skip this for simple questions.
`

/** The router's SKILL.md (Claude Code, Codex and Cursor). */
export const routerSkill = () => `---\nname: ${ROUTER_NAME}\ndescription: ${JSON.stringify(ROUTER_DESCRIPTION)}\n---\n\n${BODY}`

/** Cursor .mdc rule (Apply Intelligently: only the description stays in the context). */
export const routerRule = () => `---\ndescription: ${JSON.stringify(ROUTER_DESCRIPTION)}\nalwaysApply: false\n---\n\n${BODY}`

/** The connector's arguments with the short output. */
export const SERVER_ARGS = ['-y', SERVER_NAME, 'mcp', '--compact']
