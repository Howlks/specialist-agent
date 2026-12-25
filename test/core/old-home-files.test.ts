// What an older version saved, under the old Portuguese names, reads as empty and never stops the controller: the old
// file and folder names are not read, the old keys in a file of the new name count as absent, and the old catalog,
// shared profile and project manifest shapes give nothing. There is no migration: the old files stay untouched.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCatalogLinker } from '../../src/core/controller/catalog-link.ts'
import { defaultProfiles } from '../../src/core/controller/profiles.ts'
import { parseProjectManifest } from '../../src/core/controller/project-manifest.ts'
import { itemSeal, profileFromShared, sharedSides, type SharedProfile } from '../../src/core/controller/share.ts'
import { profilePreview } from '../../src/core/controller/showcase.ts'
import type { Catalog } from '../../src/core/types.ts'
import { createController } from '../../src/core/node/controller/controller.ts'
import { measurementsFromDisk, settingsStashFromDisk } from '../../src/core/node/controller/store-format.ts'
import { makeHome, snapshot, write } from './fake-home.ts'
import { catalog } from './fake-catalog.ts'

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const NOW = () => new Date('2026-12-18T12:00:00Z')

function fresh(cat: Catalog | null = catalog) {
  const home = makeHome()
  const ctl = createController({ home: home.home, project: home.project, env: {}, os: 'linux', catalog: cat, now: NOW })
  const root = join(home.home, '.specialist-agent')
  return { home, ctl, root }
}

/** A manifest in the old format: Portuguese keys and kind segments. */
const oldManifest = (original: string, kept: string) => ({
  versao: 1,
  guardados: [{ id: 'claude:skill:frontend-ui', ia: 'claude', tipo: 'skill', nome: 'frontend-ui', descricao: 'Web', tags: [], tokens: 20, alavanca: { modo: 'arquivo', caminho: original }, para: kept, em: '2026-11-01T00:00:00.000Z' }],
  criados: [],
  perfis: { claude: { ativo: 'web', antes: [], em: '2026-11-01T00:00:00.000Z' } },
})

describe('the old file and folder names are not read', { timeout: 30000 }, () => {
  it('biblioteca/manifesto.json, perfis.json, controlador.json, mcp-medidas.json and ajustes-guardados.json stay as they are and count as absent', () => {
    const { home, ctl, root } = fresh()
    write(join(root, 'biblioteca', 'manifesto.json'), oldManifest(join(home.home, '.claude', 'skills', 'gone'), join(root, 'biblioteca', 'claude', 'skill', 'gone')))
    write(join(root, 'perfis.json'), { versao: 1, fixos: ['frontend-ui'], perfis: { podcast: { nome: 'Podcast' } } })
    write(join(root, 'controlador.json'), { automatico: true, desde: '2026-11-01T00:00:00.000Z' })
    write(join(root, 'mcp-medidas.json'), { x: { ferramentas: [{ name: 't' }], em: 'd' } })
    write(join(root, 'ajustes-guardados.json'), { versao: 1, guardados: [] })
    const before = snapshot(root)
    const [claude] = ctl.context(['claude'])
    expect(claude!.library).toEqual({ items: 0, tokens: 0 })
    expect(claude!.profile).toBeNull()
    expect(ctl.autoState()).toEqual({ enabled: false })
    expect(ctl.profilesConfig().pinned).toEqual([])
    expect(ctl.profiles().some((p) => p.id === 'podcast')).toBe(false)
    expect(ctl.stashedSettings()).toEqual([])
    // Storing writes only the new names; the old files are never touched.
    ctl.store(['frontend-ui'], { ai: 'claude' })
    ctl.pin(['caveman'])
    expect(json(join(root, 'library', 'manifest.json')).stored.map((g: { id: string }) => g.id)).toEqual(['claude:skill:frontend-ui'])
    expect(existsSync(join(root, 'library', 'claude', 'skill', 'frontend-ui', 'SKILL.md'))).toBe(true)
    expect(json(join(root, 'profiles.json'))).toEqual({ version: 1, pinned: ['caveman'] })
    for (const [rel, text] of Object.entries(before)) expect(readFileSync(join(root, rel), 'utf8'), rel).toBe(text)
  })

  it('an item id with an old kind or project segment finds nothing', () => {
    const { ctl } = fresh()
    expect(ctl.items('claude').some((i) => i.id === 'claude:agent:game-designer')).toBe(true)
    expect(() => ctl.store(['claude:agente:game-designer'], { ai: 'claude' })).toThrow(/Could not find/)
    expect(() => ctl.store(['claude:projeto:skill:proj-skill'], { ai: 'claude' })).toThrow(/Could not find/)
  })
})

