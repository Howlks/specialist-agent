// The controller's MCP connector: the AI finds and loads, on demand, only what the task needs (find_skills,
// load_skill) and sees what a profile would turn on (activate_profile). No tool changes the disk, except
// activate_profile with automatic mode turned on by the person.
import type { Ai } from '../../core/controller/types.ts'
import type { Controller } from '../../core/node/controller/controller.ts'
import { openController } from '../controller.ts'
import { CONTROLLER_TOOLS, controllerTools } from './controller-tools.ts'

// No spread copy: the descriptions are getters that read the language on every use.
export const TOOLS = CONTROLLER_TOOLS

type Schema = Record<string, unknown>
// Without the parameter descriptions: the short schema of compact mode.
const withoutDescriptions = (e: unknown): unknown => {
  if (Array.isArray(e)) return e.map(withoutDescriptions)
  if (!e || typeof e !== 'object') return e
  return Object.fromEntries(Object.entries(e as Schema).filter(([k, v]) => !(k === 'description' && typeof v === 'string')).map(([k, v]) => [k, withoutDescriptions(v)]))
}

/** The list that goes in tools/list. In compact mode, short descriptions and none for the parameters (fewer tokens in every conversation). */
export const toolList = (compact = false) => TOOLS.map((x) => ({ name: x.name, description: compact ? x.short : x.description, inputSchema: compact ? withoutDescriptions(x.inputSchema) : x.inputSchema }))

/** Short answer: without empty fields, nulls and tips. */
export function prune(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(prune)
  if (!v || typeof v !== 'object') return v
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === 'tip') continue
    const y = prune(x)
    if (y === null || y === undefined || y === '' || (Array.isArray(y) && !y.length) || (typeof y === 'object' && !Array.isArray(y) && !Object.keys(y as object).length)) continue
    out[k] = y
  }
  return out
}

export interface ToolOptions {
  /** The context controller (in tests, one with the fake home). Created only on first use. */
  controller?: () => Controller
  /** The AI that called (from the MCP initialize); null while the client is unknown. */
  ai?: () => Ai | null
}

type Args = Record<string, unknown>
type Output = Record<string, unknown>
export type Tools = Record<string, (args: Args) => Output | Promise<Output>>

/** Each tool returns an object; the server turns it into JSON text for the agent. */
export function createTools({ controller = openController, ai = () => null }: ToolOptions = {}): Tools {
  let ctl: Controller | null = null
  const getCtl = () => (ctl = ctl || controller())
  return { ...controllerTools(getCtl, ai) }
}
