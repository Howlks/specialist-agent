// Automatic mode: turning it on asks for confirmation, off only suggests, on applies the high-confidence profile (at
// most one switch every 10 minutes), a failure in the middle is undone, an unreadable file counts as off.
// Everything in a fake user home: the real ~/.claude and ~/.specialist-agent are not touched.
import { describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, utimesSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_HOOK_CONTEXT, UNDO_COMMAND, autoContext, hookContext, undoCommand } from '../../src/core/controller/hook.ts'
import { routerSkill } from '../../src/core/controller/router.ts'
import { confidentProfile, defaultProfiles, profileScore } from '../../src/core/controller/profiles.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { COMMANDS, checkFlags } from '../../src/cli/args.ts'
import { hookResponse } from '../../src/cli/commands/suggest.ts'
import { handleMessage } from '../../src/cli/mcp/server.ts'
import { createTools } from '../../src/cli/mcp/tools.ts'
import { makeHome, snapshot, write } from '../core/fake-home.ts'
import { t } from '../../src/core/texts.ts'
import { catalog } from '../core/fake-catalog.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli', 'main.ts')
type Home = ReturnType<typeof makeHome>

function run(home: Home, args: string[], { lang = 'en' }: { lang?: string } = {}) {
  const env = { ...process.env, NO_COLOR: '1', HOME: home.home, USERPROFILE: home.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SPECIALIST_LANG: lang }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: home.project, input: '', timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

const stateFile = (home: Home) => join(home.home, '.specialist-agent', 'controlador.json')
const readState = (home: Home) => JSON.parse(readFileSync(stateFile(home), 'utf8'))
const turnOn = (home: Home, state: object = { automatico: true, desde: '2026-01-01T00:00:00.000Z' }) => write(stateFile(home), state)
const prompt = (text: string) => JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: text })
const VIDEO = 'edit a video with captions using remotion'
const WEB = 'build a web page with react and tailwind css'

/** A controller with the clock in hand: move `clock.now` forward to pass time. */
function withClock(home: Home) {
  const clock = { now: new Date('2026-06-01T12:00:00.000Z') }
  const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog, now: () => clock.now })
  return { clock, ctl }
}
const minutes = (d: Date, n: number) => new Date(d.getTime() + n * 60_000)
const active = (home: Home) => createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog }).library.read().profiles.claude?.active

describe('auto command arguments', () => {
  it('command, the automatic alias and the --yes option', () => {
    expect(COMMANDS.auto).toBe('auto')
    expect(COMMANDS.automatic).toBe('auto')
    expect(COMMANDS.automatico).toBeUndefined()
    expect(COMMANDS['automático']).toBeUndefined()
    expect(() => checkFlags('auto', { yes: true })).not.toThrow()
    expect(() => checkFlags('auto', { simulate: true })).toThrow()
  })
})

describe('auto on, off and status', { timeout: 60000 }, () => {
  it('on asks for confirmation: without a terminal and without --yes, it does not write and exits with 1', () => {
    const home = makeHome()
    const r = run(home, ['auto', 'on'])
    expect(r.code).toBe(1)
    expect(r.out).toContain('Nothing changed')
    expect(existsSync(stateFile(home))).toBe(false)
  })

  it('with --yes (the confirmation in advance) writes the flag and the date; status shows it; off goes back to the default', () => {
    const home = makeHome()
    expect(run(home, ['auto', 'status']).out).toContain('Automatic mode off')
    const on = run(home, ['auto', 'on', '--yes'])
    expect(on.code, on.err).toBe(0)
    expect(on.out).toContain('profile --restore')
    const e = readState(home)
    expect(e.automatico).toBe(true)
    expect(new Date(e.desde).toISOString()).toBe(e.desde)
    expect(run(home, ['auto', 'status']).out).toContain('Automatic mode on')
    expect(run(home, ['automatic', 'enable', '-y']).out).toContain('already on')
    expect(readState(home).desde).toBe(e.desde)
    const off = run(home, ['auto', 'off'])
    expect(off.code, off.err).toBe(0)
    expect(readState(home).automatico).toBe(false)
    expect(run(home, ['auto', 'off']).out).toContain('already off')
  })

  it('on only touches controlador.json: the rest of the user folder stays the same', () => {
    const home = makeHome()
    const before = snapshot(home.root)
    expect(run(home, ['auto', 'on', '--yes']).code).toBe(0)
    const after = snapshot(home.root)
    expect(Object.keys(after).filter((f) => before[f] !== after[f])).toEqual(['home/.specialist-agent/controlador.json'])
  })

  it('a missing or unknown action is a usage error; Portuguese text with SPECIALIST_LANG=pt', () => {
    const home = makeHome()
    expect(run(home, ['auto']).code).toBe(1)
    expect(run(home, ['auto', 'maybe']).err).toContain('Unknown action')
    expect(run(home, ['auto', 'status'], { lang: 'pt' }).out).toContain('Modo automático desligado')
    expect(run(home, ['auto', 'on'], { lang: 'pt' }).out).toContain('Nada mudou')
    expect(run(home, ['auto', 'on', '--yes'], { lang: 'pt' }).out).toContain('Modo automático ligado')
    expect(run(home, ['help', 'auto']).out).toContain('profile --restore')
  })
})

