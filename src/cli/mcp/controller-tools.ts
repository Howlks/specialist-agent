// The context controller's MCP tools: the AI finds and loads, on demand, only what the task needs, and sees what a
// profile would turn on. Local ranking: no network and no model. No tool changes the disk, except activate_profile
// when the person turned on automatic mode (`auto on`): then the confirmation was given in advance.
import { undoCommand } from '../../core/controller/hook.ts'
import type { Ai } from '../../core/controller/types.ts'
import type { ChangeResult, Controller } from '../../core/node/controller/controller.ts'
import { t } from '../../core/texts.ts'
import { MCP_CLIENTS } from '../controller.ts'
import { CLI } from '../ui.ts'

// The descriptions come in the process language (getters: the language is read on every tools/list). Names and fields do not change.
export const CONTROLLER_TOOLS = [
  {
    name: 'find_skills',
    get description() {
      return t().mcp.find.description
    },
    get short() {
      return t().mcp.find.short
    },
    get inputSchema() {
      return { type: 'object', properties: { task: { type: 'string', description: t().mcp.find.task }, limit: { type: 'number', minimum: 1, maximum: 10 } }, required: ['task'] }
    },
  },
  {
    name: 'load_skill',
    get description() {
      return t().mcp.load.description
    },
    get short() {
      return t().mcp.load.short
    },
    get inputSchema() {
      return { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
    },
  },
  {
    name: 'activate_profile',
    get description() {
      return t().mcp.activate.description
    },
    get short() {
      return t().mcp.activate.short
    },
    get inputSchema() {
      return { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }
    },
  },
]

type Args = Record<string, unknown>

/** The MCP client did not identify itself as one of the served ones: nothing is read or changed in any AI. */
const unknownClient = () => t().mcp.unknownClient(MCP_CLIENTS)

/** The connectors the profile keeps only some tools of, and the ones it could not filter, with the reason. */
const toolFilters = (r: ChangeResult) => ({
  filtered: (r.toolFilters?.filtered ?? []).map((x) => ({ connector: x.connector, enabled: x.enabled.length, total: x.total })),
  unfiltered: (r.toolFilters?.whole ?? []).map((x) => ({ connector: x.connector, reason: x.reason, ...(x.estimated ? {} : { tokens: x.tokens }) })),
})

export function controllerTools(ctl: () => Controller, ai: () => Ai | null) {
  return {
    find_skills({ task, limit = 5 }: Args) {
      const text = String(task || '').trim()
      if (!text) return { error: t().mcp.missingTask }
      const who = ai()
      if (!who) return { items: [], profile: null, notice: unknownClient() }
      const r = ctl().find(text, { ai: who, limit: Number(limit) || 5 })
      return {
        items: r.items.map((i) => ({ id: i.id, name: i.name, kind: i.kind, summary: i.summary })),
        profile: r.profile?.id || null,
        tip: r.items.length ? t().mcp.tipWithItems : t().mcp.tipNoItems,
      }
    },
    load_skill({ id }: Args) {
      if (!id) return { error: t().mcp.missingId }
      const who = ai()
      if (!who) return { error: unknownClient() }
      return ctl().load(String(id), { ai: who })
    },
    activate_profile({ name }: Args) {
      if (!name) return { error: t().mcp.missingName }
      const who = ai()
      if (!who) return { error: unknownClient() }
      try {
        // With automatic mode off (the default), it only simulates: the person changes the disk, in the terminal. There
        // is no "confirmed": the AI does not confirm for the person. With it on, the person confirmed in advance.
        const auto = ctl().applyAuto(String(name), who)
        const x = t().mcp.auto
        if (auto.applied) {
          const r = auto.result
          return {
            profile: r.profile,
            applied: true,
            enabled: r.enable.map((i) => i.id),
            stored: r.store.length,
            savings: r.savings,
            ...toolFilters(r),
            restart: r.restartNeeded ? t().mcp.restart : null,
            undo: undoCommand(who),
            notice: x.applied(String(r.profile), undoCommand(who)),
          }
        }
        if (auto.reason === 'failed') return { error: x.failed(auto.error || '') }
        const r = ctl().applyProfile(String(name), who, { simulate: true })
        const notice = auto.reason === 'active' ? x.active(String(r.profile)) : auto.reason === 'cooldown' ? x.cooldown : auto.reason === 'busy' ? x.busy : t().mcp.profileNotice
        return {
          profile: r.profile,
          enabled: r.enable.map((i) => i.id),
          stored: r.store.length,
          savings: r.savings,
          ...toolFilters(r),
          restart: r.restartNeeded ? t().mcp.restart : null,
          // With the AI that asked: without --ai the terminal would apply it to Claude Code.
          command: `${CLI} profile ${r.profile} --ai ${who}`,
          notice,
        }
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) }
      }
    },
  }
}
