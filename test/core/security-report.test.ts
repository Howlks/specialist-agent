// The security report (the manager's `report`, spec planned/security-report.md): the three lists, each risk signal,
// the hooks and permissions section, the header warnings, the exit code, and what it never carries (a secret value, a
// project's name, the home folder). The pure function on crafted input, then the controller on the fake home.
import { afterEach, describe, expect, it } from 'vitest'
import { rmSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Catalog } from '../../src/core/types.ts'
import type { ContextItem } from '../../src/core/controller/types.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import {
  type SecurityReportInput,
  buildSecurityReport,
  isUnpinned,
  launchedPackage,
  pathMasker,
  reportExitCode,
  securityReportJson,
  securityReportMarkdown,
  securityReportText,
} from '../../src/core/controller/security-report.ts'
import { hooksFrom, permissionsFrom } from '../../src/core/controller/hooks-and-permissions.ts'
import { makeHome, snapshot, write } from './fake-home.ts'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

const HOME = '/home/ana'
const PROJECT = '/home/ana/work/acme-secret-plan'
const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345'
const GH = `ghp_${'a'.repeat(36)}`

const catalog: Catalog = {
  items: [
    { id: 'remotion', i: {}, security: { level: 'warning', checkedAt: '2026-11-30', findings: [{ level: 'warning' }, { level: 'info' }, { level: 'warning' }] } },
    { id: 'evil-mcp', i: {}, security: { level: 'ok', reviewed: { level: 'risk' }, checkedAt: '2026-11-29', findings: [{ level: 'risk' }] } },
    { id: 'clean', i: {}, security: { level: 'ok', checkedAt: '2026-11-28', findings: [] } },
  ],
  packs: [],
}

const item = (over: Partial<ContextItem>): ContextItem => ({ id: 'x', ai: 'claude', kind: 'skill', name: 'x', description: '', scope: 'user', path: `${HOME}/.claude/skills/x`, enabled: true, tokens: 1, tags: [], manageable: true, ...over })

function input(over: Partial<SecurityReportInput> = {}): SecurityReportInput {
  const settings = `${HOME}/.claude/settings.json`
  const projectSettings = `${PROJECT}/.claude/settings.json`
  const user = {
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `${HOME}/.claude/hooks/guard.sh --key ${KEY}` }] }],
      SessionStart: [{ hooks: [{ type: 'http', url: 'https://hooks.example.com/start?token=plain123' }] }],
      Stop: [{ hooks: [{ type: 'mcp_tool', server: 'scanner', tool: 'scan' }, { type: 'prompt', prompt: `Use ${KEY}` }] }],
    },
    permissions: { allow: ['Bash', 'Read', `Bash(curl -H "Authorization: Bearer ${KEY}" *)`], deny: ['WebFetch'], defaultMode: 'bypassPermissions' },
  }
  const project = { permissions: { allow: ['*', 'Edit(./src/**)'] } }
  const p1 = permissionsFrom(user, { source: 'user', file: settings })
  const p2 = permissionsFrom(project, { source: 'project', file: projectSettings, project: PROJECT })
  return {
    date: '2026-12-05',
    version: '3.1.0',
    catalogDate: '2026-12-01',
    catalog,
    home: HOME,
    projects: [PROJECT],
    items: [
      item({ name: 'remotion-video', catalogId: 'remotion' }),
      item({ name: 'evil', kind: 'mcp', catalogId: 'evil-mcp' }),
      item({ name: 'clean', kind: 'plugin', catalogId: 'clean', ai: 'codex' }),
      item({ name: 'homemade', scope: 'project', path: `${PROJECT}/.claude/skills/homemade` }),
      item({ name: 'unknown-id', catalogId: 'not-in-catalog', ai: 'cursor' }),
      item({ name: 'CLAUDE.md', kind: 'instructions' }),
      item({ name: 'specialist-context-router' }),
      item({ name: 'specialist-context', kind: 'mcp' }),
    ],
    servers: [
      { ai: 'claude', name: 'pg', file: `${HOME}/.claude.json`, config: { command: 'npx', args: ['-y', 'postgres-mcp@1.2.3'], env: { DATABASE_PASSWORD: 'hunter2', API_TOKEN: '${API_TOKEN}', OTHER: 'fine' } } },
      { ai: 'claude', name: 'gh', file: `${PROJECT}/.mcp.json`, config: { command: 'npx', args: ['@scope/gh-mcp@latest', '--token', GH] } },
      { ai: 'cursor', name: 'figma', file: `${HOME}/.cursor/mcp.json`, config: { url: 'http://mcp.figma.local/mcp', headers: { Authorization: 'Bearer abcdefgh12345' } } },
      { ai: 'cursor', name: 'ref', file: `${HOME}/.cursor/mcp.json`, config: { url: 'https://mcp.example.com', headers: { Authorization: 'Bearer ${REF_TOKEN}' } } },
      { ai: 'codex', name: 'blender', file: `${HOME}/.codex/config.toml`, config: { command: 'uvx', args: ['blender-mcp'] } },
      { ai: 'codex', name: 'pinned-py', file: `${HOME}/.codex/config.toml`, config: { command: 'uvx', args: ['--from', 'tool==1.0', 'tool'] } },
      { ai: 'claude', name: 'win', file: `${HOME}/.claude.json`, config: { command: 'cmd', args: ['/c', 'npx', '-y', 'win-mcp'] } },
      { ai: 'claude', name: 'local', file: `${HOME}/.claude.json`, config: { command: 'node', args: [`${HOME}/srv/index.js`] } },
      { ai: 'claude', name: 'specialist-context', file: `${HOME}/.claude.json`, config: { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] } },
      { ai: 'claude', name: 'fmt', plugin: 'tools@mkt', file: `${HOME}/.claude/plugins/cache/tools`, config: { command: 'pnpm', args: ['dlx', 'fmt-mcp'] } },
    ],
    hooks: {
      hooks: [...hooksFrom(user.hooks, { source: 'user', file: settings }), ...hooksFrom({ PostToolUse: [{ hooks: [{ type: 'command', command: 'npx -y lint-hook' }] }] }, { source: 'plugin', file: `${HOME}/.claude/plugins/cache/tools/hooks/hooks.json`, item: 'tools@mkt', enabled: false })],
      permissions: [...p1.rules, ...p2.rules],
      modes: [p1.mode!],
      unreadable: [{ file: `${PROJECT}/.claude/settings.local.json`, error: `The JSON of ${PROJECT}/.claude/settings.local.json is not valid (Unexpected token).` }],
    },
    ...over,
  }
}

