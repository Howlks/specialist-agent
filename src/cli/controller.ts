// The context controller in the terminal and in the MCP connector: the user's home folder and the open project.
import { homedir } from 'node:os'
import { createController, type Controller } from '../core/node/controller/controller.ts'
import { AIS, AI_NAME, type Ai, aiOfClientName } from '../core/controller/types.ts'
import type { Catalog } from '../core/types.ts'
import { t } from '../core/texts.ts'
import { UsageError } from './args.ts'
import { CLI } from './ui.ts'

/**
 * No catalog is bundled for now: profiles use only keywords and categories, and installed items are not recognized
 * by name.
 */
const CATALOG: Catalog | null = null

export function openController(): Controller {
  return createController({ home: homedir(), project: process.cwd(), catalog: CATALOG, cli: CLI })
}

/** --ai: an id of `AIS`, or all. */
export function parseAi(value: string | undefined): Ai | 'all' | undefined {
  if (value === undefined) return undefined
  const v = value.toLowerCase().replace(/^claude-?code$/, 'claude')
  if (v === 'all') return 'all'
  if ((AIS as readonly string[]).includes(v)) return v as Ai
  throw new UsageError(t().unknownAi(value))
}

/** The MCP clients the controller serves, by the name they send in initialize. */
export const MCP_CLIENTS = AIS.map((ai) => `${ai === 'claude' ? 'claude-code' : ai} (${AI_NAME[ai]})`).join(', ')

/**
 * The AI of an MCP client, only by the name it sends in initialize (claude-code, cursor-vscode, codex-mcp-client).
 * Without initialize, or with another name, returns null: the controller does not guess the AI and changes no disk.
 */
export function aiOfClient(name: string | undefined): Ai | null {
  return aiOfClientName(name)
}
