// The library API (package.json "exports" → dist/lib): what it exports, that it builds with declarations and that the
// built ESM loads and works, with no runtime dependency.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as api from '../src/index.ts'
import { makeHome } from './core/fake-home.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

describe('library API', { timeout: 120000 }, () => {
  it('package.json exports the ESM library with its declarations, a bin and no runtime dependency', () => {
    expect(pkg.name).toBe('specialist-context')
    expect(pkg.type).toBe('module')
    expect(pkg.exports['.']).toEqual({ types: './dist/lib/index.d.ts', import: './dist/lib/index.js' })
    expect(pkg.types).toBe('./dist/lib/index.d.ts')
    expect(pkg.bin).toEqual({ 'specialist-context': 'dist/specialist-context.mjs' })
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.files).toContain('dist')
  })

  it('exports the controller factory, the adapters, the library, profiles, measuring and the router', () => {
    for (const name of [
      'createController',
      'createClaudeAdapter',
      'createCursorAdapter',
      'createCodexAdapter',
      'createLibrary',
      'defaultProfiles',
      'mergeProfiles',
      'matches',
      'suggestProfile',
      'confidentProfile',
      'measureServer',
      'measureAll',
      'inspectServer',
      'offInConfig',
      'measurementKey',
      'withPluginRoot',
      'tomlValue',
      'routerSkill',
      'routerRule',
      'manifestFromDisk',
      'manifestToDisk',
      'hookState',
      'setHook',
      'move',
      'remove',
      'copyTree',
      'pluginServers',
    ])
      expect(typeof (api as Record<string, unknown>)[name], name).toBe('function')
    expect(api.SERVER_NAME).toBe('specialist-context')
    expect(api.ROUTER_NAME).toBe('specialist-context-router')
    expect(api.HOME_FOLDER).toBe('.specialist-agent')
    expect(api.REMOVED_FOLDER).toBe('removidos')
    const ctl = api.createController({ home: makeHome().home, project: null, env: {}, os: 'linux' })
    for (const name of ['register', 'removeConnector', 'measure']) expect(typeof (ctl as Record<string, unknown>)[name], name).toBe('function')
  })

  it('a controller made through the API uses the CLI name it is given in its messages', () => {
    const home = makeHome()
    const ctl = api.createController({ home: home.home, project: null, env: {}, os: 'linux', cli: 'specialist-agent' })
    expect(() => ctl.store(['missing'], { ai: 'claude' })).toThrow('specialist-agent context')
    expect(api.createController({ home: home.home, project: null, env: {}, os: 'linux' }).load('claude:skill:missing', { ai: 'claude' }).error).toBeTruthy()
  })

  it('the calls that act for an AI require it: none falls back to Claude Code (typecheck)', () => {
    const ctl = api.createController({ home: makeHome().home, project: null, env: {}, os: 'linux' })
    // Each line below is a type error the typecheck must keep finding; at run time it is never called.
    const unchecked = () => {
      // @ts-expect-error the AI is required
      ctl.applyProfile('video')
      // @ts-expect-error the AI is required
      ctl.applyAuto('video')
      // @ts-expect-error the AI is required
      ctl.restore()
      // @ts-expect-error the AI is required
      ctl.find('video')
      // @ts-expect-error the AI is required
      ctl.load('x')
      // @ts-expect-error the AI is required
      ctl.find('video', { limit: 3 })
    }
    expect(typeof unchecked).toBe('function')
    expect(ctl.find('video', { ai: 'cursor' }).items.every((i) => i.ai === 'cursor')).toBe(true)
  })

  it('builds with tsc into ESM with declarations that import as .js, and the built index loads', async () => {
    const out = mkdtempSync(join(tmpdir(), 'sa-lib-'))
    const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(ROOT, 'tsconfig.build.json'), '--outDir', out], { encoding: 'utf8' })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(existsSync(join(out, 'index.d.ts'))).toBe(true)
    const js = readFileSync(join(out, 'core', 'node', 'controller', 'controller.js'), 'utf8')
    expect(js).toContain("from './library.js'")
    expect(js).not.toMatch(/from '\.[^']*\.ts'/)
    const built = (await import(pathToFileURL(join(out, 'index.js')).href)) as typeof api
    const home = makeHome()
    expect(built.createController({ home: home.home, project: null, env: {}, os: 'linux' }).present()).toEqual(['claude', 'cursor', 'codex'])
  })
})
