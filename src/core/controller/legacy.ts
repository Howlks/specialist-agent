// What an older build of this controller created under the old names (`specialist-roteador`, `specialist-agent`),
// and how to tell it apart from what the manager's controller creates under the same names in the same manifest.
// Pure rules: nothing here touches the disk.
import { LEGACY_ROUTER_NAME, LEGACY_SERVER_NAME } from './router.ts'
import type { CreatedEntry } from './types.ts'

/**
 * The marker of this controller's own old router: a sentence about automatic mode that only this controller ever
 * wrote (the manager's router has no automatic mode). A legacy router without it was made by the manager and stays.
 */
export const LEGACY_ROUTER_MARKER = 'With automatic mode on, it really applies the profile'

const baseName = (p: string) => p.split(/[\\/]/).pop() || ''
const folderName = (p: string) => baseName(p.replace(/[\\/][^\\/]*$/, ''))

/** A created entry that is a router under the old name (a SKILL.md in its folder, or the Cursor .mdc rule). */
export function isLegacyRouterEntry(c: CreatedEntry): boolean {
  if (c.lever.mode !== 'file') return false
  const p = c.lever.path
  return (baseName(p) === 'SKILL.md' && folderName(p) === LEGACY_ROUTER_NAME) || baseName(p) === `${LEGACY_ROUTER_NAME}.mdc`
}

/** A created entry that registers the connector under the old name (mcpServers.<name> or [mcp_servers.<name>]). */
export function isLegacyServerEntry(c: CreatedEntry): boolean {
  const l = c.lever
  if (l.mode === 'json') return l.key.length === 2 && l.key[0] === 'mcpServers' && l.key[1] === LEGACY_SERVER_NAME
  if (l.mode === 'toml') return l.table.length === 2 && l.table[0] === 'mcp_servers' && l.table[1] === LEGACY_SERVER_NAME
  return false
}

/** This controller's old router, by the marker in the recorded content. */
export const isOwnLegacyRouter = (c: CreatedEntry): boolean => isLegacyRouterEntry(c) && String(c.value).includes(LEGACY_ROUTER_MARKER)

/**
 * The created entries, among all of them, that an older build of this controller made: its old routers (by the
 * marker) and the old connector registrations that go with them. Both controllers append to `criados` and create the
 * router before the connector, so a connector entry is this controller's only when it comes after one of its marked
 * routers and either:
 * - its AI has that marked router of its own; or
 * - its AI has no old router entry at all (the old build skipped the router because a marked router in a folder the
 *   AI also reads was already visible) and the manager has no old router recorded anywhere (otherwise the manager's
 *   router could have made it visible, and the entry may be the manager's).
 * With no own old router recorded, nothing is legacy: the entries belong to the manager. Known limit: when the
 * manager's router was itself made visible by this controller's marked router, the manager's connector entry for that
 * AI looks exactly like this controller's and goes too (that router goes anyway, so the manager recreates both).
 */
export function ownLegacyEntries(created: readonly CreatedEntry[]): CreatedEntry[] {
  const firstMarked = created.findIndex(isOwnLegacyRouter)
  if (firstMarked < 0) return []
  const managerRouter = created.some((c) => isLegacyRouterEntry(c) && !isOwnLegacyRouter(c))
  const markedBefore = (ai: string, i: number) => created.slice(0, i).some((c) => c.ai === ai && isOwnLegacyRouter(c))
  const hasRouter = (ai: string) => created.some((c) => c.ai === ai && isLegacyRouterEntry(c))
  return created.filter((c, i) => {
    if (isOwnLegacyRouter(c)) return true
    if (!isLegacyServerEntry(c) || i < firstMarked) return false
    return markedBefore(c.ai, i) || (!hasRouter(c.ai) && !managerRouter)
  })
}