describe('high confidence in a profile', () => {
  const profiles = defaultProfiles(catalog)
  it('needs 2 points and a clear lead over the runner-up', () => {
    expect(confidentProfile(profiles, VIDEO)?.id).toBe('video')
    expect(confidentProfile(profiles, WEB)?.id).toBe('web')
    // a single weak word (1 point), two tied areas, or nothing that fits: no confidence
    expect(confidentProfile(profiles, 'remotion')).toBeNull()
    expect(confidentProfile(profiles, 'build a web game')).toBeNull()
    expect(confidentProfile(profiles, 'zzqx wvut qqq')).toBeNull()
    expect(confidentProfile(profiles, '')).toBeNull()
    const video = profiles.find((p) => p.id === 'video')!
    expect(profileScore(video, 'video')).toBe(2)
    expect(profileScore(video, 'remotion')).toBe(1)
  })
})

describe('the hook with automatic mode', { timeout: 60000 }, () => {
  it('off (the default) only suggests: the disk does not change and no controlador.json is born', () => {
    const home = makeHome()
    const { ctl } = withClock(home)
    ctl.store(['remotion-video'], { ai: 'claude' })
    const before = snapshot(home.root)
    const output = hookResponse(prompt(VIDEO), () => withClock(home).ctl)
    const text: string = JSON.parse(output).hookSpecificOutput.additionalContext
    expect(text).toContain('Suggested profile: video')
    expect(text).not.toContain('automatic mode')
    expect(snapshot(home.root)).toEqual(before)
    expect(existsSync(stateFile(home))).toBe(false)
  })

  it('on applies the profile the way the profile command does and tells the AI, in English, what happened and how to undo', () => {
    const home = makeHome()
    const { ctl } = withClock(home)
    ctl.store(['remotion-video'], { ai: 'claude' })
    ctl.pin(['caveman'])
    turnOn(home)
    const projectBefore = snapshot(home.project)
    const output = hookResponse(prompt(VIDEO), () => withClock(home).ctl)
    const j = JSON.parse(output)
    expect(j.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
    const text: string = j.hookSpecificOutput.additionalContext
    expect(text.length).toBeLessThanOrEqual(MAX_HOOK_CONTEXT)
    expect(text).toContain('"video"')
    expect(text).toMatch(/next conversation/)
    expect(text).toMatch(/MCP connectors and skills load at the start/)
    expect(text).toContain('load_skill')
    expect(text).toContain(UNDO_COMMAND)
    expect(UNDO_COMMAND).toBe('specialist-context profile --restore')
    // the disk changed as with the profile command: what fits came back, what does not went out, the pinned and the project stayed
    expect(active(home)).toBe('video')
    expect(existsSync(join(home.home, '.claude', 'skills', 'remotion-video', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(false)
    expect(existsSync(join(home.home, '.claude', 'skills', 'caveman', 'SKILL.md'))).toBe(true)
    expect(snapshot(home.project)).toEqual(projectBefore)
    // notes the switch, keeping the rest of the state
    const e = readState(home)
    expect(e.automatico).toBe(true)
    expect(e.desde).toBe('2026-01-01T00:00:00.000Z')
    expect(e.ultimaTroca).toBe('2026-06-01T12:00:00.000Z')
    // and profile --restore undoes everything
    expect(run(home, ['profile', '--restore']).code).toBe(0)
    expect(active(home)).toBeUndefined()
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })

  it('for real, through the terminal: the hook applies and answers in the Claude Code format', () => {
    const home = makeHome()
    turnOn(home)
    const env = { ...process.env, NO_COLOR: '1', HOME: home.home, USERPROFILE: home.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SPECIALIST_LANG: 'en' }
    const p = spawnSync(process.execPath, [MAIN, 'suggest', '--hook'], { encoding: 'utf8', env, cwd: home.project, input: prompt(VIDEO), timeout: 60000 })
    expect(p.status).toBe(0)
    expect(JSON.parse(p.stdout).hookSpecificOutput.additionalContext).toContain(UNDO_COMMAND)
    expect(active(home)).toBe('video')
  })

  it('without high confidence, or with the profile already active, it only suggests (nothing changes)', () => {
    const home = makeHome()
    turnOn(home)
    const { ctl } = withClock(home)
    ctl.store(['remotion-video'], { ai: 'claude' })
    const before = snapshot(home.root)
    const text = (p: string) => JSON.parse(hookResponse(prompt(p), () => withClock(home).ctl) || '{"hookSpecificOutput":{"additionalContext":""}}').hookSpecificOutput.additionalContext as string
    expect(text('remotion')).not.toContain('automatic mode')
    expect(text('build a web game')).not.toContain('automatic mode')
    expect(snapshot(home.root)).toEqual(before)
    // already applied: the second message of the same subject does not switch again
    expect(text(VIDEO)).toContain('automatic mode')
    const after = snapshot(home.root)
    expect(text(VIDEO)).not.toContain('automatic mode')
    expect(snapshot(home.root)).toEqual(after)
  })

  it('respects the 10 minutes: does not switch before, switches after', () => {
    const home = makeHome()
    turnOn(home)
    const { ctl, clock } = withClock(home)
    const say = (p: string) => hookResponse(prompt(p), () => ctl)
    expect(say(VIDEO)).toContain('automatic mode')
    expect(active(home)).toBe('video')
    clock.now = minutes(clock.now, 9)
    const early = say(WEB)
    expect(early).not.toContain('automatic mode')
    expect(active(home)).toBe('video')
    expect(readState(home).ultimaTroca).toBe('2026-06-01T12:00:00.000Z')
    clock.now = minutes(clock.now, 2)
    expect(JSON.parse(say(WEB)).hookSpecificOutput.additionalContext).toContain('"web"')
    expect(active(home)).toBe('web')
    expect(readState(home).ultimaTroca).toBe(clock.now.toISOString())
  })

  it('a failure in the middle undoes what it did, does not say it applied and leaves no active profile', () => {
    const home = makeHome()
    turnOn(home)
    const { ctl, clock } = withClock(home)
    ctl.store(['remotion-video'], { ai: 'claude' })
    const snap = () => snapshot(home.root, (rel) => rel.endsWith('.sa-bak') || rel.endsWith('controlador.json'))
    const before = snap()
    // the first skill goes out (done); the second fails in the middle
    const real = ctl.library.store
    let n = 0
    const spy = vi.spyOn(ctl.library, 'store').mockImplementation((item) => {
      if (++n === 2) throw new Error('disk full')
      return real(item)
    })
    const output = hookResponse(prompt(VIDEO), () => ctl)
    spy.mockRestore()
    expect(n).toBeGreaterThanOrEqual(2)
    expect(output).not.toContain('automatic mode')
    expect(output).not.toContain(UNDO_COMMAND)
    expect(ctl.library.read().profiles.claude).toBeUndefined()
    expect(snap()).toEqual(before)
    expect(readState(home).ultimaTroca).toBeUndefined()
    // the failure counts for the cooldown too: it does not repeat on every message
    expect(readState(home).ultimaFalha).toBe(clock.now.toISOString())
    expect(ctl.applyAuto('video', 'claude')).toEqual({ applied: false, reason: 'cooldown' })
    // after the cooldown and without the error, it applies
    clock.now = minutes(clock.now, 11)
    expect(hookResponse(prompt(VIDEO), () => ctl)).toContain('automatic mode')
  })

  it('a failure with a previous profile active: the previous profile state comes back', () => {
    const home = makeHome()
    const { ctl, clock } = withClock(home)
    ctl.applyProfile('web', 'claude')
    turnOn(home)
    const before = ctl.library.read()
    // The manifest keeps the order and the time of the entries: it is compared by content, not by text.
    const snap = () => snapshot(home.root, (rel) => rel.endsWith('.sa-bak') || rel.endsWith('controlador.json') || rel.endsWith('manifesto.json'))
    const stored = () => ctl.library.read().stored.map((g) => g.id).sort()
    const snapBefore = snap()
    const storedBefore = stored()
    clock.now = minutes(clock.now, 30)
    const real = ctl.library.unstore
    // only the first return fails (the skill's place was taken); the way back, afterwards, works
    let n = 0
    vi.spyOn(ctl.library, 'unstore').mockImplementation((g) => {
      if (++n === 1) throw new Error('place taken')
      return real(g)
    })
    const r = ctl.applyAuto('video', 'claude')
    vi.restoreAllMocks()
    expect(n).toBeGreaterThan(1)
    expect(r).toMatchObject({ applied: false, reason: 'failed' })
    expect(ctl.library.read().profiles).toEqual(before.profiles)
    expect(snap()).toEqual(snapBefore)
    expect(stored()).toEqual(storedBefore)
  })

  it('never touches a pinned item nor a project item, and does not apply an unknown profile', () => {
    const home = makeHome()
    turnOn(home)
    const { ctl } = withClock(home)
    ctl.pin(['frontend-ui', 'sql-helper'])
    const projectBefore = snapshot(home.project)
    expect(hookResponse(prompt(VIDEO), () => ctl)).toContain('automatic mode')
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home.home, '.claude', 'skills', 'sql-helper', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home.home, '.claude', 'skills', 'caveman', 'SKILL.md'))).toBe(false)
    expect(snapshot(home.project)).toEqual(projectBefore)
    expect(() => ctl.applyAuto('missing', 'claude')).toThrow(/Unknown profile/)
  })
})

describe('an unreadable state file counts as off', { timeout: 60000 }, () => {
  it.each([['broken JSON', '{ unreadable'], ['automatico as text', '{"automatico":"true"}'], ['a top level that is not an object', '[true]'], ['automatico false', '{"automatico":false}']])('%s: only suggests and status says off', (_n, text) => {
    const home = makeHome()
    const { ctl } = withClock(home)
    ctl.store(['remotion-video'], { ai: 'claude' })
    write(stateFile(home), text)
    const before = snapshot(home.root)
    const output = hookResponse(prompt(VIDEO), () => withClock(home).ctl)
    expect(JSON.parse(output).hookSpecificOutput.additionalContext).toContain('Suggested profile: video')
    expect(snapshot(home.root)).toEqual(before)
    expect(run(home, ['auto', 'status']).out).toContain('Automatic mode off')
  })

  it('turning it on over an unreadable file rewrites it (it is our file) and it counts as on', () => {
    const home = makeHome()
    write(stateFile(home), '{ unreadable')
    expect(run(home, ['auto', 'on', '--yes']).code).toBe(0)
    expect(readState(home).automatico).toBe(true)
  })
})

describe('activate_profile in the MCP connector', { timeout: 60000 }, () => {
  async function connector(ctl: ReturnType<typeof createController>) {
    const tools = createTools({ controller: () => ctl, ai: () => 'claude' })
    const options = { compact: false, client: () => 'claude' as const }
    return async (name: string) => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'activate_profile', arguments: { name } } }, tools, 'v1', options)) as any).result.content[0].text)
  }

  it('off only simulates and returns the command; on really applies and says how to undo', async () => {
    const home = makeHome()
    const { ctl, clock } = withClock(home)
    const call = await connector(ctl)
    const before = snapshot(home.root)
    const simulated = await call('video')
    expect(simulated.command).toBe('specialist-context profile video --ai claude')
    expect(simulated.applied).toBeUndefined()
    expect(snapshot(home.root)).toEqual(before)

    turnOn(home)
    const real = await call('video')
    expect(real.applied).toBe(true)
    expect(real.profile).toBe('video')
    expect(real.undo).toBe(UNDO_COMMAND)
    expect(real.notice).toContain(UNDO_COMMAND)
    expect(real.notice).toContain('load_skill')
    expect(real.command).toBeUndefined()
    expect(active(home)).toBe('video')
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(false)

    // another switch within the 10 minutes: only simulates, with the notice
    const early = await call('web')
    expect(early.applied).toBeUndefined()
    expect(early.command).toBe('specialist-context profile web --ai claude')
    expect(early.notice).toMatch(/10 minutes/)
    expect(active(home)).toBe('video')
    // the profile that is already active is not applied again
    clock.now = minutes(clock.now, 20)
    expect((await call('video')).notice).toMatch(/already active/)
  })

  it('a failure in the middle undoes and returns an error, without saying it applied', async () => {
    const home = makeHome()
    turnOn(home)
    const { ctl } = withClock(home)
    const call = await connector(ctl)
    const real = ctl.library.store
    let n = 0
    vi.spyOn(ctl.library, 'store').mockImplementation((item) => {
      if (++n === 2) throw new Error('disk full')
      return real(item)
    })
    const r = await call('video')
    vi.restoreAllMocks()
    expect(r.error).toMatch(/undid/)
    expect(r.applied).toBeUndefined()
    expect(ctl.library.read().profiles.claude).toBeUndefined()
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })
})

