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
      'readHooksAndPermissions',
      'stashSetting',
      'restoreSetting',
      'buildSecurityReport',
      'securityReportText',
      'securityReportMarkdown',
      'securityReportJson',
      'reportExitCode',
      'maskSecrets',
    ])
      expect(typeof (api as Record<string, unknown>)[name], name).toBe('function')
    expect(api.SERVER_NAME).toBe('specialist-context')
    expect(api.ROUTER_NAME).toBe('specialist-context-router')
    expect(api.HOME_FOLDER).toBe('.specialist-agent')
    expect(api.REMOVED_FOLDER).toBe('removed')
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

  it('exports sharing, preview, explaining and the controller methods that save and explain', () => {
    for (const name of ['sharedFromProfile', 'sharedSides', 'profileFromShared', 'freeProfileId', 'itemSeal', 'isAdvancedItem', 'catalogWeight', 'profilePreview', 'filesThatChange', 'enabledSecurity', 'mcpName', 'isProfileId', 'withProfile'])
      expect(typeof (api as Record<string, unknown>)[name], name).toBe('function')
    expect(api.DEFAULT_PROFILE_IDS).toContain('video')
    expect(api.RESERVED_PROFILE_IDS).toEqual(expect.arrayContaining(['pin', 'unpin', 'export', 'import']))
    const ctl = api.createController({ home: makeHome().home, project: null, env: {}, os: 'linux' })
    for (const name of ['saveProfile', 'explainProfile']) expect(typeof (ctl as Record<string, unknown>)[name], name).toBe('function')
  })

  it('exports the JSON edits in place, the pin match and the tool filters', async () => {
    const pure = ['jsonSpans', 'nodeAt', 'setMember', 'removeMember', 'removeItem', 'parseJsonc', 'textChange', 'undoTextChange', 'pinMatch', 'toolsFor', 'denyRules', 'addDeny', 'removeDeny', 'setEnabledTools', 'restoreEnabledTools', 'applyEdit', 'undoEdit']
    const browser = (await import('../src/browser.ts')) as Record<string, unknown>
    for (const name of [...pure, 'createToolFilters', 'toolFiltersFromDisk', 'toolFilterFromDisk']) expect(typeof (api as Record<string, unknown>)[name], name).toBe('function')
    for (const name of pure) expect(typeof browser[name], name).toBe('function')
    expect(api.TOOL_FILTERS_FILE).toBe('tool-filters.json')
    const ctl = api.createController({ home: makeHome().home, project: null, env: {}, os: 'linux' })
    expect(typeof ctl.connectorTools).toBe('function')
  })

  it('exports the project manifest: reading, checking, comparing, building and the controller methods', () => {
    for (const name of ['parseProjectManifest', 'checkProjectManifest', 'analyzedCommit', 'diffProjectManifest', 'projectEntriesFromItems', 'projectManifestText', 'projectManifestToDisk', 'projectProfile', 'needsCommit', 'gitHead', 'projectFolder', 'installedFolder', 'withFolderCommits', 'readProjectManifest'])
      expect(typeof (api as Record<string, unknown>)[name], name).toBe('function')
    expect(api.PROJECT_MANIFEST_FILE).toBe('specialist.json')
    expect(api.BASE_FOLDER).toBe('SpecialistAgent')
    expect(api.PROJECT_KINDS).toEqual(['skill', 'plugin', 'mod', 'mcp'])
  })

  it('the browser entry: exported by package.json, no node:* in its imports, and it runs with no process', async () => {
    expect(pkg.exports['./browser']).toEqual({ types: './dist/lib/browser.d.ts', import: './dist/lib/browser.js' })
    // Every module the entry reaches, read as text: none imports node:*.
    const seen = new Set<string>()
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toMatch(/from 'node:/)
      for (const m of text.matchAll(/from '(\.[^']+)'/g)) walk(join(dirname(file), m[1]!))
    }
    walk(join(ROOT, 'src', 'browser.ts'))
    expect(seen.size).toBeGreaterThan(5)
    // Bundled for a browser and run where there is no process: the language falls back to Intl and the preview works.
    const { build } = await import('esbuild')
    const out = await build({ entryPoints: [join(ROOT, 'src', 'browser.ts')], bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'lib', logLevel: 'silent' })
    const { runInNewContext } = await import('node:vm')
    const locale = (l: string) => ({ DateTimeFormat: () => ({ resolvedOptions: () => ({ locale: l }) }) })
    const lib = runInNewContext(`${out.outputFiles[0]!.text};lib`, { Intl: locale('pt-BR') }) as typeof import('../src/browser.ts')
    expect(lib.language()).toBe('pt')
    const libEn = runInNewContext(`${out.outputFiles[0]!.text};lib`, { Intl: locale('en-US') }) as typeof import('../src/browser.ts')
    expect(libEn.language()).toBe('en')
    const preview = lib.profilePreview({ enabled: ['a'], stashed: [] }, { items: [{ id: 'a', name: 'A', i: {}, security: { level: 'ok' } }], packs: [] })
    expect(preview.enabled).toEqual([{ id: 'a', name: 'A', seal: 'ok', advanced: false }])
    const project = lib.parseProjectManifest('{"version":1,"items":["nope"]}', { items: [], packs: [] })
    expect(project.problems[0]!.message).toContain('não está no catálogo')
    expect(lib.PROJECT_MANIFEST_FILE).toBe('specialist.json')
    expect(lib.defaultProfiles(null).map((p) => p.id)).toEqual([...lib.DEFAULT_PROFILE_IDS])
  })

  it('builds with tsc into ESM with declarations that import as .js, and the built index loads', async () => {
    const out = mkdtempSync(join(tmpdir(), 'sa-lib-'))
    const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(ROOT, 'tsconfig.build.json'), '--outDir', out], { encoding: 'utf8' })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(existsSync(join(out, 'index.d.ts'))).toBe(true)
    expect(existsSync(join(out, 'browser.d.ts'))).toBe(true)
    const js = readFileSync(join(out, 'core', 'node', 'controller', 'controller.js'), 'utf8')
    expect(js).toContain("from './library.js'")
    expect(js).not.toMatch(/from '\.[^']*\.ts'/)
    const built = (await import(pathToFileURL(join(out, 'index.js')).href)) as typeof api
    const home = makeHome()
    expect(built.createController({ home: home.home, project: null, env: {}, os: 'linux' }).present()).toEqual(['claude', 'cursor', 'codex'])
    const browser = (await import(pathToFileURL(join(out, 'browser.js')).href)) as typeof import('../src/browser.ts')
    expect(browser.freeProfileId('video', ['video'])).toBe('video-2')
  })
})
