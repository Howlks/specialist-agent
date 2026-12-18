// A small, made-up catalog, only for the controller tests. The package bundles no catalog.
import type { Catalog } from '../../src/core/types.ts'

export const catalog: Catalog = {
  themes: { terminal: {}, games: {}, design: {}, media: {}, dev: {}, local: {}, reverse: {} },
  items: [
    { id: 'frontend-design', cats: ['design'], i: { t: 'cmd', c: ['claude plugin install frontend-design@claude-plugins-official'] } },
    { id: 'blender', cats: ['3d'], i: { t: 'cmd', c: ['claude mcp add --scope user blender -- uvx blender-mcp'] } },
    { id: 'godot-tools', cats: ['games'], i: { t: 'skilldir', dir: 'godot-tools' } },
  ],
  packs: [{ id: 'games-basic', theme: 'games', mods: ['blender', 'godot-tools'] }],
}
