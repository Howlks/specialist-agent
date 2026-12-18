// The security report (the manager's `report` command, spec planned/security-report.md): the installed items in three
// lists (from the catalog, at risk, outside the catalog), the risk signals of the configuration, and the Claude Code
// hooks and permission rules, in text, Markdown or JSON. It never carries a secret value, a file's content, a project's
// name or the home folder spelled out. Pure: also runs in a browser.
import type { Catalog } from '../types.ts'
import { AI_NAME, type Ai, type ContextItem, type ItemKind, type Scope } from './types.ts'
import { type Seal, catalogLookup, itemSeal } from './share.ts'
import { type HookSource, type HooksAndPermissions, type PermissionList, type SettingsSource, hookTarget, isBroadAllow } from './hooks-and-permissions.ts'
import { isPlainSecretEntry, maskSecrets } from './secrets.ts'
import { splitCommand } from './mcp-description.ts'
import { MANAGER_ROUTER_NAME, MANAGER_SERVER_NAME, ROUTER_NAME, SERVER_NAME } from './router.ts'
import { t } from '../texts.ts'

/** An MCP server as an AI keeps it, with the file it is written in. */
export interface ReportServer {
  ai: Ai
  name: string
  /** The configuration file (for a plugin's server, the plugin folder). */
  file?: string
  /** The Claude Code plugin that declares it. */
  plugin?: string
  config: { command?: unknown; args?: unknown; url?: unknown; env?: unknown; headers?: unknown; [k: string]: unknown }
}

export interface SecurityReportInput {
  /** The report's date (YYYY-MM-DD). */
  date: string
  /** The Specialist Agent version. */
  version: string
  /** The loaded catalog's date, or null without one. */
  catalogDate: string | null
  catalog: Catalog | null | undefined
  /** The installed items of the AIs read (the controller's inventory). */
  items: readonly ContextItem[]
  /** The MCP servers the AIs see, on or not. */
  servers: readonly ReportServer[]
  /** Claude Code's hooks and permission rules (null: Claude Code not read). */
  hooks?: HooksAndPermissions | null
  /** The home folder: a path under it comes out with `~`. */
  home: string
  /** Project folders: a path in one comes out as `<project>` (numbered when more than one). */
  projects?: readonly string[]
}

export interface ReportItem {
  ai: Ai
  kind: ItemKind
  name: string
  scope: Scope
  /** The catalog id, for an item from the catalog. */
  catalogId?: string
  /** The effective seal (`none` outside the catalog). */
  seal: Seal
  /** `security.checkedAt`, when the catalog gives it. */
  checkedAt?: string
  /** How many findings (`security.findings`) per level. */
  findings: Record<string, number>
}

export type SignalKind = 'secret' | 'http' | 'unpinned' | 'bypass'
export const SIGNAL_KINDS: readonly SignalKind[] = ['secret', 'http', 'unpinned', 'bypass']

/** A risk signal of the configuration: where it is, never the value. */
export interface ReportSignal {
  kind: SignalKind
  ai: Ai
  file: string
  /** The server's name, or `hook <event>`, or `permissions.defaultMode`. */
  item: string
  /** A hook's signal: its event (the text and Markdown formats name the hook in the person's language). */
  event?: string
  /** The field that has it (`env.API_KEY`, `args`, `url`, `command`, `headers.Authorization`) or the package. */
  field?: string
}

export interface ReportHook {
  event: string
  source: HookSource
  /** The executable of a command, the origin of an address, the server and tool of an mcp_tool, the type otherwise. */
  target: string
  enabled: boolean
  file: string
  matcher?: string
  /** What turns it off (a plugin, skill or subagent). */
  item?: string
  /** Its output enters the conversation. */
  addsToContext: boolean
}

export interface ReportPermission {
  list: PermissionList
  source: SettingsSource
  rule: string
  file: string
  /** An allow rule that allows everything of a tool that runs, writes or fetches. */
  broad: boolean
}

