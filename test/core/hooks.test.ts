// Claude Code hooks and permission rules (for the manager): every source with where it comes from, what each handler
// runs with secrets masked, what turns hooks off, unreadable files left alone, and one entry stashed and restored byte
// for byte. All on a fake home: nothing here touches the real ~/.claude or ~/.specialist-agent.
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createController } from '../../src/core/node/controller/controller.ts'
import { SETTINGS_STASH_FILE } from '../../src/core/node/controller/hooks-and-permissions.ts'
import { hookRun, hookTarget, hooksFrom, isBroadAllow, ruleParts } from '../../src/core/controller/hooks-and-permissions.ts'
import { isPlainSecretEntry, isSecretName, maskSecrets } from '../../src/core/controller/secrets.ts'
import { frontmatterYaml } from '../../src/core/controller/yaml.ts'
import { jsonSpans, nodeAt, textChange, undoTextChange, withoutChild } from '../../src/core/controller/json-edit.ts'
import { makeHome, skill, write } from './fake-home.ts'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

const read = (p: string) => readFileSync(p, 'utf8')
const NOW = () => new Date(2026, 11, 5, 9, 8, 7)
const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345'

function fresh({ managed }: { managed?: object | string } = {}) {
  const home = makeHome()
  roots.push(home.root)
  const managedFile = join(home.root, 'managed', 'managed-settings.json')
  if (managed !== undefined) write(managedFile, managed)
  const ctl = createController({ home: home.home, project: null, env: {}, os: 'linux', now: NOW, managedSettings: [managedFile] })
  const settings = join(home.home, '.claude', 'settings.json')
  const stash = join(home.home, '.specialist-agent', SETTINGS_STASH_FILE)
  return { home, ctl, settings, stash, managedFile }
}

const userSettings = {
  enabledPlugins: { 'vid@mkt': true, 'hooky@mkt': true },
  hooks: {
    PreToolUse: [
      {
        matcher: 'Bash',
        hooks: [
          { type: 'command', command: 'node /opt/guard.js', args: [`--api-key=${KEY}`, '--mode', 'strict'] },
          { type: 'http', url: 'https://hooks.example.com/pre?token=abc123secret&x=1' },
        ],
      },
    ],
    SessionStart: [{ hooks: [{ type: 'command', command: 'cat ~/notes.md' }] }],
    PostToolUse: [{ matcher: 'Write|Edit', hooks: [{ type: 'mcp_tool', server: 'scanner', tool: 'scan', input: { path: '${tool_input.file_path}' } }] }],
    Stop: [{ hooks: [{ type: 'prompt', prompt: 'Check the work.' }, { type: 'agent', prompt: 'Review it.' }] }],
  },
  permissions: { allow: ['Bash', 'Read(./src/**)'], ask: ['WebFetch(domain:example.com)'], deny: ['Bash(rm -rf:*)'], defaultMode: 'acceptEdits' },
}

