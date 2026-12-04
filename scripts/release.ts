// Decides the next release of specialist-context from the conventional commits since the last release tag, and writes
// its notes. The version lives only in the tags (v1.0.0, v2.0.0...): the Publish workflow sets it in package.json at
// build time and never commits it.
//   feat -> minor (2.1.0); fix, perf, refactor, revert -> patch (2.0.1);
//   "!" after the type or "BREAKING CHANGE:" in the body -> major (3.0.0);
//   only docs, ci, chore, test, style or build -> no release.
//
// Usage (Node 22.18 or newer runs this TypeScript file directly):
//   node scripts/release.ts [--bump auto|patch|minor|major]   prints release=true|false and version= (for GITHUB_OUTPUT)
//   node scripts/release.ts --notes                            release notes in Markdown, since the last tag
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Bump = 'major' | 'minor' | 'patch'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
const WEIGHT: Record<Bump, number> = { patch: 1, minor: 2, major: 3 }
const BUMPS = ['auto', 'patch', 'minor', 'major']
const TITLES: Record<Bump, string> = { major: 'Breaking changes', minor: 'New', patch: 'Fixes and improvements' }

/** The weight of one commit message (title and body): major, minor, patch, or null when it releases nothing. */
export function classify(message: string): Bump | null {
  const [title = '', ...body] = message.split('\n')
  const m = title.match(/^(\w+)(\([^)]*\))?(!)?:\s/)
  if (!m) return null
  if (m[3] || /^BREAKING[ -]CHANGE:/m.test(body.join('\n'))) return 'major'
  if (m[1] === 'feat') return 'minor'
  if (['fix', 'perf', 'refactor', 'revert'].includes(m[1] ?? '')) return 'patch'
  return null
}

/** `version` (x.y.z) raised by `by`. */
export function bump(version: string, by: Bump): string {
  const m = version.match(SEMVER)
  if (!m) throw new Error(`Invalid version: ${version}`)
  const [major, minor, patch] = m.slice(1).map(Number) as [number, number, number]
  if (by === 'major') return `${major + 1}.0.0`
  if (by === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

/** The version after `last` (the latest release, without the "v"), or null when the commits release nothing. */
export function nextVersion(last: string, commits: string[], by: Bump | 'auto' = 'auto'): string | null {
  if (by !== 'auto') return bump(last, by)
  const weights = commits.map(classify).filter((w): w is Bump => w !== null)
  if (!weights.length) return null
  return bump(last, weights.reduce((a, b) => (WEIGHT[b] > WEIGHT[a] ? b : a)))
}

/** The highest vX.Y.Z tag, without the "v", or null before the first release. Other tags are ignored. */
export function latest(tags: string[]): string | null {
  const parts = (v: string) => v.split('.').map(Number) as [number, number, number]
  const versions = tags.map((t) => t.trim().replace(/^v/, '')).filter((t) => SEMVER.test(t))
  versions.sort((a, b) => {
    const [pa, pb] = [parts(a), parts(b)]
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
  })
  return versions.at(-1) ?? null
}

/** Release notes grouped by weight, with the title of each commit (without its type). */
export function notes(commits: string[]): string {
  const groups: Record<Bump, string[]> = { major: [], minor: [], patch: [] }
  for (const c of commits) {
    const weight = classify(c)
    if (!weight) continue
    const title = (c.split('\n')[0] ?? '').replace(/^\w+(\([^)]*\))?!?:\s*/, '')
    groups[weight].push(title.charAt(0).toUpperCase() + title.slice(1))
  }
  const sections = (['major', 'minor', 'patch'] as const)
    .filter((k) => groups[k].length)
    .map((k) => `### ${TITLES[k]}\n\n${groups[k].map((t) => `- ${t}`).join('\n')}`)
  return sections.join('\n\n') || 'Internal changes only.'
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

/** Full messages of the commits after the tag of `last` (all of them before the first release), merges left out. */
function commitsSince(last: string | null): string[] {
  const range = last ? [`v${last}..HEAD`] : ['HEAD']
  return git('log', '--no-merges', '--format=%B%x1e', ...range)
    .split('\x1e')
    .map((c) => c.trim())
    .filter(Boolean)
}

function main(argv: string[]): void {
  const last = latest(git('tag', '--list', 'v*').split('\n'))
  if (argv.includes('--notes')) {
    console.log(notes(commitsSince(last)))
    return
  }
  const i = argv.indexOf('--bump')
  const by = i >= 0 ? (argv[i + 1] ?? '') : 'auto'
  if (!BUMPS.includes(by)) throw new Error(`Invalid --bump: ${by}. Use auto, patch, minor or major.`)
  // Before the first tag, the version in package.json is the first release.
  const version = last
    ? nextVersion(last, commitsSince(last), by as Bump | 'auto')
    : (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
  console.log(`release=${version !== null}`)
  console.log(`version=${version ?? ''}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2))
