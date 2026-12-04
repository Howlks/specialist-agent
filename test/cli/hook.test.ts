// The Claude Code per-message hook: suggest, suggest --hook, the hook command (on, off, status) and the plugin hook.
// Everything in a fake user home: the real ~/.claude is not touched.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOOK_COMMAND, MAX_HOOK_CONTEXT, PORTABLE_HOOK_COMMAND, hookContext, hookPrompt } from '../../src/core/controller/hook.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { COMMANDS, checkFlags, parseArgs } from '../../src/cli/args.ts'
import { hookResponse } from '../../src/cli/commands/suggest.ts'
import { makeHome, snapshot, write } from '../core/fake-home.ts'
import { catalog } from '../core/fake-catalog.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MAIN = join(ROOT, 'src', 'cli', 'main.ts')
type Home = ReturnType<typeof makeHome>

/** Runs the real terminal with the fake home as the user's home and the fake project as the current folder. */
function run(home: Home, args: string[], { input = '', lang = 'en' }: { input?: string; lang?: string } = {}) {
  const env = { ...process.env, NO_COLOR: '1', HOME: home.home, USERPROFILE: home.home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SPECIALIST_LANG: lang }
  const p = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', env, cwd: home.project, input, timeout: 60000 })
  return { code: p.status, out: p.stdout, err: p.stderr }
}

const controller = (home: Home) => createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog })
const prompt = (text: string) => JSON.stringify({ session_id: 's', hook_event_name: 'UserPromptSubmit', prompt: text })

/** A home with the video skill stored in the library. */
function homeWithStored() {
  const home = makeHome()
  controller(home).store(['remotion-video'], { ai: 'claude' })
  return home
}

