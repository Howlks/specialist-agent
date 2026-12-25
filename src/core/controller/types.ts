// Types of the context controller: what each AI loads in every conversation, the library and the profiles.
// Runs in the browser and in Node (no node:* imports). Disk access lives in ../node/controller.

/** The supported AIs. */
export type Ai = 'claude' | 'cursor' | 'codex' | 'antigravity' | 'vscode' | 'gemini-cli' | 'windsurf' | 'opencode'
export const AIS: readonly Ai[] = ['claude', 'cursor', 'codex', 'antigravity', 'vscode', 'gemini-cli', 'windsurf', 'opencode']
export const AI_NAME: Record<Ai, string> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  codex: 'Codex',
  antigravity: 'Antigravity',
  vscode: 'VS Code (Copilot)',
  'gemini-cli': 'Gemini CLI',
  windsurf: 'Windsurf (Devin Desktop)',
  opencode: 'OpenCode',
}

/**
 * Parts of the name an MCP client sends in initialize, and the AI each one means, in the order they are checked.
 * `cursor-vscode` is Cursor, so `cursor` comes before VS Code. Gemini CLI sends `gemini-cli-mcp-client`, VS Code its
 * product name (`Visual Studio Code`) and OpenCode `opencode`; the names of Antigravity, Windsurf and Copilot are not
 * documented, so their product names are looked for.
 */
export const CLIENT_NAMES: readonly (readonly [part: string, ai: Ai])[] = [
  ['claude-code', 'claude'],
  ['cursor', 'cursor'],
  ['codex', 'codex'],
  ['antigravity', 'antigravity'],
  ['gemini-cli', 'gemini-cli'],
  ['opencode', 'opencode'],
  ['windsurf', 'windsurf'],
  ['devin', 'windsurf'],
  ['visual studio code', 'vscode'],
  ['vscode', 'vscode'],
  ['copilot', 'vscode'],
]

/** The AI of an MCP client by the name it sends in initialize; null for no name or an unknown one (never a guess). */
export function aiOfClientName(name: string | undefined): Ai | null {
  const n = String(name || '').toLowerCase()
  return CLIENT_NAMES.find(([part]) => n.includes(part))?.[1] ?? null
}

export type ItemKind = 'skill' | 'agent' | 'command' | 'plugin' | 'mcp' | 'rule' | 'instructions'
export type Scope = 'user' | 'project'

/**
 * The kind as it appears in item ids, library folders and the shared manifest: the kind itself. These words are a
 * contract with the manager's controller, which reads the same files.
 */
export const KIND_SEGMENT: Record<ItemKind, string> = {
  skill: 'skill',
  agent: 'agent',
  command: 'command',
  plugin: 'plugin',
  mcp: 'mcp',
  rule: 'rule',
  instructions: 'instructions',
}

/** The id segment of a project item ("claude:project:skill:x"). Part of the same contract. */
export const PROJECT_SEGMENT = 'project'

/**
 * How to take an item out of the context without deleting anything:
 * - file: moves the file or folder to the library;
 * - json: takes the entry (for example mcpServers.name) out of the file and keeps it in the library;
 * - toml: sets enabled = false in the table (Codex accepts it) and keeps the previous value;
 * - flag: writes false to the key (Claude Code enabledPlugins) and keeps the previous value.
 */
export type Lever =
  | { mode: 'file'; path: string }
  | { mode: 'json'; file: string; key: string[] }
  | { mode: 'toml'; file: string; table: string[] }
  | { mode: 'flag'; file: string; key: string[] }

/** A part of a plugin (skill, agent or command) that can be found and loaded on its own. */
export interface PluginPart {
  id: string
  kind: 'skill' | 'agent' | 'command'
  name: string
  description: string
  file: string
}

