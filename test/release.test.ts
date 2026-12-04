// The release rules of the Publish workflow: which commits release, which version comes next, and the notes.
import { describe, expect, it } from 'vitest'
import { bump, classify, latest, nextVersion, notes } from '../scripts/release.ts'

describe('release', () => {
  it('weighs each conventional commit', () => {
    expect(classify('feat(cli): add a command')).toBe('minor')
    expect(classify('fix: keep the profile')).toBe('patch')
    expect(classify('perf: read the files once')).toBe('patch')
    expect(classify('refactor(core)!: drop the old API')).toBe('major')
    expect(classify('fix: move the file\n\nBREAKING CHANGE: the profile file moved')).toBe('major')
    expect(classify('docs: readme')).toBeNull()
    expect(classify('ci: pin an action')).toBeNull()
    expect(classify('chore(deps): bump vitest')).toBeNull()
    expect(classify('Merge pull request #8 from Howlks/fix')).toBeNull()
    expect(classify('Revert "feat: add a command"')).toBeNull()
  })

  it('raises the version by the heaviest commit', () => {
    expect(nextVersion('2.0.0', ['fix: a', 'docs: b'])).toBe('2.0.1')
    expect(nextVersion('2.0.0', ['fix: a', 'feat: b'])).toBe('2.1.0')
    expect(nextVersion('2.3.4', ['feat: b', 'fix!: c'])).toBe('3.0.0')
  })

  it('releases nothing for docs, ci, chore or test only', () => {
    expect(nextVersion('2.0.0', ['docs: a', 'ci: b', 'chore: c', 'test: d'])).toBeNull()
    expect(nextVersion('2.0.0', [])).toBeNull()
  })

  it('lets a manual run choose the bump', () => {
    expect(nextVersion('2.0.0', [], 'patch')).toBe('2.0.1')
    expect(nextVersion('2.0.0', ['feat: x'], 'major')).toBe('3.0.0')
  })

  it('finds the highest release tag', () => {
    expect(latest(['v1.0.0', 'v2.0.0', 'v1.10.0', 'v10.0.0-rc.1', 'other'])).toBe('2.0.0')
    expect(latest(['v1.9.0', 'v1.10.0'])).toBe('1.10.0')
    expect(latest([''])).toBeNull()
  })

  it('refuses a version that is not x.y.z', () => {
    expect(() => bump('2.0', 'patch')).toThrow('Invalid version')
  })

  it('groups the notes and leaves out commits that release nothing', () => {
    expect(notes(['fix(cli): keep the profile', 'feat: add a command', 'docs: readme'])).toBe(
      '### New\n\n- Add a command\n\n### Fixes and improvements\n\n- Keep the profile',
    )
    expect(notes(['docs: readme'])).toBe('Internal changes only.')
  })
})