describe('old keys in a file of the new name read as empty', { timeout: 30000 }, () => {
  it('library/manifest.json: an empty library, a readable state, and the next change writes the new format', () => {
    const { home, ctl, root } = fresh()
    const file = join(root, 'library', 'manifest.json')
    write(file, oldManifest(join(home.home, '.claude', 'skills', 'gone'), join(root, 'library', 'claude', 'skill', 'gone')))
    expect(ctl.library.read().stored).toEqual([])
    expect(ctl.library.inspect()).toMatchObject({ state: 'ok', manifest: { stored: [], created: [], profiles: {} } })
    expect(ctl.context(['claude'])[0]!.profile).toBeNull()
    expect(() => ctl.library.check()).not.toThrow()
    expect(ctl.exportLibrary().items).toEqual([])
    const [r] = ctl.store(['frontend-ui'], { ai: 'claude' })
    expect(r!.errors).toEqual([])
    const m = json(file)
    expect(Object.keys(m)).toEqual(['version', 'stored', 'created', 'profiles', 'keyOrders'].filter((k) => k in m))
    expect(m.stored.map((g: { id: string }) => g.id)).toEqual(['claude:skill:frontend-ui'])
    expect(m).not.toHaveProperty('guardados')
  })

  it('a manifest with a version other than 1 still stops the change: another version wrote it', () => {
    const { ctl, root } = fresh()
    write(join(root, 'library', 'manifest.json'), { version: 2, stored: [] })
    expect(ctl.library.inspect().state).toBe('otherVersion')
    expect(() => ctl.store(['frontend-ui'], { ai: 'claude' })).toThrow(/another version/)
  })

  it('profiles.json: no pins, no profiles of the person, no budget; a change keeps the old keys as unknown ones', () => {
    const { ctl, root } = fresh()
    const file = join(root, 'profiles.json')
    write(file, { versao: 1, fixos: ['caveman'], orcamento: { claude: 5000 }, perfis: { podcast: { nome: 'Podcast', palavras: ['podcast'] } } })
    expect(ctl.profilesConfig()).toEqual({ version: 1, pinned: [], profiles: {}, budget: {}, router: true })
    expect(ctl.profiles().map((p) => p.id)).toEqual(defaultProfiles(catalog).map((p) => p.id))
    ctl.pin(['frontend-ui'])
    expect(json(file)).toMatchObject({ version: 1, pinned: ['frontend-ui'], versao: 1, fixos: ['caveman'] })
  })

  it('controller.json: automatic mode is off', () => {
    const { ctl, root } = fresh()
    write(join(root, 'controller.json'), { automatico: true, desde: '2026-11-01T00:00:00.000Z', ultimaTroca: '2026-11-02T00:00:00.000Z' })
    expect(ctl.autoState()).toEqual({ enabled: false })
    expect(ctl.applyAuto('video', 'claude')).toEqual({ applied: false, reason: 'off' })
  })

  it('mcp-measurements.json: no measurement', () => {
    const { ctl, root } = fresh()
    write(join(root, 'mcp-measurements.json'), { x: { ferramentas: [{ name: 't' }], em: '2026-11-01', instrucoes: 'Hi' } })
    expect(measurementsFromDisk(json(join(root, 'mcp-measurements.json')))).toEqual({})
    expect(ctl.items('claude').filter((i) => i.kind === 'mcp').every((i) => i.estimated)).toBe(true)
  })

  it('saved-settings.json: an empty stash; a stash keeps the old keys, so nothing of the old note is lost', () => {
    const { home, ctl, root } = fresh()
    const file = join(root, 'saved-settings.json')
    const old = { versao: 1, guardados: [{ id: 'x', tipo: 'gancho', fonte: 'user', arquivo: '/x', valor: '{}', inicio: 0, fim: 0, removido: '', depois: '', em: '' }] }
    write(file, old)
    expect(settingsStashFromDisk(old)).toEqual({ version: 1, stashed: [], extra: old })
    expect(ctl.stashedSettings()).toEqual([])
    writeFileSync(join(home.home, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Read'] } }, null, 2))
    const id = ctl.hooksAndPermissions().permissions.find((p) => p.rule === 'Read')!.id
    ctl.stashSetting(id)
    const after = json(file)
    expect(after).toMatchObject({ ...old, version: 1 })
    expect(after.stashed.map((s: { id: string }) => s.id)).toEqual([id])
    expect(ctl.restoreSetting(id)).toMatchObject({ id })
  })
})

describe('the old shapes of what other programs pass give nothing', () => {
  const oldCatalog = {
    temas: { jogos: 'Jogos' },
    itens: [{ id: 'godot-tools', cats: ['jogos'], i: { t: 'skilldir', dir: 'godot-tools' }, avancado: 1, seg: { nivel: 'risco' } }],
    pacotes: [{ id: 'p', tema: 'jogos', mods: ['godot-tools'] }],
  } as unknown as Catalog

  it('a catalog with itens, pacotes, temas and seg: no link, no pack in a profile, no seal', () => {
    expect(createCatalogLinker(oldCatalog)('godot-tools')).toBeNull()
    expect(defaultProfiles(oldCatalog).every((p) => p.catalogItems.length === 0)).toBe(true)
    expect(itemSeal(oldCatalog.itens as never)).toBe('none')
    expect(itemSeal({ id: 'x', i: {}, seg: { nivel: 'risco' } } as never)).toBe('none')
    expect(profilePreview({ enabled: ['godot-tools'], stashed: [] }, oldCatalog)).toMatchObject({ enabled: [], missing: ['godot-tools'] })
  })

  it('the controller runs with an old catalog: nothing is linked', { timeout: 30000 }, () => {
    const { ctl } = fresh(oldCatalog)
    expect(ctl.items('claude').some((i) => i.catalogId)).toBe(false)
    expect(ctl.find('godot game', { ai: 'claude' }).items).toBeInstanceOf(Array)
  })

  it('a shared profile with ligados, guardados and nota: an empty profile', () => {
    const old = { versao: 1, id: 'p', nome: 'P', nota: 'n', palavras: ['x'], categorias: ['y'], ligados: ['godot-tools'], guardados: ['blender'] } as unknown as SharedProfile
    expect(sharedSides(old, catalog)).toEqual({ enabled: [], stashed: [], missing: [] })
    expect(profileFromShared(old, 'p', catalog)).toEqual({ id: 'p', name: '', description: '', keywords: [], categories: [], catalogItems: [], include: [], exclude: [] })
  })

  it('specialist.json with versao and itens: a version problem, not a crash', () => {
    const r = parseProjectManifest(JSON.stringify({ versao: 1, itens: ['blender'], perfil: { incluir: [] }, orcamento: { claude: 10 } }), catalog)
    expect(r.manifest).toBeNull()
    expect(r.problems.map((p) => p.code)).toEqual(['version', 'itemsNotList'])
  })

  it('a backup manifest with versao and guardados is refused, and nothing changes', { timeout: 30000 }, () => {
    const { ctl, root } = fresh()
    expect(() => ctl.importLibrary({ manifest: { versao: 1, guardados: [] }, folder: root })).toThrow(/version 1/)
    expect(existsSync(join(root, 'library', 'manifest.json'))).toBe(false)
  })
})
