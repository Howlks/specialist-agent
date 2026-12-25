// A fake user home folder with Claude Code, Cursor and Codex, for the controller tests.
// Nothing here touches the real ~/.claude, ~/.cursor or ~/.codex.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { expect } from 'vitest'
import type { Ai } from '../../src/core/controller/types.ts'
import type { OS } from '../../src/core/types.ts'
import type { Controller } from '../../src/core/node/controller/controller.ts'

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

/** Takes out the router and the connector, which stay when the library empties: what is left must be what was there before. */
export function removeRouter(ctl: Pick<Controller, 'library'>): void {
  for (const ai of new Set(ctl.library.read().created.map((c) => c.ai))) expect(ctl.library.removeCreated(ai).kept).toEqual([])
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

interface Place {
  home: string
  project: string
  os: OS
}
const appFolder = (p: Place, name: string) => (p.os === 'win' ? join(p.home, 'AppData', 'Roaming', name) : join(p.home, '.config', name))
const instructions = '# Rules\n\nRun the tests.\n'

/**
 * One AI alone in a home folder, as it leaves it: a user skill and a user server at least, one project item and one
 * instructions file. The common battery runs on each; an AI of `AIS` without a part here makes it fail.
 */
export const AI_PARTS: Record<Ai, (p: Place) => void> = {
  claude({ home, project }) {
    write(join(home, '.claude', 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.claude.json'), { mcpServers: { local: { command: 'npx', args: ['a-mcp'] }, last: { type: 'http', url: 'https://x.io/mcp' } } })
    write(join(project, '.claude', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, 'CLAUDE.md'), instructions)
  },
  cursor({ home, project }) {
    write(join(home, '.cursor', 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.claude', 'skills', 'foreign', 'SKILL.md'), skill('foreign', 'A Claude Code skill.'))
    write(join(home, '.cursor', 'mcp.json'), { mcpServers: { local: { command: 'npx', args: ['a-mcp'] } } })
    write(join(project, '.cursor', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, 'AGENTS.md'), instructions)
  },
  codex({ home, project }) {
    write(join(home, '.agents', 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.codex', 'config.toml'), '[mcp_servers.local]\ncommand = "npx"\nargs = ["a-mcp"]\n')
    write(join(project, '.agents', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, 'AGENTS.md'), instructions)
  },
  antigravity({ home, project }) {
    write(join(home, '.gemini', 'config', 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.agents', 'skills', 'common', 'SKILL.md'), skill('common', 'A shared skill.'))
    write(join(home, '.gemini', 'skills', 'foreign', 'SKILL.md'), skill('foreign', 'A Gemini CLI skill.'))
    write(join(home, '.gemini', 'config', 'mcp_config.json'), { mcpServers: { local: { command: 'npx', args: ['a-mcp'] }, remote: { serverUrl: 'https://x.io/mcp' }, off: { command: 'node', args: ['off.js'], disabled: true } } })
    write(join(home, '.gemini', 'config', 'rules', 'style.md'), '---\ntrigger: always_on\n---\n\nUse strict TypeScript.\n')
    write(join(home, '.gemini', 'GEMINI.md'), instructions)
    write(join(project, '.agents', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, '.agents', 'mcp_config.json'), { mcpServers: { shared: { command: 'node', args: ['p.js'] } } })
  },
  vscode(p) {
    const { home, project } = p
    write(join(home, '.copilot', 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.agents', 'skills', 'common', 'SKILL.md'), skill('common', 'A shared skill.'))
    write(join(home, '.copilot', 'mcp-config.json'), { mcpServers: { local: { type: 'local', command: 'npx', args: ['a-mcp'], tools: ['*'] }, remote: { type: 'http', url: 'https://x.io/mcp', tools: ['*'] } } })
    write(join(appFolder(p, 'Code'), 'User', 'mcp.json'), '{\n\t// Servers of the profile\n\t"servers": {\n\t\t// kept\n\t\t"older": { "command": "npx", "args": ["b-mcp"] },\n\t\t"next": {\n\t\t\t"url": "https://y.io/mcp",\n\t\t},\n\t},\n\t"inputs": []\n}\n')
    write(join(home, '.copilot', 'copilot-instructions.md'), instructions)
    write(join(project, '.github', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, '.vscode', 'mcp.json'), { servers: { shared: { command: 'node', args: ['p.js'] } } })
  },
  'gemini-cli'({ home, project }) {
    write(join(home, '.gemini', 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.agents', 'skills', 'common', 'SKILL.md'), skill('common', 'A shared skill.'))
    write(join(home, '.gemini', 'settings.json'), '{\n  // My theme\n  "ui": { "theme": "Default" },\n  "mcpServers": {\n    /* local ones */\n    "local": { "command": "npx", "args": ["a-mcp"] },\n    "remote": {\n      "httpUrl": "https://x.io/mcp"\n    }\n  }\n}\n')
    write(join(home, '.gemini', 'GEMINI.md'), instructions)
    write(join(project, '.gemini', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, '.gemini', 'settings.json'), { mcpServers: { shared: { command: 'node', args: ['p.js'] } } })
  },
  windsurf(p) {
    const { home, project } = p
    const devin = appFolder(p, 'devin')
    write(join(devin, 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.codeium', 'windsurf', 'skills', 'older', 'SKILL.md'), skill('older', 'From Windsurf.'))
    write(join(home, '.agents', 'skills', 'common', 'SKILL.md'), skill('common', 'A shared skill.'))
    write(join(home, '.claude', 'skills', 'foreign', 'SKILL.md'), skill('foreign', 'A Claude Code skill.'))
    write(join(devin, 'mcp_config.json'), '{\r\n    // Servers\r\n    "mcpServers": {\r\n        "local": {\r\n            "command": "npx",\r\n            "args": ["a-mcp"]\r\n        },\r\n        "remote": { "url": "https://x.io/mcp", "transport": "http" }\r\n    }\r\n}\r\n')
    write(join(home, '.codeium', 'windsurf', 'mcp_config.json'), { mcpServers: { legacy: { serverUrl: 'https://y.io/mcp' } } })
    write(join(home, '.devin', 'rules', 'style.md'), '---\ntrigger: model_decision\ndescription: Style of the code\n---\n\nUse strict TypeScript.\n')
    write(join(home, '.devin', 'global_rules.md'), instructions)
    write(join(project, '.devin', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, '.devin', 'mcp_config.json'), { mcpServers: { shared: { command: 'node', args: ['p.js'] } } })
  },
  opencode({ home, project }) {
    const dir = join(home, '.config', 'opencode')
    write(join(dir, 'skills', 'own', 'SKILL.md'), skill('own', 'Its own skill.'))
    write(join(home, '.agents', 'skills', 'common', 'SKILL.md'), skill('common', 'A shared skill.'))
    write(join(home, '.claude', 'skills', 'foreign', 'SKILL.md'), skill('foreign', 'A Claude Code skill.'))
    write(join(dir, 'opencode.jsonc'), '{\n  "$schema": "https://opencode.ai/config.json",\n  "mcp": {\n    // The older shape\n    "older": { "type": "local", "command": ["npx", "b-mcp"], "enabled": true },\n    "servers": {\n      "local": {\n        "type": "local",\n        "command": ["npx", "a-mcp"],\n      },\n      "remote": { "type": "remote", "url": "https://x.io/mcp" },\n    },\n  },\n}\n')
    write(join(dir, 'AGENTS.md'), instructions)
    write(join(project, '.opencode', 'skills', 'proj', 'SKILL.md'), skill('proj', 'Project skill.'))
    write(join(project, 'opencode.json'), { mcp: { servers: { shared: { type: 'local', command: ['node', 'p.js'] } } } })
  },
}

/** A home folder with one AI only (see `AI_PARTS`), or an empty one. */
export function makeAiHome(ai: Ai | null, os: OS = 'linux') {
  const root = mkdtempSync(join(tmpdir(), 'sa-ai-'))
  const home = join(root, 'home')
  const project = join(root, 'project')
  mkdirSync(home)
  // The project is a repository: the reading of its instructions stops here.
  mkdirSync(join(project, '.git'), { recursive: true })
  if (ai) AI_PARTS[ai]({ home, project, os })
  return { root, home, project }
}
