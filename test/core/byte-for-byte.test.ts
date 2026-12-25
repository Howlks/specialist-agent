// Files of the AIs in many layouts: what goes out and comes back, and what the controller creates and removes, leaves
// each file with the same bytes (docs/areas/controller.md, Library).
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { appendTable, removeTable, setKey } from '../../src/core/controller/toml.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { makeHome, removeRouter, write } from './fake-home.ts'

const NOW = () => new Date('2026-12-20T12:00:00Z')
const read = (f: string) => readFileSync(f, 'utf8')

function fresh() {
  const home = makeHome()
  const make = () => createController({ home: home.home, project: home.project, env: {}, os: 'linux', now: NOW })
  return { ctl: make(), config: join(home.home, '.codex', 'config.toml'), settings: join(home.home, '.claude', 'settings.json') }
}

const BLENDER = '[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]'
const CONFIGS: [string, string][] = [
  ['no line break at the end', BLENDER],
  ['one line break at the end', `${BLENDER}\n`],
  ['blank lines at the end', `${BLENDER}\n\n\n\n`],
  ['spaces at the end', `${BLENDER}\n  \n`],
  ['CRLF', `# mine\r\n${BLENDER.replace(/\n/g, '\r\n')}\r\n`],
  ['CRLF without the last line break', `model = "x"\r\n\r\n${BLENDER.replace(/\n/g, '\r\n')}`],
  ['mixed line breaks', 'model = "x"\r\n\n[mcp_servers.blender]\ncommand = "uvx"\r\nargs = ["blender-mcp"]\n'],
  ['a comment and spaces on the line of the value', '[mcp_servers.blender]\ncommand = "uvx"\n  enabled   =  true   # my note\n'],
  ['a comment at the end', `${BLENDER}\n\n# the end`],
  ['a server that is only a header at the end', '[mcp_servers.other]\ncommand = "a"\n[mcp_servers.blender]\ncommand = "uvx"\n[tools]'],
]

describe('Codex config.toml: the same bytes again', { timeout: 30000 }, () => {
  it.each(CONFIGS)('%s: a server stored and returned, with the connector created and removed', (_, text) => {
    const { ctl, config } = fresh()
    write(config, text)
    const [out] = ctl.store(['codex:mcp:blender'])
    expect(out!.errors).toEqual([])
    expect(read(config)).toContain('[mcp_servers.specialist-context]')
    expect(ctl.unstore(['codex:mcp:blender'])[0]!.errors).toEqual([])
    removeRouter(ctl)
    expect(read(config)).toBe(text)
  })

  it('what the person adds after the connector stays, with its own end of file', () => {
    const { ctl, config } = fresh()
    write(config, BLENDER)
    ctl.store(['codex:mcp:blender'])
    write(config, `${read(config)}\n[tools]\nweb = true\n\n`)
    ctl.unstore(['codex:mcp:blender'])
    removeRouter(ctl)
    expect(read(config)).toBe(`${BLENDER}\n\n[tools]\nweb = true\n\n`)
  })

  it('setKey touches one line only, also in a file with mixed line breaks', () => {
    const text = 'a = 1\r\n[t]\nx = 1 # one\r\ny = 2'
    expect(setKey(text, ['t'], 'x', '5')).toBe('a = 1\r\n[t]\nx = 5 # one\r\ny = 2')
    expect(setKey(text, ['t'], 'y', null)).toBe('a = 1\r\n[t]\nx = 1 # one')
    expect(setKey('[t]', ['t'], 'x', '1')).toBe('[t]\nx = 1')
    expect(setKey('[t]\nx = 1', ['t'], 'x', null)).toBe('[t]')
  })

  it('appendTable keeps the whole text before it, and removeTable the rest', () => {
    const text = 'a = 1\r\nb = 2\n'
    const added = appendTable(text, ['t'], { x: 1 })
    expect(added.startsWith(text)).toBe(true)
    expect(removeTable(added, ['t'])).toBe(text)
    expect(removeTable('a = 1\r\n[t]\nx = 1\n[u]\r\ny = 1\n', ['t'])).toBe('a = 1\r\n[u]\r\ny = 1\n')
  })
})