describe('suggest --hook: format and silence', { timeout: 60000 }, () => {
  it('answers in the Claude Code UserPromptSubmit format, with ids and up to 600 characters, in English', () => {
    const home = homeWithStored()
    const output = hookResponse(prompt('edit a video with captions using remotion'), () => controller(home))
    const j = JSON.parse(output)
    expect(Object.keys(j)).toEqual(['hookSpecificOutput'])
    expect(j.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
    const text: string = j.hookSpecificOutput.additionalContext
    expect(text.length).toBeLessThanOrEqual(MAX_HOOK_CONTEXT)
    expect(text).toContain('claude:skill:remotion-video')
    expect(text).toContain('load_skill')
    expect(text).toContain('activate_profile')
    expect(text).toContain('specialist-context')
    expect(text).toMatch(/Suggested profile: video/)
    expect(output).not.toContain('\n')
  })

  it('for real, through the terminal: the event JSON on stdin, the output in the format, exit code 0', () => {
    const home = homeWithStored()
    const r = run(home, ['suggest', '--hook'], { input: prompt('edit a video with captions using remotion') })
    expect(r.code).toBe(0)
    expect(JSON.parse(r.out).hookSpecificOutput.additionalContext).toContain('claude:skill:remotion-video')
    expect(r.err).toBe('')
  })

  it('the text never goes over 600 characters, not even with huge ids', () => {
    const items = Array.from({ length: 5 }, (_, n) => ({ id: `claude:skill:${'x'.repeat(250)}${n}` }))
    const text = hookContext({ items, profile: { id: 'video' } })
    expect(text.length).toBeLessThanOrEqual(MAX_HOOK_CONTEXT)
    expect(text).toContain('Suggested profile: video')
    expect(text).toContain('load_skill')
    expect(hookContext({ items: [], profile: { id: 'web' } })).toMatch(/profile that may fit.*Suggested profile: web/)
  })

  it('silence when nothing fits: no output and exit code 0', () => {
    const home = homeWithStored()
    expect(hookResponse(prompt('zzqx wvut qqq'), () => controller(home))).toBe('')
    const r = run(home, ['suggest', '--hook'], { input: prompt('zzqx wvut qqq') })
    expect(r.code).toBe(0)
    expect(r.out).toBe('')
    expect(hookContext({ items: [], profile: null })).toBe('')
  })

  it('an error becomes empty output with exit code 0: bad JSON, no prompt, a failing controller, a wrong option', () => {
    const home = homeWithStored()
    const open = () => controller(home)
    for (const input of ['', 'not json', '[]', 'null', '{"prompt":42}', '{"prompt":"  "}']) expect(hookResponse(input, open), input).toBe('')
    expect(
      hookResponse(prompt('edit a video'), () => {
        throw new Error('broke')
      }),
    ).toBe('')
    expect(hookPrompt('{"prompt":" hi "}')).toBe('hi')
    for (const args of [['suggest', '--hook'], ['suggest', '--hook', '--option-that-does-not-exist'], ['suggest', '--hook', '--ai']]) {
      const r = run(home, args, { input: 'garbage' })
      expect(r.code, args.join(' ')).toBe(0)
      expect(r.out, args.join(' ')).toBe('')
    }
  })

  it('an unreadable library manifest: it does not break, exits with 0 and no error (only the profile, no items)', () => {
    const home = homeWithStored()
    const root = join(home.home, '.specialist-agent')
    const jsons = Object.keys(snapshot(root)).filter((f) => f.endsWith('.json'))
    expect(jsons.length).toBeGreaterThan(0)
    for (const f of jsons) writeFileSync(join(root, f), '{ unreadable')
    const r = run(home, ['suggest', '--hook'], { input: prompt('edit a video with captions') })
    expect(r.code).toBe(0)
    expect(r.err).toBe('')
    const text: string = JSON.parse(r.out).hookSpecificOutput.additionalContext
    expect(text).not.toContain('claude:skill:remotion-video')
    expect(text).toContain('Suggested profile: video')
  })

  it('never changes the disk', () => {
    const home = homeWithStored()
    const before = snapshot(home.root)
    hookResponse(prompt('edit a video with captions using remotion'), () => controller(home))
    run(home, ['suggest', '--hook'], { input: prompt('edit a video with captions using remotion') })
    run(home, ['suggest', 'edit', 'a', 'video'])
    expect(snapshot(home.root)).toEqual(before)
  })

  it('fast: under 300 ms per call with a warm cache (the CI ceiling)', () => {
    const home = homeWithStored()
    hookResponse(prompt('edit a video'), () => controller(home))
    const times: number[] = []
    for (let n = 0; n < 7; n++) {
      const start = performance.now()
      hookResponse(prompt('edit a video with captions using remotion'), () => controller(home))
      times.push(performance.now() - start)
    }
    times.sort((a, b) => a - b)
    expect(times[Math.floor(times.length / 2)]!).toBeLessThan(300)
  })
})

describe('suggest in the terminal', { timeout: 60000 }, () => {
  it('says the profile and the stored items; with nothing that fits, it says nothing', () => {
    const home = homeWithStored()
    const r = run(home, ['suggest', 'edit', 'a', 'video', 'with', 'captions'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('Profile that fits: video')
    expect(r.out).toContain('claude:skill:remotion-video')
    const nothing = run(home, ['suggest', 'zzqx wvut qqq'])
    expect(nothing.code).toBe(0)
    expect(nothing.out).toBe('')
  })

  it('without a task it is a usage error, and the text comes in the process language', () => {
    const home = makeHome()
    expect(run(home, ['suggest']).err).toContain('Say the task')
    const pt = run(home, ['suggest'], { lang: 'pt' })
    expect(pt.code).toBe(1)
    expect(pt.err).toContain('Diga a tarefa')
  })

  it('arguments: commands, aliases and options', () => {
    expect(COMMANDS.suggest).toBe('suggest')
    expect(COMMANDS.sugerir).toBeUndefined()
    expect(COMMANDS.hook).toBe('hook')
    expect(COMMANDS.gancho).toBeUndefined()
    expect(parseArgs(['suggest', 'x', '--hook']).flags).toEqual({ hook: true })
    expect(parseArgs(['hook', 'on', '--yes']).flags).toEqual({ yes: true })
    expect(() => checkFlags('suggest', { hook: true })).not.toThrow()
    expect(() => checkFlags('hook', { yes: true })).not.toThrow()
    expect(() => checkFlags('hook', { hook: true })).toThrow()
    expect(() => checkFlags('profile', { yes: true })).toThrow()
  })
})

describe('hook on, off and status', { timeout: 60000 }, () => {
  const settingsOf = (home: Home) => join(home.home, '.claude', 'settings.json')
  const readSettings = (home: Home) => JSON.parse(readFileSync(settingsOf(home), 'utf8'))
  const withOtherHooks = (home: Home) => {
    const s = readSettings(home)
    s.hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo before' }] }], UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo from-another-tool' }] }] }
    write(settingsOf(home), s)
  }

  it('on writes only the hook entry, with the .sa-bak copy, and off removes only it; the rest stays the same', () => {
    const home = makeHome()
    withOtherHooks(home)
    const original = readFileSync(settingsOf(home), 'utf8')
    const before = JSON.parse(original)

    const on = run(home, ['hook', 'on', '--yes'])
    expect(on.code, on.err).toBe(0)
    const after = readSettings(home)
    expect(after.theme).toBe('dark')
    expect(after.enabledPlugins).toEqual(before.enabledPlugins)
    expect(after.hooks.PreToolUse).toEqual(before.hooks.PreToolUse)
    expect(after.hooks.UserPromptSubmit[0]).toEqual(before.hooks.UserPromptSubmit[0])
    expect(after.hooks.UserPromptSubmit).toHaveLength(2)
    expect(after.hooks.UserPromptSubmit[1]).toEqual({ hooks: [{ type: 'command', command: PORTABLE_HOOK_COMMAND }] })
    expect(readFileSync(settingsOf(home) + '.sa-bak', 'utf8')).toBe(original)
    expect(run(home, ['hook', 'status']).out).toContain('Hook turned on')
    // turning it on again changes nothing
    const same = readFileSync(settingsOf(home), 'utf8')
    expect(run(home, ['hook', 'enable', '-y']).out).toContain('already on')
    expect(readFileSync(settingsOf(home), 'utf8')).toBe(same)

    const off = run(home, ['hook', 'off', '--yes'])
    expect(off.code, off.err).toBe(0)
    expect(readSettings(home)).toEqual(before)
    expect(run(home, ['hook', 'status']).out).toContain('is not on')
  })

  it('a hook entry with the Portuguese names, which the command no longer takes, is the old entry: on replaces it, off removes it', () => {
    const home = makeHome()
    const s = readSettings(home)
    const pt = `node -e "require('child_process').spawnSync('specialist-context sugerir --gancho',{shell:true,stdio:['inherit','inherit','ignore']})"`
    s.hooks = { UserPromptSubmit: [{ hooks: [{ type: 'command', command: pt }] }] }
    write(settingsOf(home), s)
    const status = run(home, ['hook', 'status']).out
    expect(status).toContain('is not on')
    expect(status).toContain('old command')
    expect(run(home, ['hook', 'on', '--yes']).code).toBe(0)
    expect(readSettings(home).hooks.UserPromptSubmit).toEqual([{ hooks: [{ type: 'command', command: PORTABLE_HOOK_COMMAND }] }])
    s.hooks = { UserPromptSubmit: [{ hooks: [{ type: 'command', command: pt }] }] }
    write(settingsOf(home), s)
    expect(run(home, ['hook', 'off', '--yes']).code).toBe(0)
    expect(readSettings(home).hooks).toBeUndefined()
  })

  it('the entry an older build wrote with the old command is replaced by on and removed by off; other tools stay', () => {
    const home = makeHome()
    const s = readSettings(home)
    const old = `node -e "require('child_process').spawnSync('specialist-agent sugerir --gancho',{shell:true,stdio:['inherit','inherit','ignore']})"`
    const other = { hooks: [{ type: 'command', command: 'echo specialist-agent-like but another tool' }] }
    s.hooks = { UserPromptSubmit: [other, { hooks: [{ type: 'command', command: old }] }] }
    write(settingsOf(home), s)
    const status = run(home, ['hook', 'status']).out
    expect(status).toContain('is not on')
    expect(status).toContain('old command')
    expect(run(home, ['hook', 'on', '--yes']).code).toBe(0)
    expect(readSettings(home).hooks.UserPromptSubmit).toEqual([other, { hooks: [{ type: 'command', command: PORTABLE_HOOK_COMMAND }] }])
    expect(run(home, ['hook', 'on', '--yes']).out).toContain('already on')
    // off with only the old entry also removes it
    const s2 = readSettings(home)
    s2.hooks.UserPromptSubmit = [other, { hooks: [{ type: 'command', command: old }] }]
    write(settingsOf(home), s2)
    expect(run(home, ['hook', 'off', '--yes']).code).toBe(0)
    expect(readSettings(home).hooks.UserPromptSubmit).toEqual([other])
  })

  it('without other hooks, off brings the file back to what it was (without the hooks key)', () => {
    const home = makeHome()
    const before = readSettings(home)
    run(home, ['hook', 'on', '--yes'])
    expect(readSettings(home).hooks.UserPromptSubmit).toHaveLength(1)
    run(home, ['hook', 'off', '--yes'])
    expect(readSettings(home)).toEqual(before)
  })

  it('off with the hook already off writes nothing, not even the copy', () => {
    const home = makeHome()
    const before = snapshot(home.root)
    expect(run(home, ['hook', 'off', '--yes']).code).toBe(0)
    expect(snapshot(home.root)).toEqual(before)
  })

  it('asks for confirmation: without a terminal and without --yes, it does not write and exits with 1', () => {
    const home = makeHome()
    const before = snapshot(home.root)
    const r = run(home, ['hook', 'on'])
    expect(r.code).toBe(1)
    expect(r.out).toContain('--yes')
    expect(snapshot(home.root)).toEqual(before)
  })

  it('an unreadable settings.json: no write, no copy, and the path in the error (also in status)', () => {
    const home = makeHome()
    const file = settingsOf(home)
    const bad = '{\n  // comment\n  "theme": "dark",\n}\n'
    writeFileSync(file, bad)
    for (const args of [['on', '--yes'], ['off', '--yes'], ['status']]) {
      const r = run(home, ['hook', ...args])
      expect(r.code, args.join(' ')).toBe(1)
      expect(r.err, args.join(' ')).toContain(file)
    }
    expect(readFileSync(file, 'utf8')).toBe(bad)
    expect(existsSync(file + '.sa-bak')).toBe(false)
  })

  it('a hooks field in a strange format: no write', () => {
    const home = makeHome()
    const s = readSettings(home)
    s.hooks = 'broken'
    write(settingsOf(home), s)
    const original = readFileSync(settingsOf(home), 'utf8')
    const r = run(home, ['hook', 'on', '--yes'])
    expect(r.code).toBe(1)
    expect(r.err).toContain(settingsOf(home))
    expect(readFileSync(settingsOf(home), 'utf8')).toBe(original)
    expect(existsSync(settingsOf(home) + '.sa-bak')).toBe(false)
  })

  it('with the specialist-context plugin installed and on, on does not write (the hook comes from it)', () => {
    const home = makeHome()
    const list = join(home.home, '.claude', 'plugins', 'installed_plugins.json')
    const installed = JSON.parse(readFileSync(list, 'utf8'))
    installed.plugins['specialist-context@specialist-context'] = [{ scope: 'user', installPath: join(home.cache, 'sa'), version: '1.0.0' }]
    write(list, installed)
    const before = snapshot(home.root)
    const r = run(home, ['hook', 'on', '--yes'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('plugin')
    expect(snapshot(home.root)).toEqual(before)
  })

  it('text in the process language', () => {
    const home = makeHome()
    expect(run(home, ['hook', 'status'], { lang: 'pt' }).out).toContain('O gancho não está ligado')
    expect(run(home, ['hook'], { lang: 'en' }).err).toContain('Say the action')
    expect(run(home, ['hook', 'x'], { lang: 'pt' }).err).toContain('Ação desconhecida')
  })
})

