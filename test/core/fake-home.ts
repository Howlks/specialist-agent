// A fake user home folder with Claude Code, Cursor and Codex, for the controller tests.
// Nothing here touches the real ~/.claude, ~/.cursor or ~/.codex.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

export function write(file: string, text: string | object): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2))
}

export const skill = (name: string, description: string, extra = '') => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nInstructions of ${name}.\n`

/** Every file (relative path → content), to prove nothing vanished. */
export function snapshot(root: string, ignore: (rel: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      const rel = relative(root, p).replace(/\\/g, '/')
      if (ignore(rel)) continue
      if (statSync(p).isDirectory()) walk(p)
      else out[rel] = readFileSync(p, 'utf8')
    }
  }
  walk(root)
  return out
}

export function makeHome() {
  const root = mkdtempSync(join(tmpdir(), 'sa-controller-'))
  const home = join(root, 'home')
  const project = join(root, 'project')
  const cache = join(home, 'plugcache')

  // Claude Code
  write(join(home, '.claude', 'skills', 'remotion-video', 'SKILL.md'), skill('remotion-video', 'Create videos with Remotion and React: animation, rendering and captions.'))
  write(join(home, '.claude', 'skills', 'remotion-video', 'rules', 'timing.md'), 'Use frames, not seconds.')
  write(join(home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'), skill('frontend-ui', 'Build web pages and UI components with React and Tailwind.'))
  write(join(home, '.claude', 'skills', 'sql-helper', 'SKILL.md'), skill('sql-helper', 'Write SQL queries for Postgres databases and data analysis.'))
  write(join(home, '.claude', 'skills', 'manual-only', 'SKILL.md'), skill('manual-only', 'Only when the user types /manual-only.', 'disable-model-invocation: true\n'))
  write(join(home, '.claude', 'skills', 'caveman', 'SKILL.md'), skill('caveman', 'Terse answers that save tokens.'))
  write(join(home, '.claude', 'agents', 'game-designer.md'), '---\nname: game-designer\ndescription: Designs Godot game levels and mechanics.\ntools: Read, Write\n---\n\nYou design games.\n')
  write(join(home, '.claude', 'commands', 'deploy.md'), '---\ndescription: Deploy the app to production\n---\n\nRun the deploy.\n')
  write(join(home, '.claude', 'CLAUDE.md'), '# Rules\n\nAnswer in English.\n')
  write(join(home, '.claude', 'settings.json'), { enabledPlugins: { 'vid@mkt': true, 'hooky@mkt': true }, theme: 'dark' })
  write(join(home, '.claude', 'plugins', 'installed_plugins.json'), {
    version: 2,
    plugins: {
      'vid@mkt': [{ scope: 'user', installPath: join(cache, 'vid'), version: '1.0.0' }],
      'hooky@mkt': [{ scope: 'user', installPath: join(cache, 'hooky'), version: '2.0.0' }],
    },
  })
  write(join(cache, 'vid', '.claude-plugin', 'plugin.json'), { name: 'vid', description: 'Video tools' })
  write(join(cache, 'vid', 'skills', 'subtitles', 'SKILL.md'), skill('subtitles', 'Add subtitles and captions to video files with ffmpeg.'))
  write(join(cache, 'vid', 'agents', 'editor.md'), '---\nname: editor\ndescription: Edits video timelines.\n---\n\nEdit.\n')
  write(join(cache, 'hooky', '.claude-plugin', 'plugin.json'), { name: 'hooky', description: 'Lint on save' })
  write(join(cache, 'hooky', 'hooks', 'hooks.json'), { hooks: {} })
  write(join(cache, 'hooky', 'skills', 'lint', 'SKILL.md'), skill('lint', 'Lint TypeScript code.'))
  write(join(home, '.claude.json'), {
    numStartups: 3,
    mcpServers: {
      playwright: { type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] },
      postgres: { type: 'stdio', command: 'npx', args: ['-y', 'postgres-mcp'] },
    },
    projects: { [project.replace(/\\/g, '/')]: { mcpServers: { local1: { command: 'node', args: ['x.js'] } } } },
  })

  // Cursor
  write(join(home, '.cursor', 'mcp.json'), { mcpServers: { figma: { url: 'https://mcp.figma.com/mcp' } } })
  write(join(home, '.cursor', 'skills', 'cursor-web', 'SKILL.md'), skill('cursor-web', 'Tailwind landing pages.'))

  // Codex
  write(
    join(home, '.codex', 'config.toml'),
    [
      'model = "gpt-5"',
      '',
      '# servers',
      '[mcp_servers.blender]',
      'command = "uvx"',
      'args = ["blender-mcp"]',
      '',
      '[mcp_servers.idle]',
      'command = "npx"',
      'args = ["idle"]',
      'enabled = false',
      '',
      '[[skills.config]]',
      'name = "skill-off"',
      'enabled = false',
      '',
    ].join('\n'),
  )
  write(join(home, '.codex', 'AGENTS.md'), '# Codex\n\nAlways run the tests.\n')
  write(join(home, '.agents', 'skills', 'codex-data', 'SKILL.md'), skill('codex-data', 'Pandas and CSV data analysis.'))
  write(join(home, '.agents', 'skills', 'skill-off', 'SKILL.md'), skill('skill-off', 'Never loaded.'))

  // Open project
  write(join(project, '.claude', 'skills', 'proj-skill', 'SKILL.md'), skill('proj-skill', 'Project helper.'))
  write(join(project, '.cursor', 'rules', 'always.mdc'), '---\ndescription: Style\nalwaysApply: true\n---\n\n' + 'Use strict TypeScript. '.repeat(20))
  write(join(project, '.cursor', 'rules', 'by-ai.mdc'), '---\ndescription: Database rules\nalwaysApply: false\n---\n\nUse migrations.\n')
  write(join(project, '.cursor', 'rules', 'by-file.mdc'), '---\nglobs: "*.tsx"\nalwaysApply: false\n---\n\nUse components.\n')
  write(join(project, 'AGENTS.md'), '# Project\n\nRun npm test.\n')
  write(join(project, '.mcp.json'), { mcpServers: { shared: { command: 'npx', args: ['shared'] } } })

  return { root, home, project, cache, env: {} as Record<string, string | undefined> }
}