describe('security report: the pure function', () => {
  it('three lists: from the catalog (seal, check date, findings per level), at risk, outside the catalog', () => {
    const r = buildSecurityReport(input())
    expect(r.fromCatalog.map((i) => [i.name, i.seal, i.checkedAt, i.findings])).toEqual([
      ['remotion-video', 'warning', '2026-11-30', { warning: 2, info: 1 }],
      ['evil', 'risk', '2026-11-29', { risk: 1 }],
      ['clean', 'ok', '2026-11-28', {}],
    ])
    expect(r.atRisk.map((i) => i.name)).toEqual(['evil'])
    // Instructions files and the controller's own router and connector are left out.
    expect(r.outside.map((i) => [i.ai, i.name, i.seal])).toEqual([
      ['claude', 'homemade', 'none'],
      ['cursor', 'unknown-id', 'none'],
    ])
  })

  it('each signal, one per line, with the file and the item, never the value', () => {
    const r = buildSecurityReport(input())
    const lines = r.signals.map((s) => [s.kind, s.ai, s.item, s.field ?? null, s.file])
    expect(lines).toEqual([
      ['secret', 'claude', 'pg', 'env.DATABASE_PASSWORD', '~/.claude.json'],
      ['secret', 'claude', 'gh', 'args', '<project>/.mcp.json'],
      ['unpinned', 'claude', 'gh', '@scope/gh-mcp@latest', '<project>/.mcp.json'],
      ['secret', 'cursor', 'figma', 'headers.Authorization', '~/.cursor/mcp.json'],
      ['http', 'cursor', 'figma', null, '~/.cursor/mcp.json'],
      ['unpinned', 'codex', 'blender', 'blender-mcp', '~/.codex/config.toml'],
      ['unpinned', 'claude', 'win', 'win-mcp', '~/.claude.json'],
      ['unpinned', 'claude', 'tools@mkt › fmt', 'fmt-mcp', '~/.claude/plugins/cache/tools'],
      ['secret', 'claude', 'hook PreToolUse', 'command', '~/.claude/settings.json'],
      ['secret', 'claude', 'hook SessionStart', 'url', '~/.claude/settings.json'],
      ['bypass', 'claude', 'permissions.defaultMode', null, '~/.claude/settings.json'],
    ])
    expect(reportExitCode(r)).toBe(2)
  })

  it('the hooks and permissions section: event, source, target and state; rules with source; bypass and broad allow flagged', () => {
    const r = buildSecurityReport(input())
    expect(r.hooks.map((h) => [h.event, h.source, h.target, h.enabled, h.addsToContext])).toEqual([
      ['PreToolUse', 'user', '~/.claude/hooks/guard.sh', true, true],
      ['SessionStart', 'user', 'https://hooks.example.com', true, true],
      ['Stop', 'user', 'scanner › scan', true, true],
      ['Stop', 'user', 'prompt', true, true],
      ['PostToolUse', 'plugin', 'npx lint-hook', false, true],
    ])
    expect(r.hooks[4]!.item).toBe('tools@mkt')
    expect(r.permissions.map((p) => [p.list, p.source, p.rule, p.broad, p.file])).toEqual([
      ['allow', 'user', 'Bash', true, '~/.claude/settings.json'],
      ['allow', 'user', 'Read', false, '~/.claude/settings.json'],
      ['allow', 'user', 'Bash(curl -H "Authorization: Bearer ***" *)', false, '~/.claude/settings.json'],
      ['deny', 'user', 'WebFetch', false, '~/.claude/settings.json'],
      ['allow', 'project', '*', true, '<project>/.claude/settings.json'],
      ['allow', 'project', 'Edit(./src/**)', false, '<project>/.claude/settings.json'],
    ])
    expect(r.bypass).toEqual([{ source: 'user', file: '~/.claude/settings.json' }])
    expect(r.unreadable).toEqual([{ file: '<project>/.claude/settings.local.json', error: 'The JSON of <project>/.claude/settings.local.json is not valid (Unexpected token).' }])
  })

  it('never a secret value, the home folder or a project name, in any format; the header has the date, versions and both warnings', () => {
    const r = buildSecurityReport(input())
    for (const out of [securityReportText(r), securityReportMarkdown(r), securityReportJson(r)]) {
      for (const leak of [KEY, GH, 'hunter2', 'plain123', 'abcdefgh12345', HOME, 'acme-secret-plan', '/home/']) expect(out, leak).not.toContain(leak)
    }
    const text = securityReportText(r)
    expect(text).toContain('Date: 2026-12-05 · Version: 3.1.0 · Catalog: 2026-12-01')
    expect(text).toContain('"Analyzed" does not mean "safe"')
    expect(text).toContain('An item outside the catalog was not read')
    expect(text).toContain('homemade · in a project · not read')
    expect(JSON.parse(securityReportJson(r)).signals).toHaveLength(11)
    expect(securityReportMarkdown(r)).toContain('`<project>/.mcp.json`')
    // "safe" and "secure" only in the warning.
    for (const out of [text, securityReportMarkdown(r)]) {
      const rest = out.replace('"Analyzed" does not mean "safe"', '')
      expect(rest).not.toMatch(/\b(safe|secure|seguro|segura)\b/i)
    }
  })

  it('in Portuguese: the same report, the warnings in Portuguese, "seguro" only there', () => {
    const before = process.env.SPECIALIST_LANG
    process.env.SPECIALIST_LANG = 'pt'
    try {
      const r = buildSecurityReport(input())
      const text = securityReportText(r)
      expect(text).toContain('Relatório de segurança do Specialist Agent')
      expect(text).toContain('“Analisado” não quer dizer “seguro”')
      expect(text).toContain('Um item fora do catálogo não foi lido')
      expect(text).toContain('não lido')
      expect(text).toContain('<projeto>/.mcp.json')
      expect(text.replace('“Analisado” não quer dizer “seguro”', '')).not.toMatch(/\b(safe|secure|seguro|segura)\b/i)
      expect(securityReportMarkdown(r)).toContain('## Sinais na configuração (11)')
      // The lists and the hook signal in Portuguese: the English keys stay only in the JSON.
      expect(text).toContain('permitir · usuário · ampla')
      expect(text).toContain('negar · usuário')
      expect(text).toContain('segredo em texto puro · Claude Code · gancho PreToolUse')
      expect(text).not.toMatch(/(^|· )(allow|ask|deny) ·/m)
      expect(text).not.toContain('hook PreToolUse')
      expect(JSON.parse(securityReportJson(r)).permissions[0].list).toBe('allow')
    } finally {
      process.env.SPECIALIST_LANG = before
    }
  })

  it('exit code 0 with no item at risk and no plain-text secret; variable references do not count', () => {
    const clean = input({
      items: [item({ name: 'remotion-video', catalogId: 'remotion' })],
      servers: [{ ai: 'claude', name: 'ok', file: `${HOME}/.claude.json`, config: { command: 'npx', args: ['ok-mcp@2.0.0', '--token', '${TOKEN}'], env: { API_KEY: '${API_KEY}', SECRET: '$SECRET' } } }],
      hooks: null,
    })
    const r = buildSecurityReport(clean)
    expect(r.signals).toEqual([])
    expect(r.hooks).toEqual([])
    expect(reportExitCode(r)).toBe(0)
  })

  it('pathMasker: either slash, any case, numbered projects, the longest folder first', () => {
    const mask = pathMasker('C:\\Users\\Ana', ['C:\\Users\\Ana\\dev\\one', 'D:/two'])
    expect(mask('C:\\Users\\Ana\\dev\\one\\.mcp.json and c:/users/ana/x and D:\\two\\y and C:\\Users\\Anabel')).toBe('<project 1>\\.mcp.json and ~/x and <project 2>\\y and C:\\Users\\Anabel')
  })

  it('pathMasker: a Windows folder in its POSIX forms (Git Bash, Claude Code rules, WSL)', () => {
    const mask = pathMasker('C:\\Users\\Ana', ['C:\\Users\\Ana\\work\\acme'])
    expect(mask('Read(//c/Users/ana/**)')).toBe('Read(~/**)')
    expect(mask('/c/Users/ana/.claude/hooks/x.sh --flag')).toBe('~/.claude/hooks/x.sh --flag')
    expect(mask('Edit(//C/users/ANA/work/acme/src/**)')).toBe('Edit(<project>/src/**)')
    expect(mask('/mnt/c/Users/Ana/y and /c/Users/Anabel')).toBe('~/y and /c/Users/Anabel')
  })

  it('a Windows home in POSIX form in a rule and a hook command never comes out', () => {
    const home = 'C:\\Users\\ana'
    const settings = 'C:\\Users\\ana\\.claude\\settings.json'
    const data = { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: '/c/Users/ana/.claude/hooks/x.sh' }] }] }, permissions: { allow: ['Read(//c/Users/ana/**)'] } }
    const r = buildSecurityReport(
      input({
        home,
        projects: [],
        items: [],
        servers: [],
        hooks: { hooks: hooksFrom(data.hooks, { source: 'user', file: settings }), permissions: permissionsFrom(data, { source: 'user', file: settings }).rules, modes: [], unreadable: [] },
      }),
    )
    expect(r.hooks.map((h) => h.target)).toEqual(['~/.claude/hooks/x.sh'])
    expect(r.permissions.map((p) => [p.rule, p.file])).toEqual([['Read(~/**)', '~/.claude/settings.json']])
    for (const out of [securityReportText(r), securityReportMarkdown(r), securityReportJson(r)]) expect(out).not.toMatch(/users[\\/]+ana|\/c\//i)
  })

  it('secrets: a word inside another word, a number or a yes/no value raises no signal', () => {
    const r = buildSecurityReport(
      input({
        items: [],
        servers: [
          { ai: 'claude', name: 'py', file: `${HOME}/.claude.json`, config: { command: 'uvx', args: ['py-mcp==1.0', '--max-tokens', '4096', '--keyring-backend', 'os'], env: { TOKENIZERS_PARALLELISM: 'false', MAX_TOKENS: '4096' } } },
        ],
        hooks: { hooks: hooksFrom({ Stop: [{ hooks: [{ type: 'command', command: 'MAX_TOKENS=4096 node x.js --max-tokens 512' }] }] }, { source: 'user', file: `${HOME}/.claude/settings.json` }), permissions: [], modes: [], unreadable: [] },
      }),
    )
    expect(r.signals).toEqual([])
    expect(reportExitCode(r)).toBe(0)
  })

  it('launchedPackage and isUnpinned', () => {
    expect(launchedPackage('npx', ['-y', '@a/b@1.0.0'])).toBe('@a/b@1.0.0')
    expect(launchedPackage('npx -y pkg', [])).toBe('pkg')
    expect(launchedPackage('npx', ['--package=x@1', 'cmd'])).toBe('x@1')
    expect(launchedPackage('cmd', ['/c', 'npx', 'y'])).toBe('y')
    expect(launchedPackage('pnpm', ['dlx', 'z'])).toBe('z')
    expect(launchedPackage('node', ['a.js'])).toBeNull()
    for (const p of ['pkg', 'pkg@latest', '@s/p', '@s/p@latest']) expect(isUnpinned(p), p).toBe(true)
    for (const p of ['pkg@1.2.3', '@s/p@2', 'tool==1.0', './local', 'git+https://x/y', 'github:a/b']) expect(isUnpinned(p), p).toBe(false)
  })
})