describe('the plugin hook', { timeout: 60000 }, () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, 'plugins', 'specialist-context', 'hooks', 'hooks.json'), 'utf8'))
  const command: string = hooks.hooks.UserPromptSubmit[0].hooks[0].command

  /** The environment with only the given folders on the PATH (node and, if asked, a fake specialist-context). */
  const envWithPath = (...folders: string[]) => {
    const env: Record<string, string | undefined> = { ...process.env }
    for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k]
    env[process.platform === 'win32' ? 'Path' : 'PATH'] = folders.join(delimiter)
    return env
  }

  it('hooks.json calls the installed command through a portable command', () => {
    expect(hooks.hooks.UserPromptSubmit).toHaveLength(1)
    expect(hooks.hooks.UserPromptSubmit[0].hooks).toHaveLength(1)
    expect(hooks.hooks.UserPromptSubmit[0].hooks[0].type).toBe('command')
    expect(command).toBe(PORTABLE_HOOK_COMMAND)
    expect(command).toContain(HOOK_COMMAND)
    expect(HOOK_COMMAND).toBe('specialist-context suggest --hook')
  })

  it('without specialist-context on the PATH, the command exits quietly with 0', () => {
    const p = spawnSync(command, { shell: true, encoding: 'utf8', env: envWithPath(dirname(process.execPath)), input: prompt('edit a video'), timeout: 30000 })
    expect(p.status).toBe(0)
    expect(p.stdout).toBe('')
  })

  it('with specialist-context on the PATH, the command calls it with suggest --hook and passes the output on', () => {
    const home = makeHome()
    const fake = join(home.root, 'bin')
    mkdirSync(fake, { recursive: true })
    if (process.platform === 'win32') writeFileSync(join(fake, 'specialist-context.cmd'), '@echo off\r\necho ARGS:%*\r\n')
    else {
      writeFileSync(join(fake, 'specialist-context'), '#!/bin/sh\necho "ARGS:$@"\n')
      chmodSync(join(fake, 'specialist-context'), 0o755)
    }
    const p = spawnSync(command, { shell: true, encoding: 'utf8', env: envWithPath(fake, dirname(process.execPath)), input: prompt('x'), timeout: 30000 })
    expect(p.status).toBe(0)
    expect(p.stdout.trim()).toBe('ARGS:suggest --hook')
  })

  it('the plugin with hooks is never stored by a profile, nor by library store', () => {
    const home = makeHome()
    const installedAt = join(home.cache, 'sa')
    mkdirSync(join(installedAt, 'hooks'), { recursive: true })
    mkdirSync(join(installedAt, '.claude-plugin'), { recursive: true })
    copyFileSync(join(ROOT, 'plugins', 'specialist-context', 'hooks', 'hooks.json'), join(installedAt, 'hooks', 'hooks.json'))
    copyFileSync(join(ROOT, 'plugins', 'specialist-context', '.claude-plugin', 'plugin.json'), join(installedAt, '.claude-plugin', 'plugin.json'))
    write(join(installedAt, 'skills', 'help', 'SKILL.md'), '---\nname: help\ndescription: Help with video tools and captions.\n---\n\nx\n')
    const list = join(home.home, '.claude', 'plugins', 'installed_plugins.json')
    const installed = JSON.parse(readFileSync(list, 'utf8'))
    installed.plugins['specialist-context@specialist-context'] = [{ scope: 'user', installPath: installedAt, version: '1.0.0' }]
    write(list, installed)
    const ctl = controller(home)
    const id = 'claude:plugin:specialist-context@specialist-context'
    const item = ctl.items('claude').find((i) => i.id === id)!
    expect(item.hasHooks).toBe(true)
    expect(item.manageable).toBe(false)
    for (const profile of ['video', 'web', 'dados']) expect(ctl.profilePlan(profile, 'claude').store.map((i) => i.id)).not.toContain(id)
    expect(() => ctl.store(['specialist-context@specialist-context'], { ai: 'claude' })).toThrow()
    expect(ctl.items('claude').find((i) => i.id === id)!.inLibrary).toBeFalsy()
  })
})
