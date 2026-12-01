// The Claude Code plugin marketplace (.claude-plugin/marketplace.json) and the plugin that turns the MCP connector on.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'))

describe('Claude Code marketplace', () => {
  const m = read('.claude-plugin/marketplace.json')

  it('has a name, an owner and each plugin points to a folder of the repository', () => {
    expect(m.name).toMatch(/^[a-z0-9-]+$/)
    expect(m.owner.name).toBeTruthy()
    expect(m.plugins.length).toBeGreaterThan(0)
    for (const p of m.plugins) {
      expect(p.source).toMatch(/^\.\/plugins\/[a-z0-9-]+$/)
      const dir = join(ROOT, p.source)
      expect(existsSync(dir), p.source).toBe(true)
      const manifest = JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8'))
      expect(manifest.name).toBe(p.name)
      expect(manifest.license).toBe('MIT')
    }
  })

  it('the plugin only turns on the MCP connector of the npm package, the same one as the terminal help', () => {
    const mcp = read('plugins/specialist-context/.mcp.json')
    expect(mcp).toEqual({ mcpServers: { 'specialist-context': { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] } } })
    expect(readFileSync(join(ROOT, 'src', 'cli', 'help.ts'), 'utf8')).toContain('npx -y ${CLI} mcp')
    expect(read('package.json').name).toBe('specialist-context')
  })
})
