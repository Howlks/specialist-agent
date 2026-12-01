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
 * marker) and, when at least one of them is in the manifest, the old connector registrations (the two were always
 * created together). With no own old router recorded, nothing is legacy: the entries belong to the manager.
 */
export function ownLegacyEntries(created: readonly CreatedEntry[]): CreatedEntry[] {
  const routers = created.filter(isOwnLegacyRouter)
  if (!routers.length) return []
  return created.filter((c) => routers.includes(c) || isLegacyServerEntry(c))
}