describe('hooks and permissions: the read', { timeout: 30000 }, () => {
  it('every source, what each handler runs (secrets masked), and the project only when passed', () => {
    const { home, ctl, settings, managedFile } = fresh({ managed: { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: '/usr/bin/audit' }] }] }, permissions: { deny: ['WebFetch'] } } })
    write(settings, userSettings)
    write(join(home.project, '.claude', 'settings.json'), { hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'npm run lint' }] }] }, permissions: { allow: ['Bash(npm test)'] } })
    write(join(home.project, '.claude', 'settings.local.json'), { permissions: { allow: ['*'] } })
    // A plugin: its hooks.json, inline hooks and a hooks file named in plugin.json, a skill and a subagent with hooks.
    write(join(home.cache, 'hooky', 'hooks', 'hooks.json'), { hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/fmt.sh"' }] }] } })
    write(join(home.cache, 'hooky', '.claude-plugin', 'plugin.json'), {
      name: 'hooky',
      hooks: ['./extra/hooks.json', { Notification: [{ hooks: [{ type: 'command', command: 'notify-send hi' }] }] }, '../outside.json'],
    })
    write(join(home.cache, 'hooky', 'extra', 'hooks.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } })
    write(join(home.cache, 'outside.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'never read' }] }] } })
    write(join(home.cache, 'hooky', 'skills', 'lint', 'SKILL.md'), '---\nname: lint\ndescription: Lint.\nhooks:\n  PostToolUse:\n    - matcher: "Edit"\n      hooks:\n        - type: command\n          command: eslint --fix\n---\n\nLint.\n')
    // The user's skill and subagent with hooks in their front matter.
    write(join(home.home, '.claude', 'skills', 'hooked', 'SKILL.md'), skill('hooked', 'Has hooks.', 'hooks:\n  PreToolUse:\n    - matcher: "Bash"\n      hooks:\n        - type: command\n          command: "./scripts/check.sh"\n'))
    write(join(home.home, '.claude', 'agents', 'team', 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews.\nhooks:\n  Stop:\n    - hooks:\n        - type: prompt\n          prompt: |\n            Did the review end?\n---\n\nReview.\n')

    const without = ctl.hooksAndPermissions()
    expect(without.hooks.some((h) => h.source === 'project' || h.source === 'local')).toBe(false)
    expect(without.permissions.some((p) => p.source === 'project' || p.source === 'local')).toBe(false)

    const r = ctl.hooksAndPermissions({ projects: [home.project] })
    expect(r.unreadable).toEqual([])
    const by = (source: string) => r.hooks.filter((h) => h.source === source)

    // managed: read only.
    expect(by('managed')).toHaveLength(1)
    expect(by('managed')[0]).toMatchObject({ file: managedFile, event: 'PreToolUse', stashable: false, enabled: true, run: { type: 'command', command: '/usr/bin/audit' } })

    // user: each type, secrets masked, the group's matcher, the place in the file.
    const user = by('user')
    const guard = user.find((h) => h.run.type === 'command' && h.event === 'PreToolUse')!
    expect(guard.run.command).toBe('node /opt/guard.js --api-key=*** --mode strict')
    expect(guard.run.command).not.toContain(KEY)
    expect(guard).toMatchObject({ matcher: 'Bash', stashable: true, enabled: true, addsToContext: true, plainSecret: true, path: ['hooks', 'PreToolUse', 0, 'hooks', 0] })
    const http = user.find((h) => h.run.type === 'http')!
    expect(http.run.url).toBe('https://hooks.example.com/pre?token=***&x=1')
    expect(http.plainSecret).toBe(true)
    expect(user.find((h) => h.run.type === 'mcp_tool')!.run).toEqual({ type: 'mcp_tool', server: 'scanner', tool: 'scan' })
    expect(user.filter((h) => h.event === 'Stop').map((h) => h.run)).toEqual([
      { type: 'prompt', prompt: 'Check the work.' },
      { type: 'agent', prompt: 'Review it.' },
    ])
    // Events whose output can enter the conversation: flagged, never counted.
    expect(user.find((h) => h.event === 'SessionStart')).toMatchObject({ addsToContext: true, plainSecret: false })

    // project and local: only of the folder passed, stashable.
    expect(by('project')).toEqual([expect.objectContaining({ project: home.project, event: 'PreToolUse', matcher: 'Edit', stashable: true, run: { type: 'command', command: 'npm run lint' } })])

    // plugin: hooks.json, the file plugin.json names and its inline hooks; never a file outside the plugin.
    const plugin = by('plugin')
    expect(plugin.map((h) => h.event).sort()).toEqual(['Notification', 'PostToolUse', 'Stop'])
    expect(plugin.every((h) => h.item === 'hooky@mkt' && !h.stashable && h.enabled)).toBe(true)
    expect(r.hooks.some((h) => h.run.command === 'never read')).toBe(false)

    // skill and agent front matter: the user's (by inventory id) and the plugin's (by the plugin).
    expect(by('skill').map((h) => [h.item, h.run.command])).toEqual(
      expect.arrayContaining([
        ['hooky@mkt', 'eslint --fix'],
        ['claude:skill:hooked', './scripts/check.sh'],
      ]),
    )
    expect(by('agent')).toEqual([expect.objectContaining({ item: 'claude:agente:team:reviewer', event: 'Stop', stashable: false, run: { type: 'prompt', prompt: 'Did the review end?\n' } })])

    // Permissions: each rule with its source and list, and each defaultMode.
    expect(r.permissions.map((p) => [p.source, p.list, p.rule])).toEqual([
      ['managed', 'deny', 'WebFetch'],
      ['user', 'allow', 'Bash'],
      ['user', 'allow', 'Read(./src/**)'],
      ['user', 'ask', 'WebFetch(domain:example.com)'],
      ['user', 'deny', 'Bash(rm -rf:*)'],
      ['project', 'allow', 'Bash(npm test)'],
      ['local', 'allow', '*'],
    ])
    expect(r.permissions.find((p) => p.source === 'managed')!.stashable).toBe(false)
    expect(r.modes).toEqual([{ source: 'user', file: settings, mode: 'acceptEdits' }])
  })

  it('a plugin hook is on only while its plugin is on; disableAllHooks and allowManagedHooksOnly turn hooks off', () => {
    const { home, ctl, settings, managedFile } = fresh({ managed: { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'audit' }] }] } } })
    write(join(home.cache, 'hooky', 'hooks', 'hooks.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say' }] }] } })
    write(settings, { enabledPlugins: { 'hooky@mkt': false }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } })
    const on = (r: ReturnType<typeof ctl.hooksAndPermissions>) => Object.fromEntries(r.hooks.map((h) => [h.run.command, h.enabled]))
    expect(on(ctl.hooksAndPermissions())).toEqual({ audit: true, mine: true, say: false })

    // In a project's settings: the reader turns off only that project's hooks. Claude Code turns off the user's hooks
    // too in a session in that project; that is a known limit of the spec (there is no per-project state yet).
    write(join(home.project, '.claude', 'settings.json'), { disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'proj' }] }] } })
    expect(on(ctl.hooksAndPermissions({ projects: [home.project] }))).toEqual({ audit: true, mine: true, say: false, proj: false })

    // In the user's settings: every hook that is not managed.
    write(settings, { disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } })
    expect(on(ctl.hooksAndPermissions())).toEqual({ audit: true, mine: false, say: false })

    // allowManagedHooksOnly in the policy: only the managed ones; disableAllHooks there: none.
    write(settings, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } })
    write(managedFile, { allowManagedHooksOnly: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'audit' }] }] } })
    expect(on(ctl.hooksAndPermissions())).toEqual({ audit: true, mine: false, say: false })
    write(managedFile, { disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'audit' }] }] } })
    expect(on(ctl.hooksAndPermissions())).toEqual({ audit: false, mine: false, say: false })
  })

  it('a file that cannot be read is listed with its path and nothing of it is read; a missing one is no file', () => {
    const { home, ctl, settings } = fresh()
    write(settings, '{ "hooks": { "Stop": [ ] }, // a comment\n}')
    write(join(home.project, '.claude', 'settings.local.json'), '[1, 2]')
    const r = ctl.hooksAndPermissions({ projects: [home.project] })
    expect(r.unreadable.map((u) => u.file)).toEqual([settings, join(home.project, '.claude', 'settings.local.json')])
    expect(r.unreadable[0]!.error).toContain(settings)
    expect(r.unreadable[1]!.error).toMatch(/not an object/)
    expect(r.hooks.filter((h) => h.source === 'user')).toEqual([])
  })

  it('a description wrapped over two lines does not hide the hooks after it; a hooks key the subset cannot read is listed', () => {
    const { home, ctl } = fresh()
    const wrapped = join(home.home, '.claude', 'skills', 'wrapped', 'SKILL.md')
    write(wrapped, '---\nname: wrapped\ndescription: Checks the shell commands\n  before they run.\n\n  Second paragraph.\nhooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: ./guard.sh\n---\n\nBody.\n')
    const quoted = join(home.home, '.claude', 'skills', 'quoted', 'SKILL.md')
    write(quoted, '---\nname: quoted\ndescription: "a quoted text\n  over two lines"\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: hidden.sh\n---\n\nBody.\n')
    const r = ctl.hooksAndPermissions()
    expect(r.hooks.filter((h) => h.source === 'skill').map((h) => [h.item, h.event, h.run.command])).toEqual([['claude:skill:wrapped', 'PreToolUse', './guard.sh']])
    expect(r.unreadable).toEqual([{ file: quoted, error: expect.stringContaining(quoted) }])
  })

  it('no hook text enters the inventory: its totals stay the same', () => {
    const { ctl, settings } = fresh()
    const before = ctl.context(['claude'])[0]!.total
    write(settings, { ...JSON.parse(read(settings)), hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'cat '.repeat(500) }] }] } })
    expect(ctl.context(['claude'])[0]!.total).toBe(before)
  })
})

