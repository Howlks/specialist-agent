// O marketplace de plugins do Claude Code (.claude-plugin/marketplace.json) e o plugin que liga o conector MCP.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const ler = (p: string) => JSON.parse(readFileSync(join(RAIZ, p), 'utf8'))

describe('marketplace do Claude Code', () => {
  const m = ler('.claude-plugin/marketplace.json')

  it('tem nome, dono e cada plugin aponta para uma pasta do repositório', () => {
    expect(m.name).toMatch(/^[a-z0-9-]+$/)
    expect(m.owner.name).toBeTruthy()
    expect(m.plugins.length).toBeGreaterThan(0)
    for (const p of m.plugins) {
      expect(p.source).toMatch(/^\.\/plugins\/[a-z0-9-]+$/)
      const dir = join(RAIZ, p.source)
      expect(existsSync(dir), p.source).toBe(true)
      const manifesto = JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8'))
      expect(manifesto.name).toBe(p.name)
      expect(manifesto.license).toBe('MIT')
    }
  })

  it('o plugin só liga o conector MCP do pacote do npm, o mesmo da ajuda do terminal', () => {
    const mcp = ler('plugins/specialist-agent/.mcp.json')
    expect(mcp).toEqual({ mcpServers: { 'specialist-agent': { command: 'npx', args: ['-y', 'specialist-agent', 'mcp'] } } })
    expect(readFileSync(join(RAIZ, 'src', 'cli', 'help.ts'), 'utf8')).toContain('npx -y ${CLI} mcp')
    expect(ler('package.json').name).toBe('specialist-agent')
  })
})
