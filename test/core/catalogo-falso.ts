// Um catálogo pequeno e inventado, só para os testes do controlador. O pacote não traz catálogo.
import type { Catalog } from '../../src/core/types.ts'

export const catalog: Catalog = {
  temas: { terminal: {}, jogos: {}, design: {}, midia: {}, dev: {}, local: {}, reversa: {} },
  itens: [
    { id: 'frontend-design', cats: ['design'], i: { t: 'cmd', c: ['claude plugin install frontend-design@claude-plugins-official'] } },
    { id: 'blender', cats: ['3d'], i: { t: 'cmd', c: ['claude mcp add --scope user blender -- uvx blender-mcp'] } },
    { id: 'godot-tools', cats: ['jogos'], i: { t: 'skilldir', dir: 'godot-tools' } },
  ],
  pacotes: [{ id: 'jogos-basico', tema: 'jogos', mods: ['blender', 'godot-tools'] }],
}
