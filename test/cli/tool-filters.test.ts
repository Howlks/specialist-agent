// `context --tools`, the result of a profile and `activate_profile` with a profile that keeps only some tools of a server,
// in both languages, on a fake home.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { checkFlags, parseArgs } from '../../src/cli/args.ts'
import { context } from '../../src/cli/commands/context.ts'
import { profile } from '../../src/cli/commands/profile.ts'
import { createTools, prune } from '../../src/cli/mcp/tools.ts'
import { measurementKey } from '../../src/core/node/controller/adapter.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { makeHome, snapshot, write } from '../core/fake-home.ts'

const PLAYWRIGHT = { type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] }

function setUp() {
  const h = makeHome()
  const root = join(h.home, '.specialist-agent')
  const tools = ['browser_navigate', 'browser_click', 'browser_pdf_save'].map((name) => ({ name, description: `Does ${name}` }))
  // By hand, with no final line break and a rule of the person: --restore gives back these same bytes.
  write(join(h.home, '.claude', 'settings.json'), '{ "permissions": {"deny": [ "Read(./.env)" ]} }')
  write(join(root, 'profiles.json'), { version: 1, router: false, profiles: { shots: { name: 'Shots', keywords: ['zzz'], tools: { playwright: ['browser_navigate', 'gone'], postgres: ['query'], figma: ['get'] } } } })
  write(join(root, 'mcp-measurements.json'), { [measurementKey(PLAYWRIGHT)]: { at: '2026-12-25T00:00:00.000Z', tools } })
  const ctl = () => createController({ home: h.home, project: h.project, env: {}, os: 'linux', catalog: null })
  /** Runs a command in a language; the output in one line of plain text. */
  const run = async (lang: 'pt' | 'en', command: typeof profile | ((c: ReturnType<typeof ctl>, rest: string[], f: Parameters<typeof context>[1]) => Promise<number>), ...args: string[]) => {
    vi.stubEnv('SPECIALIST_LANG', lang)
    const lines: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')))
    try {
      const { positional, flags } = parseArgs(args)
      const code = await command(ctl(), positional, flags)
      return { code, out: lines.join('\n').replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ') }
    } finally {
      log.mockRestore()
    }
  }
  const show = (c: ReturnType<typeof ctl>, _: string[], f: Parameters<typeof context>[1]) => context(c, f)
  const photo = () => snapshot(h.root, (rel) => rel.startsWith('home/.specialist-agent') || rel.endsWith('.sa-bak'))
  return { h, ctl, run, show, photo }
}

afterEach(() => vi.unstubAllEnvs())

describe('a profile with tools in the terminal and in the connector', { timeout: 60000 }, () => {
  it('context --tools: a line per tool before and after the profile, not measured, and a name that is not there', async () => {
    const { run, show } = setUp()
    expect(() => parseArgs(['context', '--tools'])).toThrow(/--tools/)
    expect(() => checkFlags('profile', { tools: 'x' })).toThrow(/tools/)
    const before = (await run('pt', show, '--tools', 'playwright')).out
    expect(before).toMatch(/browser_click ligada/)
    expect(before).toContain('Ligadas 3 de 3')
    expect(before).toContain('o ganho é pequeno')
    expect((await run('en', profile, 'shots')).code).toBe(0)
    const after = (await run('en', show, '--tools', 'Playwright')).out
    expect(after).toMatch(/browser_navigate on .*browser_click off/)
    expect(after).toContain('On 1 of 3')
    expect(after).toContain('fewer with the filter')
    expect((await run('en', show, '--ai', 'claude')).out).toMatch(/playwright 1\/3/)
    expect((await run('en', show, '--tools', 'figma')).out).toContain('context --measure')
    await expect(run('en', show, '--tools', 'nope')).rejects.toThrow(/nope/)
  })

  it('the profile says what leaves, what it did not find and what stays whole; --restore gives the files back', async () => {
    const { run, photo } = setUp()
    const before = photo()
    const dry = (await run('pt', profile, 'shots', '--simulate')).out
    expect(dry).toContain('Ferramentas de playwright: ficam 1 de 3 (browser_navigate)')
    expect(dry).toMatch(/Desliga: browser_click \(~\d+\), browser_pdf_save \(~\d+\)/)
    expect(dry).toContain('playwright não tem: gone')
    expect(dry).toMatch(/postgres fica inteiro \(~\d+ tokens\): ainda não medido/)
    expect(photo()).toEqual(before)
    expect((await run('en', profile, 'shots', '--ai', 'cursor', '--simulate')).out).toMatch(/figma stays whole \(.*\): this version does not filter tools in Cursor/)
    await run('en', profile, 'shots')
    const back = await run('en', profile, '--restore')
    expect(back.code).toBe(0)
    expect(back.out).toContain('Tools of playwright: every tool the profile had turned off comes back')
    expect(photo()).toEqual(before)
  })

  it('says why a connector stays whole in the other AIs, in both languages', async () => {
    const { h, run } = setUp()
    write(join(h.home, '.config', 'opencode', 'opencode.json'), { mcp: { playwright: { type: 'local', command: ['npx', '@playwright/mcp@latest'] } }, permission: { playwright_browser_click: 'ask' } })
    write(join(h.home, '.config', 'Code', 'User', 'mcp.json'), { servers: { playwright: PLAYWRIGHT } })
    expect((await run('en', profile, 'shots', '--ai', 'opencode')).out).toContain('the file of OpenCode already has permissions of yours for its tools')
    expect((await run('pt', profile, 'shots', '--ai', 'opencode', '--simulate')).out).toContain('o arquivo do OpenCode já tem permissões suas para as ferramentas dele')
    expect((await run('en', profile, 'shots', '--ai', 'vscode')).out).toContain('that does not filter tools')
    expect((await run('pt', profile, 'shots', '--ai', 'vscode', '--simulate')).out).toContain('que não filtra ferramentas')
  })

  it('activate_profile returns filtered and unfiltered, simulated and applied; compact mode drops them when empty', async () => {
    const { h, ctl } = setUp()
    const before = snapshot(h.root)
    const tools = createTools({ controller: ctl, ai: () => 'claude' })
    const answer = { filtered: [{ connector: 'playwright', enabled: 1, total: 3 }], unfiltered: [{ connector: 'postgres', reason: 'not-measured' }] }
    expect(await tools.activate_profile!({ name: 'shots' })).toMatchObject(answer)
    expect(snapshot(h.root)).toEqual(before)
    const plain = prune(await tools.activate_profile!({ name: 'web' }))
    expect(plain).not.toHaveProperty('filtered')
    expect(plain).not.toHaveProperty('unfiltered')
    ctl().enableAuto()
    expect(await tools.activate_profile!({ name: 'shots' })).toMatchObject({ applied: true, ...answer })
  })
})