describe('hooks and permissions: stash and restore', { timeout: 30000 }, () => {
  // CRLF, tabs and an odd layout: whatever the person wrote stays byte for byte.
  const layout = [
    '{',
    '\t"theme": "dark",',
    '\t"hooks": {',
    '\t\t"PreToolUse": [',
    '\t\t\t{ "matcher": "Bash", "hooks": [ { "type": "command", "command": "a" },',
    '\t\t\t\t{ "type": "command", "command": "b" } ] },',
    '\t\t\t{ "matcher": "Edit", "hooks": [ { "type": "command", "command": "c" } ] }',
    '\t\t],',
    '\t\t"Stop": [ { "hooks": [ { "type": "command", "command": "d" } ] } ]',
    '\t},',
    '\t"permissions": { "allow": [ "Bash(npm test)", "Read" ], "deny": [] }',
    '}',
    '',
  ].join('\r\n')

  const idOf = (ctl: ReturnType<typeof fresh>['ctl'], pick: (r: ReturnType<typeof ctl.hooksAndPermissions>) => { id: string } | undefined) => pick(ctl.hooksAndPermissions())!.id

  it('a handler, a whole group, a whole event and a rule leave alone; each comes back byte for byte', () => {
    const { ctl, settings, stash } = fresh()
    writeFileSync(settings, layout)
    const cases = [
      { pick: (r: any) => r.hooks.find((h: any) => h.run.command === 'b'), gone: '"command": "b"', kept: ['"command": "a"', '"matcher": "Bash"'] },
      { pick: (r: any) => r.hooks.find((h: any) => h.run.command === 'c'), gone: '"matcher": "Edit"', kept: ['"command": "a"', '"command": "b"'] },
      { pick: (r: any) => r.hooks.find((h: any) => h.run.command === 'd'), gone: '"Stop"', kept: ['"PreToolUse"'] },
      { pick: (r: any) => r.permissions.find((p: any) => p.rule === 'Read'), gone: '"Read"', kept: ['"Bash(npm test)"'] },
    ]
    for (const c of cases) {
      const id = idOf(ctl, c.pick)
      const res = ctl.stashSetting(id)
      expect(res.id).toBe(id)
      const after = read(settings)
      expect(after).not.toContain(c.gone)
      for (const k of c.kept) expect(after).toContain(k)
      expect(() => JSON.parse(after)).not.toThrow()
      expect(after.startsWith('{\r\n\t"theme": "dark",\r\n')).toBe(true)
      // The note is in the stash, owner-only, with the Portuguese keys of the shared format.
      const note = JSON.parse(read(stash))
      expect(note.versao).toBe(1)
      expect(note.guardados.at(-1)).toMatchObject({ id, fonte: 'user', arquivo: settings })
      // The .sa-bak copy has the text before.
      expect(read(settings + '.sa-bak')).toBe(layout)
      expect(ctl.stashedSettings().map((s) => s.id)).toEqual([id])
      expect(ctl.restoreSetting(id)).toMatchObject({ id, exact: true })
      expect(read(settings)).toBe(layout)
      expect(ctl.stashedSettings()).toEqual([])
    }
  })

  it('a file changed since the stash: the entry goes back to its place, the change stays, never twice', () => {
    const { ctl, settings } = fresh()
    writeFileSync(settings, layout)
    const id = idOf(ctl, (r) => r.hooks.find((h) => h.run.command === 'b'))
    ctl.stashSetting(id)
    // Claude Code rewrites the file meanwhile.
    const data = JSON.parse(read(settings))
    data.model = 'opus'
    writeFileSync(settings, JSON.stringify(data, null, '\t').replace(/\n/g, '\r\n') + '\r\n')
    expect(ctl.restoreSetting(id)).toMatchObject({ id })
    const back = JSON.parse(read(settings))
    expect(back.model).toBe('opus')
    expect(back.hooks.PreToolUse[0].hooks.map((h: { command: string }) => h.command)).toEqual(['a', 'b'])
    expect(read(settings)).toContain('\r\n\t"model": "opus"')

    // Already there again (put back by hand): not added twice.
    const rule = idOf(ctl, (r) => r.permissions.find((p) => p.rule === 'Read'))
    ctl.stashSetting(rule)
    const hand = JSON.parse(read(settings))
    hand.permissions.allow.push('Read')
    writeFileSync(settings, JSON.stringify(hand, null, 2))
    expect(ctl.restoreSetting(rule)).toMatchObject({ exists: true })
    expect(JSON.parse(read(settings)).permissions.allow).toEqual(['Bash(npm test)', 'Read'])

    // A whole group whose event is gone: it comes back with its keys.
    const group = idOf(ctl, (r) => r.hooks.find((h) => h.run.command === 'c'))
    ctl.stashSetting(group)
    const edited = JSON.parse(read(settings))
    delete edited.hooks.PreToolUse
    writeFileSync(settings, JSON.stringify(edited, null, 2))
    ctl.restoreSetting(group)
    expect(JSON.parse(read(settings)).hooks.PreToolUse).toEqual([{ matcher: 'Edit', hooks: [{ type: 'command', command: 'c' }] }])
  })

  it('project and local entries; only of the folders passed; no .sa-bak copy in the project folder', () => {
    const { home, ctl } = fresh()
    const local = join(home.project, '.claude', 'settings.local.json')
    const shared = join(home.project, '.claude', 'settings.json')
    const text = '{\n  "permissions": {\n    "allow": ["*", "Read"]\n  }\n}\n'
    const sharedText = '{ "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "a" }, { "type": "command", "command": "b" } ] } ] } }\n'
    write(local, text)
    write(shared, sharedText)
    const id = ctl.hooksAndPermissions({ projects: [home.project] }).permissions.find((p) => p.rule === '*')!.id
    expect(() => ctl.stashSetting(id)).toThrow(/Could not find/)
    ctl.stashSetting(id, { projects: [home.project] })
    expect(JSON.parse(read(local)).permissions.allow).toEqual(['Read'])
    const hook = ctl.hooksAndPermissions({ projects: [home.project] }).hooks.find((h) => h.run.command === 'b')!.id
    ctl.stashSetting(hook, { projects: [home.project] })
    expect(read(shared)).not.toContain('"b"')
    // The copy would sit next to the git-ignored personal file, outside its ignore entry: none is made.
    expect(readdirSync(join(home.project, '.claude')).filter((f) => f.endsWith('.sa-bak'))).toEqual([])
    ctl.restoreSetting(id)
    ctl.restoreSetting(hook)
    expect(read(local)).toBe(text)
    expect(read(shared)).toBe(sharedText)
    expect(readdirSync(join(home.project, '.claude')).filter((f) => f.endsWith('.sa-bak'))).toEqual([])
  })

  it('a write that fails after the note: the note goes and the file stays as it was', () => {
    const { ctl, settings, stash } = fresh()
    writeFileSync(settings, layout)
    const id = idOf(ctl, (r) => r.hooks.find((h) => h.run.command === 'b'))
    // The .sa-bak copy cannot be made (a folder holds its name): writing the settings file fails.
    mkdirSync(settings + '.sa-bak')
    expect(() => ctl.stashSetting(id)).toThrow()
    expect(read(settings)).toBe(layout)
    expect(JSON.parse(read(stash)).guardados).toEqual([])
    expect(ctl.stashedSettings()).toEqual([])
  })

  it('a note this version cannot read, and unknown keys, survive a stash and a restore', () => {
    const { ctl, settings, stash } = fresh()
    writeFileSync(settings, layout)
    const future = { id: 'hook:future:1', tipo: 'futuro', arquivo: '/x/settings.json', valor: '{}', novidade: [1, 2] }
    write(stash, { versao: 1, guardados: [future], outraChave: { a: 1 } })
    const id = idOf(ctl, (r) => r.hooks.find((h) => h.run.command === 'b'))
    ctl.stashSetting(id)
    const mid = JSON.parse(read(stash))
    expect(mid.outraChave).toEqual({ a: 1 })
    expect(mid.guardados).toEqual([expect.objectContaining({ id }), future])
    // An unknown key on a note this version reads goes back as it was too.
    mid.guardados[0].marca = 'x'
    writeFileSync(stash, JSON.stringify(mid))
    expect(ctl.stashedSettings().map((s) => s.id)).toEqual([id])
    const other = idOf(ctl, (r) => r.hooks.find((h) => h.run.command === 'd'))
    ctl.stashSetting(other)
    expect(JSON.parse(read(stash)).guardados).toEqual([expect.objectContaining({ id, marca: 'x' }), expect.objectContaining({ id: other }), future])
    ctl.restoreSetting(other)
    ctl.restoreSetting(id)
    expect(read(settings)).toBe(layout)
    expect(JSON.parse(read(stash))).toEqual({ versao: 1, guardados: [future], outraChave: { a: 1 } })
  })

  it('never a managed, plugin, skill or agent entry; never an unreadable file; a stale id is not found', () => {
    const { home, ctl, settings, managedFile } = fresh({ managed: { permissions: { deny: ['WebFetch'] } } })
    write(join(home.cache, 'hooky', 'hooks', 'hooks.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say' }] }] } })
    const r = ctl.hooksAndPermissions()
    const managedText = read(managedFile)
    expect(() => ctl.stashSetting(r.permissions.find((p) => p.source === 'managed')!.id)).toThrow(/cannot be taken out/)
    expect(() => ctl.stashSetting(r.hooks.find((h) => h.source === 'plugin')!.id)).toThrow(/cannot be taken out/)
    expect(read(managedFile)).toBe(managedText)

    write(settings, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] } })
    const id = idOf(ctl, (x) => x.hooks.find((h) => h.run.command === 'x'))
    // The entry changed since the read: another id.
    write(settings, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'y' }] }] } })
    expect(() => ctl.stashSetting(id)).toThrow(/Could not find/)

    // An unreadable file is never rewritten: the error names it.
    write(settings, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] } })
    const again = idOf(ctl, (x) => x.hooks.find((h) => h.run.command === 'x'))
    const broken = '{ "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "x" } ] } ] }, }'
    writeFileSync(settings, broken)
    expect(() => ctl.stashSetting(again)).toThrow(settings)
    expect(read(settings)).toBe(broken)
    expect(existsSync(settings + '.sa-bak')).toBe(false)
  })

  it('restore: a missing or unreadable file stops and the entry stays stashed; an unknown id is refused', () => {
    const { ctl, settings } = fresh()
    writeFileSync(settings, layout)
    const id = idOf(ctl, (r) => r.hooks.find((h) => h.run.command === 'b'))
    ctl.stashSetting(id)
    const after = read(settings)
    writeFileSync(settings, '{ broken')
    expect(() => ctl.restoreSetting(id)).toThrow(settings)
    expect(read(settings)).toBe('{ broken')
    rmSync(settings)
    expect(() => ctl.restoreSetting(id)).toThrow(/no longer exists/)
    expect(ctl.stashedSettings().map((s) => s.id)).toEqual([id])
    writeFileSync(settings, after)
    ctl.restoreSetting(id)
    expect(read(settings)).toBe(layout)
    expect(() => ctl.restoreSetting(id)).toThrow(/not among the stashed/)
  })
})