export interface ContextItem {
  /** "ai:kind:name" (in the project, "ai:project:kind:name"), with the kind segment of KIND_SEGMENT. */
  id: string
  ai: Ai
  kind: ItemKind
  name: string
  description: string
  scope: Scope
  /** The item's file or folder (or the configuration file, for MCP servers and plugins). */
  path: string
  /** Loads in the context now. */
  enabled: boolean
  /** Tokens that enter every conversation (estimate, ~4 characters per token). 0 when off. */
  tokens: number
  /** What it would cost in every conversation if it were on (equal to tokens when it is on). */
  cost?: number
  /** Tokens with everything loaded (MCP: the full tool schemas). */
  fullTokens?: number
  /** MCP server not measured yet: the cost is an average estimate. */
  estimated?: boolean
  tags: string[]
  /** Can go to the library (user items only; never the router or the connector). */
  manageable: boolean
  /** Why it is not manageable, or why it always stays on. */
  reason?: string
  /** It is in a folder another AI manages: that AI. */
  otherAi?: Ai
  /** Stored in the library. */
  inLibrary?: boolean
  /**
   * Stored: which entry of the library it is (`storedRef`). The id can move to another entry when the library changes
   * (`x` and `x#2`); this cannot. `unstore` takes it as a target.
   */
  storedRef?: string
  lever?: Lever
  /** File with the instructions (SKILL.md, the agent's or command's .md). */
  instructionsFile?: string
  /** Plugin: what comes inside. */
  parts?: PluginPart[]
  /** Plugin with hooks: turning it off would change behavior, so profiles keep it on. */
  hasHooks?: boolean
  /** MCP: tool names, when measured. */
  tools?: string[]
  /** MCP, when measured: the names of the tools that are on (a filter of the AI's own files may turn some off). */
  enabledTools?: string[]
  /** MCP, when measured: what each tool costs in every conversation while it is on. */
  costPerTool?: Record<string, number>
  /** MCP, when measured: only the tool names enter the context (Claude Code's tool search). */
  namesOnly?: boolean
  /** MCP of a project's .mcp.json that Claude Code has not approved yet: it does not load and is not offered. */
  pendingApproval?: boolean
  /** The item's id in a catalog, when recognized. */
  catalogId?: string
  /** The installed commit (40 lowercase hex), when known: a Claude Code plugin's `gitCommitSha`. */
  commit?: string
}

/** An item stored in the library, with the way back. */
export interface StoredItem {
  id: string
  ai: Ai
  kind: ItemKind
  name: string
  description: string
  tags: string[]
  /** What the item costs when on, in every conversation. */
  tokens: number
  /** MCP: the full schemas. */
  fullTokens?: number
  lever: Lever
  /** Where it went in the library (file, folder or the copy of the configuration). */
  storedPath: string | null
  /** toml and flag: the previous value (null = the key did not exist). */
  previous?: unknown
  /** flag: the file, or the parent key (enabledPlugins), did not exist: they go too if they end up empty. */
  newlyCreated?: { file: boolean; parent: boolean }
  instructionsFile?: string
  catalogId?: string
  at: string
}

/** Something the controller created (the router and the connector registration), removed on restore. */
export interface CreatedEntry {
  ai: Ai
  lever: Lever
  /** The content written: it is removed only if it is still the same. */
  value: unknown
  /** The file, or the parent key (mcpServers), did not exist: they go too if they end up empty. */
  newlyCreated?: { file: boolean; parent: boolean }
  /** toml: the spaces and line breaks the file ended with, given back when the table leaves as the last one in it. */
  fileEnd?: string
}

export interface ProfileState {
  active: string
  /** Ids that were in the library before the first profile: restoring goes back to this. */
  before: string[]
  /**
   * The same items by what they are: the entry of the library (`storedRef`) and the place it left. Two entries may have one
   * id. Absent in a state another version wrote: then only `before` tells.
   */
  stored?: StoredBefore[]
  at: string
}

export interface StoredBefore {
  ref: string
  lever: Lever
}

export interface Manifest {
  version: 1
  stored: StoredItem[]
  created: CreatedEntry[]
  profiles: Partial<Record<Ai, ProfileState>>
  /** The key order of the objects connectors left ("file#mcpServers"), so the way back keeps the file the same. */
  keyOrders?: Record<string, string[]>
  /**
   * Entries on disk this code cannot decode (for example a lever mode a later manager version added). They are never
   * used, and a rewrite of the manifest puts them back unchanged, so their records and library copies are not lost.
   */
  opaque?: { stored: unknown[]; created: unknown[] }
}

export interface Profile {
  id: string
  name: string
  description: string
  /** Task words that pull the profile and its items. */
  keywords: string[]
  /** Catalog categories (cats) that belong to the profile. */
  categories: string[]
  /** Catalog ids of the theme's packs. */
  catalogItems: string[]
  /** Ids or names that always / never belong. */
  include: string[]
  exclude: string[]
  /**
   * Connector (its name or id) to the tools the profile keeps on, with the names the connector announces. The connector
   * belongs to the profile (`exclude` wins), and applying it turns the other tools off in the AIs that can do it.
   */
  tools?: Record<string, string[]>
}

/** profiles.json: the person's profiles (over the defaults) and what always stays on. */
export interface ProfilesConfig {
  version: 1
  pinned: string[]
  profiles: Record<string, Partial<Profile>>
  /** The always-on limit per AI, in tokens: a whole number greater than 0. */
  budget?: Partial<Record<Ai, number>>
  /** `false`: the router and the connector are never created, and unchanged ones leave at the next change. Absent: true. */
  router?: boolean
}

/** The id of an item, with the contract segments for the kind and the project scope. */
export const itemId = (ai: Ai, kind: ItemKind, name: string, scope: Scope): string =>
  scope === 'project' ? `${ai}:${PROJECT_SEGMENT}:${KIND_SEGMENT[kind]}:${name}` : `${ai}:${KIND_SEGMENT[kind]}:${name}`