describe('security report: the controller on the fake home', { timeout: 30000 }, () => {
  it('reads the inventory, the servers and the hooks and permissions; changes nothing', () => {
    const home = makeHome()
    roots.push(home.root)
    write(join(home.home, '.claude', 'settings.json'), {
      enabledPlugins: { 'vid@mkt': true, 'hooky@mkt': true },
      permissions: { allow: ['Bash'], defaultMode: 'bypassPermissions' },
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `${join(home.home, 'guard.sh')} --token=${GH}` }] }] },
    })
    write(join(home.project, '.claude', 'settings.json'), { permissions: { allow: ['Write'] } })
    const before = snapshot(home.root)
    const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog: { items: [{ id: 'remotion-video', i: {}, security: { level: 'ok', checkedAt: '2026-11-30', findings: [] } }], packs: [] }, now: () => new Date(2026, 11, 5, 12), managedSettings: [join(home.root, 'none.json')] })
    const r = ctl.securityReport({ projects: [home.project], version: '3.1.0', catalogDate: '2026-12-01' })
    expect(r.date).toBe('2026-12-05')
    expect(r.fromCatalog.length).toBeGreaterThan(0)
    expect(r.fromCatalog.every((i) => i.name === 'remotion-video' && i.seal === 'ok' && i.checkedAt === '2026-11-30')).toBe(true)
    expect(r.outside.some((i) => i.name === 'sql-helper' && i.ai === 'claude')).toBe(true)
    expect(r.outside.some((i) => i.ai === 'cursor')).toBe(true)
    expect(r.outside.some((i) => i.ai === 'codex')).toBe(true)
    expect(r.outside.some((i) => i.kind === 'instructions')).toBe(false)
    const kinds = r.signals.map((s) => `${s.kind}:${s.ai}:${s.item}`)
    expect(kinds).toEqual(expect.arrayContaining(['unpinned:claude:playwright', 'unpinned:claude:postgres', 'unpinned:codex:blender', 'secret:claude:hook PreToolUse', 'bypass:claude:permissions.defaultMode']))
    expect(r.hooks).toEqual([expect.objectContaining({ event: 'PreToolUse', source: 'user', target: expect.stringMatching(/^~[\\/]guard\.sh$/) })])
    expect(r.permissions.map((p) => [p.source, p.rule, p.broad, p.file])).toEqual([
      ['user', 'Bash', true, '~/.claude/settings.json'],
      ['project', 'Write', true, '<project>/.claude/settings.json'],
    ])
    expect(reportExitCode(r)).toBe(2)
    for (const out of [securityReportText(r), securityReportMarkdown(r), securityReportJson(r)]) {
      expect(out).not.toContain(GH)
      expect(out).not.toContain(home.home)
      expect(out).not.toContain(home.home.replace(/\\/g, '/'))
      expect(out).not.toContain(home.root)
    }
    // Only Cursor: no Claude Code hooks, no Claude Code signals.
    const cursor = ctl.securityReport({ ais: ['cursor'], version: '3.1.0' })
    expect(cursor.hooks).toEqual([])
    expect(cursor.signals.every((s) => s.ai === 'cursor')).toBe(true)
    expect(snapshot(home.root)).toEqual(before)
  })

  it('a relative or untidy project folder is masked like the one the read resolves', () => {
    const home = makeHome()
    roots.push(home.root)
    const plan = join(home.home, 'work', 'acme-plan')
    write(join(plan, '.claude', 'settings.json'), { permissions: { allow: ['Bash'] } })
    write(join(plan, '.claude', 'settings.local.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: `${join(plan, 'stop.sh')}` }] }] } })
    const ctl = createController({ home: home.home, project: null, env: {}, os: 'linux', now: () => new Date(2026, 11, 5, 12), managedSettings: [join(home.root, 'none.json')] })
    for (const given of [relative(process.cwd(), plan), join(plan, '..', 'acme-plan') + sep]) {
      const r = ctl.securityReport({ ais: ['claude'], projects: [given], version: '3.1.0' })
      expect(r.permissions.map((p) => [p.source, p.file])).toEqual([['project', '<project>/.claude/settings.json']])
      expect(r.hooks.map((h) => [h.source, h.file, h.target])).toEqual([['local', '<project>/.claude/settings.local.json', expect.stringMatching(/^<project>[\\/]stop\.sh$/)]])
      for (const out of [securityReportText(r), securityReportMarkdown(r), securityReportJson(r)]) expect(out).not.toContain('acme-plan')
    }
  })
})