describe('hooks and permissions: the pure parts', () => {
  it('maskSecrets: key formats, secret options and assignments, address credentials; a variable reference stays', () => {
    expect(maskSecrets(`run --token ghp_${'a'.repeat(36)}`)).toBe('run --token ***')
    expect(maskSecrets('API_KEY=abc123 node x.js')).toBe('API_KEY=*** node x.js')
    expect(maskSecrets('curl -H "Authorization: Bearer abcdefgh12345"')).toContain('Bearer ***')
    expect(maskSecrets('https://user:pass@host.example/x?api_key=zzz&q=1')).toBe('https://***@host.example/x?api_key=***&q=1')
    expect(maskSecrets('tool --api-key=${API_KEY} --token $TOKEN')).toBe('tool --api-key=${API_KEY} --token $TOKEN')
  })

  it('secrets: a word inside another word, a number or a yes/no value is not a secret', () => {
    const plain = 'node srv.js --max-tokens 4096 --keyring-backend os MAX_TOKENS=4096 --keyboard us TOKENIZERS_PARALLELISM=false'
    expect(maskSecrets(plain)).toBe(plain)
    expect(maskSecrets('TOKEN=abc123 --apiKey zz9 --keyring x --token abc')).toBe('TOKEN=*** --apiKey *** --keyring x --token ***')
    for (const [name, value] of [
      ['TOKENIZERS_PARALLELISM', 'false'],
      ['MAX_TOKENS', '4096'],
      ['KEYBOARD_LAYOUT', 'us'],
      ['API_KEY_ROTATION', 'true'],
      ['TOKEN_LIMIT', '2048'],
    ])
      expect(isPlainSecretEntry(name!, value), name).toBe(false)
    for (const name of ['API_KEY', 'apiKey', 'api-key', 'GITHUB_TOKEN', 'TOKEN_2', 'DB_PASSWORD', 'clientSecretValue']) expect(isSecretName(name), name).toBe(true)
    for (const name of ['MAX_TOKENS', 'TOKENIZER', 'KEYBOARD', 'keyring-backend', 'SECRETARY']) expect(isSecretName(name), name).toBe(false)
    expect(isPlainSecretEntry('API_KEY', 'abc')).toBe(true)
    expect(isPlainSecretEntry('MAX_TOKENS', KEY)).toBe(true)
  })

  it('every event whose output can enter the conversation is flagged; the others are not', () => {
    for (const event of ['SessionStart', 'SubagentStart', 'UserPromptSubmit', 'UserPromptExpansion', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'Stop', 'SubagentStop', 'PostModelSwitch']) {
      const [h] = hooksFrom({ [event]: [{ hooks: [{ type: 'command', command: 'x' }] }] }, { source: 'user', file: '/s.json' })
      expect(h!.addsToContext, event).toBe(true)
    }
    for (const event of ['Notification', 'PreCompact', 'SessionEnd']) {
      const [h] = hooksFrom({ [event]: [{ hooks: [{ type: 'command', command: 'x' }] }] }, { source: 'user', file: '/s.json' })
      expect(h!.addsToContext, event).toBe(false)
    }
  })

  it('hookRun by type, hookTarget never shows arguments, broad allow rules', () => {
    expect(hookRun({ command: 'x' })).toEqual({ type: 'command', command: 'x' })
    expect(hookRun({ type: 'future' })).toEqual({ type: 'future' })
    expect(hookTarget({ type: 'command', command: 'npx -y lint-hook --fix' })).toBe('npx lint-hook')
    expect(hookTarget({ type: 'command', command: 'node /x/guard.js --secret-file a' })).toBe('node')
    expect(hookTarget({ type: 'http', url: 'https://a.example:8443/path?x=1' })).toBe('https://a.example:8443')
    expect(hookTarget({ type: 'mcp_tool', server: 's', tool: 't' })).toBe('s › t')
    expect(hookTarget({ type: 'prompt', prompt: 'long text' })).toBe('prompt')
    expect(ruleParts('Bash(npm run test:*)')).toEqual({ tool: 'Bash', pattern: 'npm run test:*' })
    for (const r of ['*', 'Bash', 'Bash(*)', 'Bash(:*)', 'PowerShell', 'Write', 'Edit(*)', 'WebFetch']) expect(isBroadAllow(r), r).toBe(true)
    for (const r of ['Bash(npm test)', 'Read', 'Edit(./src/**)', 'WebFetch(domain:example.com)', 'mcp__x']) expect(isBroadAllow(r), r).toBe(false)
  })

  it('the YAML subset of front matter hooks', () => {
    const y = frontmatterYaml('---\nname: a\nhooks:\n  PreToolUse:\n  - matcher: "Bash"\n    hooks:\n      - { type: command, command: "x y" }\n      - type: prompt\n        prompt: >\n          one\n          two\n---\nbody')
    expect(y).toEqual({ name: 'a', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'x y' }, { type: 'prompt', prompt: 'one two\n' }] }] } })
    expect(frontmatterYaml('no front matter')).toBeNull()
    // Plain text over several lines: the lines below indented more go on the same text; the next key is still read.
    expect(frontmatterYaml('---\ndescription: one\n  two\n\n  three\nlist:\n  - a\n    b\n  - 7\nhooks: {}\n---\n')).toEqual({ description: 'one two\nthree', list: ['a b', 7], hooks: {} })
  })

  it('json-edit: taking a child out and the change undone give the text back', () => {
    const text = '{\n  "a": [1, 2, 3],\n  "b": { "x": 1 }\n}\n'
    const root = jsonSpans(text)
    const after = withoutChild(text, nodeAt(root, ['a'])!, 2)
    expect(after).toBe('{\n  "a": [1, 2],\n  "b": { "x": 1 }\n}\n')
    const only = withoutChild(text, nodeAt(root, ['b'])!, 0)
    expect(JSON.parse(only).b).toEqual({})
    const change = textChange(text, after)
    expect(undoTextChange(after, change)).toBe(text)
    expect(() => jsonSpans('{ "a": 1, }')).toThrow()
  })
})