export interface SecurityReport {
  date: string
  version: string
  catalogDate: string | null
  fromCatalog: ReportItem[]
  atRisk: ReportItem[]
  outside: ReportItem[]
  signals: ReportSignal[]
  hooks: ReportHook[]
  permissions: ReportPermission[]
  /** The settings files with `permissions.defaultMode` set to `bypassPermissions`. */
  bypass: { source: SettingsSource; file: string }[]
  /** Settings or hook files that could not be read. */
  unreadable: { file: string; error: string }[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Replaces the home folder with `~` and each project folder with `<project>` (`<project 1>`, `<project 2>` when there
 * is more than one) wherever they appear, with either slash and in any letter case; a Windows folder also in its
 * POSIX forms (`/c/Users/ana`, `//c/Users/ana`, `/mnt/c/Users/ana`). The longest folder goes first.
 */
export function pathMasker(home: string, projects: readonly string[] = []): (s: string) => string {
  const word = t().report.project
  const uniq = [...new Set(projects.filter(Boolean))]
  const targets = [...uniq.map((p, i) => ({ path: p, label: uniq.length > 1 ? `<${word} ${i + 1}>` : `<${word}>` })), ...(home ? [{ path: home, label: '~' }] : [])]
    .map((x) => ({ ...x, path: x.path.replace(/[\\/]+$/, '') }))
    .filter((x) => x.path.length > 1)
    .sort((a, b) => b.path.length - a.path.length)
  const rules = targets.map(({ path, label }) => {
    const variants = [path, path.replace(/\\/g, '/'), path.replace(/\//g, '\\'), path.replace(/\\/g, '\\\\')]
    // A Windows folder in POSIX form: Git Bash and MSYS (`/c/Users/ana`), Claude Code's absolute rules (`//c/Users/ana`)
    // and WSL (`/mnt/c/Users/ana`). The longer forms go first.
    const drive = /^([a-z]):[\\/](.*)$/i.exec(path)
    if (drive) {
      const rest = drive[2]!.replace(/\\/g, '/')
      variants.unshift(`/mnt/${drive[1]}/${rest}`, `//${drive[1]}/${rest}`, `/${drive[1]}/${rest}`)
    }
    const unique = [...new Set(variants)].sort((a, b) => b.length - a.length)
    return { re: new RegExp(`(?:${unique.map(escapeRegex).join('|')})(?=$|[\\\\/"'\`\\s:;,)\\]}>])`, 'gi'), label }
  })
  return (s) => rules.reduce((acc, r) => acc.replace(r.re, () => r.label), String(s ?? ''))
}

/** The controller's own router and connector (and the manager's): left out of the lists and the signals. */
const isOwn = (kind: ItemKind, name: string) =>
  ((kind === 'skill' || kind === 'rule') && (name === ROUTER_NAME || name === MANAGER_ROUTER_NAME)) || ((kind === 'mcp' || kind === 'plugin') && [SERVER_NAME, MANAGER_SERVER_NAME].includes(name.split('@')[0]!))

/** Findings per level from `security.findings`: a list of findings with `level`, or counts by level. */
function findingCounts(findings: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (Array.isArray(findings)) {
    for (const a of findings) {
      const level = isObj(a) && typeof a.level === 'string' ? a.level : 'info'
      out[level] = (out[level] || 0) + 1
    }
  } else if (isObj(findings)) {
    for (const [k, v] of Object.entries(findings)) if (typeof v === 'number' && v > 0) out[k] = v
  }
  return out
}

const programName = (exe: string) => (exe.split(/[\\/]/).pop() || '').toLowerCase().replace(/\.(exe|cmd|bat)$/, '')

/** The package an `npx`, `uvx`, `bunx` or `pnpm dlx` server runs (also through `cmd /c`), or null. */
export function launchedPackage(command: unknown, args: unknown): string | null {
  const list = Array.isArray(args) ? args.map(String) : []
  const split = list.length ? { exe: String(command ?? '').trim().replace(/^(["'])(.*)\1$/, '$2'), args: list } : splitCommand(String(command ?? ''))
  const name = programName(split.exe)
  let rest = split.args
  if (name === 'cmd' && String(rest[0] || '').toLowerCase() === '/c' && rest[1]) return launchedPackage(rest[1], rest.slice(2))
  if (name === 'pnpm' && rest[0] === 'dlx') rest = rest.slice(1)
  else if (!['npx', 'uvx', 'bunx'].includes(name)) return null
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    const withValue = /^(--package|--from)=(.+)$/.exec(a)
    if (withValue) return withValue[2]!
    if (a === '-p' || a === '--package' || a === '--from') return rest[i + 1] ?? null
    if (a.startsWith('-')) continue
    return a
  }
  return null
}

/**
 * A registry package with no version, or `@latest`. A path, an address or a `git:`-like source is not a registry
 * package; `pkg==1.0` (Python) and `pkg@1.0` count as pinned.
 */
export function isUnpinned(pkg: string): boolean {
  const p = pkg.trim()
  if (!p || /^(?:\.|\/|~|[a-z]:[\\/])/i.test(p) || /^[a-z][\w+.-]*:/i.test(p)) return false
  if (/==\s*\S/.test(p)) return false
  const body = p.startsWith('@') ? p.slice(1) : p
  const at = body.lastIndexOf('@')
  const version = at > 0 ? body.slice(at + 1) : ''
  return !version || version.toLowerCase() === 'latest'
}

/** The fields of a server's configuration that carry a secret in plain text. */
function secretFields(c: ReportServer['config']): string[] {
  const out: string[] = []
  const shows = (v: unknown) => typeof v === 'string' && maskSecrets(v) !== v
  if (shows(c.command)) out.push('command')
  if (Array.isArray(c.args) && c.args.some((a) => shows(String(a)))) out.push('args')
  if (shows(c.url)) out.push('url')
  for (const key of ['env', 'headers'] as const) {
    const map = c[key]
    if (isObj(map)) for (const [k, v] of Object.entries(map)) if (isPlainSecretEntry(k, v)) out.push(`${key}.${k}`)
  }
  return out
}

/** The report from what the controller reads. */
export function buildSecurityReport(input: SecurityReportInput): SecurityReport {
  const paths = pathMasker(input.home, input.projects)
  const clean = (s: string) => paths(maskSecrets(s))
  // A file under the home or a project folder reads the same on every system: `~/.claude/settings.json`.
  const cleanFile = (s: string) => {
    const c = clean(s)
    return /^(~|<[^>]+>)[\\/]/.test(c) ? c.replace(/\\/g, '/') : c
  }
  const find = catalogLookup(input.catalog)

  const fromCatalog: ReportItem[] = []
  const outside: ReportItem[] = []
  for (const i of input.items) {
    if (i.kind === 'instructions' || isOwn(i.kind, i.name)) continue
    const m = i.catalogId ? find(i.catalogId) : undefined
    const base = { ai: i.ai, kind: i.kind, name: clean(i.name), scope: i.scope }
    if (!m) {
      outside.push({ ...base, seal: 'none', findings: {} })
      continue
    }
    const security = isObj(m.security) ? m.security : {}
    fromCatalog.push({
      ...base,
      catalogId: m.id,
      seal: itemSeal(m),
      ...(typeof security.checkedAt === 'string' ? { checkedAt: security.checkedAt } : {}),
      findings: findingCounts(security.findings),
    })
  }

  const signals: ReportSignal[] = []
  for (const s of input.servers) {
    if (isOwn('mcp', s.name)) continue
    const c = isObj(s.config) ? s.config : {}
    const file = cleanFile(s.file || '')
    const item = clean(s.plugin ? `${s.plugin} › ${s.name}` : s.name)
    for (const field of secretFields(c)) signals.push({ kind: 'secret', ai: s.ai, file, item, field })
    if (typeof c.url === 'string' && /^\s*http:\/\//i.test(c.url)) signals.push({ kind: 'http', ai: s.ai, file, item })
    const pkg = launchedPackage(c.command, c.args)
    if (pkg && isUnpinned(pkg)) signals.push({ kind: 'unpinned', ai: s.ai, file, item, field: clean(pkg) })
  }

  const hp = input.hooks
  const hooks: ReportHook[] = []
  const permissions: ReportPermission[] = []
  const bypass: SecurityReport['bypass'] = []
  if (hp) {
    for (const h of hp.hooks) {
      hooks.push({
        event: h.event,
        source: h.source,
        target: clean(hookTarget(h.run)),
        enabled: h.enabled,
        file: cleanFile(h.file),
        ...(h.matcher !== undefined ? { matcher: clean(h.matcher) } : {}),
        ...(h.item ? { item: clean(h.item) } : {}),
        addsToContext: h.addsToContext,
      })
      if (h.plainSecret) signals.push({ kind: 'secret', ai: 'claude', file: cleanFile(h.file), item: `hook ${h.event}`, event: h.event, field: h.run.type === 'http' ? 'url' : 'command' })
    }
    for (const p of hp.permissions) permissions.push({ list: p.list, source: p.source, rule: clean(p.rule), file: cleanFile(p.file), broad: p.list === 'allow' && isBroadAllow(p.rule) })
    for (const m of hp.modes) {
      if (m.mode !== 'bypassPermissions') continue
      bypass.push({ source: m.source, file: cleanFile(m.file) })
      signals.push({ kind: 'bypass', ai: 'claude', file: cleanFile(m.file), item: 'permissions.defaultMode' })
    }
  }

  return {
    date: input.date,
    version: input.version,
    catalogDate: input.catalogDate,
    fromCatalog,
    atRisk: fromCatalog.filter((i) => i.seal === 'risk'),
    outside,
    signals,
    hooks,
    permissions,
    bypass,
    unreadable: (hp?.unreadable || []).map((u) => ({ file: cleanFile(u.file), error: clean(u.error) })),
  }
}

/** 2 with an item at risk or a plain-text secret; otherwise 0. */
export const reportExitCode = (r: Pick<SecurityReport, 'atRisk' | 'signals'>): 0 | 2 => (r.atRisk.length || r.signals.some((s) => s.kind === 'secret') ? 2 : 0)

/** The report as JSON text, with English keys. */
export const securityReportJson = (r: SecurityReport): string => JSON.stringify(r, null, 2) + '\n'

// --- text and Markdown

interface Line {
  /** Plain words. */
  words: string[]
  /** Paths, rules and commands: in code spans in Markdown. */
  code?: string[]
}

function sections(r: SecurityReport): { title: string; lines: Line[] }[] {
  const tx = t().report
  const findings = (f: Record<string, number>) => {
    const parts = Object.entries(f).map(([level, n]) => `${n} ${tx.level(level)}`)
    return parts.length ? tx.findings(parts.join(', ')) : tx.noFindings
  }
  const item = (i: ReportItem): Line => ({
    words: [AI_NAME[i.ai], t().kind[i.kind] || i.kind, i.name, ...(i.scope === 'project' ? [tx.inProject] : []), tx.seal[i.seal], ...(i.checkedAt ? [tx.checkedAt(i.checkedAt)] : []), findings(i.findings)],
  })
  const signal = (s: ReportSignal): Line => ({ words: [tx.signal[s.kind], AI_NAME[s.ai], s.event !== undefined ? tx.hook(s.event) : s.item, ...(s.field ? [s.field] : [])], code: s.file ? [s.file] : [] })
  const hook = (h: ReportHook): Line => ({
    words: [h.event, ...(h.matcher ? [tx.matcher(h.matcher)] : []), tx.source[h.source], h.enabled ? tx.on : tx.off, ...(h.item ? [tx.goesOffWith(h.item)] : []), ...(h.addsToContext ? [tx.addsToContext] : [])],
    code: [h.target, h.file],
  })
  const permission = (p: ReportPermission): Line => ({ words: [tx.list[p.list], tx.source[p.source], ...(p.broad ? [tx.broad] : [])], code: [p.rule, p.file] })
  return [
    { title: tx.fromCatalog(r.fromCatalog.length), lines: r.fromCatalog.map(item) },
    { title: tx.atRisk(r.atRisk.length), lines: r.atRisk.map(item) },
    { title: tx.outside(r.outside.length), lines: r.outside.map((i) => ({ words: [AI_NAME[i.ai], t().kind[i.kind] || i.kind, i.name, ...(i.scope === 'project' ? [tx.inProject] : []), tx.notRead] })) },
    { title: tx.signals(r.signals.length), lines: r.signals.map(signal) },
    { title: tx.hooks(r.hooks.length), lines: r.hooks.map(hook) },
    { title: tx.permissions(r.permissions.length), lines: r.permissions.map(permission) },
    { title: tx.bypass(r.bypass.length), lines: r.bypass.map((b) => ({ words: [tx.source[b.source]], code: [b.file] })) },
    { title: tx.broadAllow(r.permissions.filter((p) => p.broad).length), lines: r.permissions.filter((p) => p.broad).map(permission) },
    ...(r.unreadable.length ? [{ title: tx.unreadable(r.unreadable.length), lines: r.unreadable.map((u) => ({ words: [u.error] })) }] : []),
  ]
}

function header(r: SecurityReport): { title: string; facts: string; warnings: string[] } {
  const tx = t().report
  return { title: tx.title, facts: tx.facts(r.date, r.version, r.catalogDate), warnings: [tx.analyzedWarning, tx.outsideWarning] }
}

/** The report as terminal text, in the person's language. */
export function securityReportText(r: SecurityReport): string {
  const h = header(r)
  const out = [h.title, h.facts, ...h.warnings.map((w) => `! ${w}`)]
  for (const s of sections(r)) {
    out.push('', s.title)
    if (!s.lines.length) out.push(`  ${t().report.none}`)
    for (const l of s.lines) out.push(`  ${[...l.words, ...(l.code || [])].join(' · ')}`)
  }
  return out.join('\n') + '\n'
}

const mdText = (s: string) => s.replace(/([\\`*_[\]<>|#])/g, '\\$1')
const mdCode = (s: string) => (s.includes('`') ? `\`\` ${s} \`\`` : `\`${s}\``)

/** The report as Markdown (for a file), in the person's language. */
export function securityReportMarkdown(r: SecurityReport): string {
  const h = header(r)
  const out = [`# ${mdText(h.title)}`, '', mdText(h.facts), '', ...h.warnings.map((w) => `> ${mdText(w)}`)]
  for (const s of sections(r)) {
    out.push('', `## ${mdText(s.title)}`, '')
    if (!s.lines.length) out.push(`- ${mdText(t().report.none)}`)
    for (const l of s.lines) out.push(`- ${[...l.words.map(mdText), ...(l.code || []).map(mdCode)].join(' · ')}`)
  }
  return out.join('\n') + '\n'
}