describe('the AI notice text', () => {
  it('is in English, short and carries the profile and the undo command', () => {
    const text = autoContext('video')
    expect(text.length).toBeLessThanOrEqual(MAX_HOOK_CONTEXT)
    expect(text).toContain('"video"')
    expect(text.endsWith(UNDO_COMMAND)).toBe(true)
    expect(autoContext('x'.repeat(32)).endsWith(UNDO_COMMAND)).toBe(true)
  })
})

describe('fixes from the automatic mode review', { timeout: 60000 }, () => {
  const connectorOf = (ctl: ReturnType<typeof createController>, ai: 'claude' | 'cursor' | 'codex') => {
    const tools = createTools({ controller: () => ctl, ai: () => ai })
    const options = { compact: false, client: () => ai }
    return async (name: string) => JSON.parse(((await handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'activate_profile', arguments: { name } } }, tools, 'v1', options)) as any).result.content[0].text)
  }

  it('outside Claude Code, the undo and the notice carry --ai, and its command really restores', async () => {
    const home = makeHome()
    turnOn(home)
    const { ctl } = withClock(home)
    const r = await connectorOf(ctl, 'cursor')('video')
    expect(r.applied).toBe(true)
    expect(r.undo).toBe(`${UNDO_COMMAND} --ai cursor`)
    expect(r.notice).toContain(`${UNDO_COMMAND} --ai cursor`)
    expect(ctl.library.read().profiles.cursor?.active).toBe('video')
    expect(ctl.restore('claude')).toBeNull()
    expect(ctl.restore('cursor')).not.toBeNull()
    expect(ctl.library.read().profiles.cursor).toBeUndefined()
    expect(undoCommand('codex')).toBe(`${UNDO_COMMAND} --ai codex`)
    expect(undoCommand('claude')).toBe(UNDO_COMMAND)
  })

  it('turning it off in the middle of the switch undoes what was done and does not turn the mode back on', () => {
    const home = makeHome()
    turnOn(home)
    const { ctl } = withClock(home)
    const other = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog })
    const real = ctl.library.store
    let n = 0
    vi.spyOn(ctl.library, 'store').mockImplementation((item) => {
      if (++n === 1) other.disableAuto()
      return real(item)
    })
    const r = ctl.applyAuto('video', 'claude')
    vi.restoreAllMocks()
    expect(r).toMatchObject({ applied: false, reason: 'off' })
    expect(readState(home)).toEqual({ automatico: false })
    expect(ctl.library.read().profiles.claude).toBeUndefined()
    expect(existsSync(join(home.home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'))).toBe(true)
  })

  it('the lock between processes: with another switch in progress it does not switch; a forgotten lock goes; the lock is released at the end', async () => {
    const home = makeHome()
    turnOn(home)
    const { ctl, clock } = withClock(home)
    const lock = join(home.home, '.specialist-agent', 'controlador.lock')
    write(lock, '999999')
    const before = snapshot(home.root)
    expect(ctl.applyAuto('video', 'claude')).toMatchObject({ applied: false, reason: 'busy' })
    expect(snapshot(home.root)).toEqual(before)
    // through the connector, the notice says there is another switch in progress and nothing changes
    const notice = await connectorOf(ctl, 'claude')('video')
    expect(notice.applied).toBeUndefined()
    expect(notice.notice).toMatch(/in progress/)
    // a stale lock (dead process): it is removed and the switch happens
    const old = new Date(Date.now() - 10 * 60_000)
    utimesSync(lock, old, old)
    expect(ctl.applyAuto('video', 'claude').applied).toBe(true)
    expect(existsSync(lock)).toBe(false)
    expect(clock.now).toBeTruthy()
  })

  it('the switch mark is written before touching the folders: if it does not write, nothing moves', () => {
    const home = makeHome()
    turnOn(home)
    const { ctl } = withClock(home)
    // a folder in place of the temporary file makes writing controlador.json fail, with the file still readable
    mkdirSync(`${stateFile(home)}.${process.pid}.sa-tmp`)
    const before = snapshot(home.home, (rel) => rel.endsWith('.sa-tmp'))
    expect(ctl.applyAuto('video', 'claude')).toMatchObject({ applied: false, reason: 'failed' })
    expect(snapshot(home.home, (rel) => rel.endsWith('.sa-tmp'))).toEqual(before)
    expect(ctl.library.read().profiles.claude).toBeUndefined()
  })

  it('one generic word alone gives no high confidence', () => {
    const profiles = defaultProfiles(catalog)
    for (const task of ['update the docs', 'rode no ambiente local', 'rode isso local', 'explain the auto option', 'abre o terminal', 'fix the terminal colors']) expect(confidentProfile(profiles, task), task).toBeNull()
    expect(confidentProfile(profiles, VIDEO)?.id).toBe('video')
  })

  it('the hook, with the mode on, does not invite calling activate_profile, and the router tells the truth', () => {
    const s = { items: [{ id: 'claude:skill:x' }], profile: { id: 'web' } }
    expect(hookContext(s)).toContain('activate_profile')
    expect(hookContext(s, { auto: true })).not.toContain('activate_profile')
    expect(routerSkill()).toMatch(/automatic mode/)
  })

  it('the confirmation of on explains the hook and activate_profile applying for real in any AI', () => {
    const before = process.env.SPECIALIST_LANG
    try {
      process.env.SPECIALIST_LANG = 'pt'
      const pt = t().auto.confirmOn('specialist-context')
      for (const x of ['activate_profile', 'Cursor', 'Codex', '--ai', 'confiança']) expect(pt).toContain(x)
      process.env.SPECIALIST_LANG = 'en'
      const en = t().auto.confirmOn('specialist-context')
      for (const x of ['activate_profile', 'Cursor', 'Codex', '--ai', 'confidence']) expect(en).toContain(x)
    } finally {
      if (before === undefined) delete process.env.SPECIALIST_LANG
      else process.env.SPECIALIST_LANG = before
    }
    expect(run(makeHome(), ['help', 'auto']).out).toContain('activate_profile')
  })
})