const SETTINGS: [string, string][] = [
  ['two spaces', '{\n  "enabledPlugins": {\n    "vid@mkt": true,\n    "hooky@mkt": true\n  },\n  "theme": "dark"\n}\n'],
  ['one line', '{"enabledPlugins":{"vid@mkt":true},"theme":"dark"}'],
  ['one line with spaces', '{ "enabledPlugins": { "vid@mkt": true }, "theme": "dark" }\n'],
  ['tabs, CRLF and no last line break', '{\r\n\t"theme": "dark",\r\n\t"enabledPlugins": {\r\n\t\t"vid@mkt": true\r\n\t}\r\n}'],
  ['lists on one line', '{\n  "permissions": { "allow": ["Bash(ls:*)", "Read"] },\n  "enabledPlugins": { "vid@mkt": true }\n}\n'],
  ['comments', '{\n  // mine\n  "enabledPlugins": {\n    "vid@mkt": true, // video\n  },\n}\n'],
  ['no enabledPlugins', '{\n  "theme": "dark"\n}\n'],
  ['no enabledPlugins, one line', '{"theme":"dark"}'],
  ['an empty enabledPlugins', '{\n  "enabledPlugins": {},\n  "theme": "dark"\n}\n'],
  ['an empty object', '{}'],
  ['an empty object with a line break', '{}\n'],
  ['another plugin only', '{\n  "enabledPlugins": {\n    "hooky@mkt": true\n  }\n}\n'],
]

describe("Claude Code's settings.json: the same bytes again", { timeout: 30000 }, () => {
  it.each(SETTINGS)('%s: a plugin stored and returned', (_, text) => {
    const { ctl, settings } = fresh()
    write(settings, text)
    expect(ctl.store(['claude:plugin:vid@mkt'], { ai: 'claude' })[0]!.errors).toEqual([])
    expect(ctl.items('claude').find((i) => i.id === 'claude:plugin:vid@mkt')!.enabled).toBe(false)
    expect(ctl.unstore(['vid@mkt'], { ai: 'claude' })[0]!.errors).toEqual([])
    expect(read(settings)).toBe(text)
  })

  it('a settings.json that did not exist does not stay behind', () => {
    const { ctl, settings } = fresh()
    rmSync(settings)
    ctl.store(['claude:plugin:vid@mkt'], { ai: 'claude' })
    expect(existsSync(settings)).toBe(true)
    ctl.unstore(['vid@mkt'], { ai: 'claude' })
    expect(existsSync(settings)).toBe(false)
  })

  it.each([
    ['the first one comes back first', ['vid@mkt', 'hooky@mkt']],
    ['the last one comes back first', ['hooky@mkt', 'vid@mkt']],
  ])('two plugins without enabledPlugins: %s', (_, order) => {
    const { ctl, settings } = fresh()
    const text = '{\n  "theme": "dark"\n}\n'
    write(settings, text)
    ctl.store(['vid@mkt'], { ai: 'claude' })
    ctl.store(['hooky@mkt'], { ai: 'claude' })
    for (const p of order) ctl.unstore([p], { ai: 'claude' })
    expect(read(settings)).toBe(text)
  })

  it('what the person wrote in a file the controller created stays', () => {
    const { ctl, settings } = fresh()
    rmSync(settings)
    ctl.store(['claude:plugin:vid@mkt'], { ai: 'claude' })
    write(settings, { ...JSON.parse(read(settings)), theme: 'dark' })
    ctl.unstore(['vid@mkt'], { ai: 'claude' })
    expect(JSON.parse(read(settings))).toEqual({ theme: 'dark' })
  })
})