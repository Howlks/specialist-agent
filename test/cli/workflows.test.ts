// The GitHub workflows: actions pinned by commit, validation runs the checks, publishing goes by trusted publishing
// under the specialist-context name, with provenance only when the repository is public.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORKFLOWS = join(ROOT, '.github', 'workflows')
const read = (name: string) => readFileSync(join(WORKFLOWS, name), 'utf8')

describe('GitHub workflows', () => {
  it('there are exactly the validate and publish workflows, with every action pinned by commit', () => {
    expect(readdirSync(WORKFLOWS).sort()).toEqual(['publish.yml', 'validate.yml'])
    for (const name of ['publish.yml', 'validate.yml']) {
      const uses = [...read(name).matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]!)
      expect(uses.length, name).toBeGreaterThan(0)
      for (const u of uses) expect(u, `${name}: ${u}`).toMatch(/@[0-9a-f]{40}$/)
    }
  })

  it('validate runs the typecheck, the tests and the build', () => {
    const v = read('validate.yml')
    for (const step of ['npm ci', 'npm run typecheck', 'npm test', 'npm run build']) expect(v).toContain(`run: ${step}`)
  })

  it('publish runs on main and by hand, one run at a time, with OIDC, under specialist-context, after the checks', () => {
    const p = read('publish.yml')
    expect(p).toMatch(/on:\s*\n\s*push:\s*\n\s*branches: \[main\]\s*\n\s*workflow_dispatch:/)
    const triggers = p.slice(p.indexOf('\non:'), p.indexOf('\nconcurrency:'))
    expect(triggers).not.toMatch(/\n\s*(pull_request|pull_request_target|release):/)
    expect(p).toMatch(/concurrency:\s*\n\s*group: publish\s*\n\s*cancel-in-progress: false/)
    // The version comes from the commits; only the publish job, in the npm environment (main only), can write.
    expect(p).toContain('node scripts/release.ts --bump "$BUMP"')
    expect(p).toMatch(/\npermissions:\s*\n\s*contents: read\n/)
    expect(p).toMatch(/environment: npm[\s\S]*id-token: write/)
    expect(p.match(/id-token: write/g)).toHaveLength(1)
    expect(p).toContain('gh release create "v$VERSION"')
    // npm refuses --provenance for a private repository: the flag depends on visibility.
    expect(p).toContain('PRIVATE_REPO: ${{ github.event.repository.private }}')
    expect(p).toMatch(/if \[ "\$PRIVATE_REPO" = "true" \]; then\s*\n\s*npm publish --access public\s*\n\s*else\s*\n\s*npm publish --provenance --access public\s*\n\s*fi/)
    expect(p).toContain('npm view "specialist-context@$VERSION"')
    expect(p).not.toMatch(/NODE_AUTH_TOKEN|NPM_TOKEN|secrets\./)
    const order = ['npm run typecheck', 'npm test', 'npm run build', 'npm publish', 'gh release create'].map((x) => p.indexOf(x))
    expect(order.every((x) => x > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
})
