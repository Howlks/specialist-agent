// Uma pasta de usuário falsa com Claude Code, Cursor e Codex, para os testes do controlador.
// Nada aqui toca o ~/.claude, o ~/.cursor ou o ~/.codex de verdade.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

export function escrever(arquivo: string, texto: string | object): void {
  mkdirSync(dirname(arquivo), { recursive: true })
  writeFileSync(arquivo, typeof texto === 'string' ? texto : JSON.stringify(texto, null, 2))
}

export const skill = (nome: string, descricao: string, extra = '') => `---\nname: ${nome}\ndescription: ${descricao}\n${extra}---\n\n# ${nome}\n\nInstruções de ${nome}.\n`

/** Todos os arquivos (caminho relativo → conteúdo), para provar que nada sumiu. */
export function fotografar(raiz: string, ignorar: (rel: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {}
  const andar = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      const rel = relative(raiz, p).replace(/\\/g, '/')
      if (ignorar(rel)) continue
      if (statSync(p).isDirectory()) andar(p)
      else out[rel] = readFileSync(p, 'utf8')
    }
  }
  andar(raiz)
  return out
}

export function montarCasa() {
  const raiz = mkdtempSync(join(tmpdir(), 'sa-controlador-'))
  const home = join(raiz, 'home')
  const projeto = join(raiz, 'projeto')
  const cache = join(home, 'plugcache')

  // Claude Code
  escrever(join(home, '.claude', 'skills', 'remotion-video', 'SKILL.md'), skill('remotion-video', 'Create videos with Remotion and React: animation, rendering and captions.'))
  escrever(join(home, '.claude', 'skills', 'remotion-video', 'rules', 'timing.md'), 'Use frames, not seconds.')
  escrever(join(home, '.claude', 'skills', 'frontend-ui', 'SKILL.md'), skill('frontend-ui', 'Build web pages and UI components with React and Tailwind.'))
  escrever(join(home, '.claude', 'skills', 'sql-helper', 'SKILL.md'), skill('sql-helper', 'Write SQL queries for Postgres databases and data analysis.'))
  escrever(join(home, '.claude', 'skills', 'manual-only', 'SKILL.md'), skill('manual-only', 'Only when the user types /manual-only.', 'disable-model-invocation: true\n'))
  escrever(join(home, '.claude', 'skills', 'caveman', 'SKILL.md'), skill('caveman', 'Terse answers that save tokens.'))
  escrever(join(home, '.claude', 'agents', 'game-designer.md'), '---\nname: game-designer\ndescription: Designs Godot game levels and mechanics.\ntools: Read, Write\n---\n\nYou design games.\n')
  escrever(join(home, '.claude', 'commands', 'deploy.md'), '---\ndescription: Deploy the app to production\n---\n\nRun the deploy.\n')
  escrever(join(home, '.claude', 'CLAUDE.md'), '# Regras\n\nResponda em português.\n')
  escrever(join(home, '.claude', 'settings.json'), { enabledPlugins: { 'vid@mkt': true, 'hooky@mkt': true }, theme: 'dark' })
  escrever(join(home, '.claude', 'plugins', 'installed_plugins.json'), {
    version: 2,
    plugins: {
      'vid@mkt': [{ scope: 'user', installPath: join(cache, 'vid'), version: '1.0.0' }],
      'hooky@mkt': [{ scope: 'user', installPath: join(cache, 'hooky'), version: '2.0.0' }],
    },
  })
  escrever(join(cache, 'vid', '.claude-plugin', 'plugin.json'), { name: 'vid', description: 'Video tools' })
  escrever(join(cache, 'vid', 'skills', 'subtitles', 'SKILL.md'), skill('subtitles', 'Add subtitles and captions to video files with ffmpeg.'))
  escrever(join(cache, 'vid', 'agents', 'editor.md'), '---\nname: editor\ndescription: Edits video timelines.\n---\n\nEdit.\n')
  escrever(join(cache, 'hooky', '.claude-plugin', 'plugin.json'), { name: 'hooky', description: 'Lint on save' })
  escrever(join(cache, 'hooky', 'hooks', 'hooks.json'), { hooks: {} })
  escrever(join(cache, 'hooky', 'skills', 'lint', 'SKILL.md'), skill('lint', 'Lint TypeScript code.'))
  escrever(join(home, '.claude.json'), {
    numStartups: 3,
    mcpServers: {
      playwright: { type: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] },
      postgres: { type: 'stdio', command: 'npx', args: ['-y', 'postgres-mcp'] },
    },
    projects: { [projeto.replace(/\\/g, '/')]: { mcpServers: { local1: { command: 'node', args: ['x.js'] } } } },
  })

  // Cursor
  escrever(join(home, '.cursor', 'mcp.json'), { mcpServers: { figma: { url: 'https://mcp.figma.com/mcp' } } })
  escrever(join(home, '.cursor', 'skills', 'cursor-web', 'SKILL.md'), skill('cursor-web', 'Tailwind landing pages.'))

  // Codex
  escrever(
    join(home, '.codex', 'config.toml'),
    [
      'model = "gpt-5"',
      '',
      '# conectores',
      '[mcp_servers.blender]',
      'command = "uvx"',
      'args = ["blender-mcp"]',
      '',
      '[mcp_servers.parado]',
      'command = "npx"',
      'args = ["parado"]',
      'enabled = false',
      '',
      '[[skills.config]]',
      'name = "skill-desligada"',
      'enabled = false',
      '',
    ].join('\n'),
  )
  escrever(join(home, '.codex', 'AGENTS.md'), '# Codex\n\nSempre rode os testes.\n')
  escrever(join(home, '.agents', 'skills', 'codex-data', 'SKILL.md'), skill('codex-data', 'Pandas and CSV data analysis.'))
  escrever(join(home, '.agents', 'skills', 'skill-desligada', 'SKILL.md'), skill('skill-desligada', 'Never loaded.'))

  // Projeto aberto
  escrever(join(projeto, '.claude', 'skills', 'proj-skill', 'SKILL.md'), skill('proj-skill', 'Project helper.'))
  escrever(join(projeto, '.cursor', 'rules', 'sempre.mdc'), '---\ndescription: Estilo\nalwaysApply: true\n---\n\n' + 'Use TypeScript estrito. '.repeat(20))
  escrever(join(projeto, '.cursor', 'rules', 'pela-ia.mdc'), '---\ndescription: Regras de banco de dados\nalwaysApply: false\n---\n\nUse migrations.\n')
  escrever(join(projeto, '.cursor', 'rules', 'por-arquivo.mdc'), '---\nglobs: "*.tsx"\nalwaysApply: false\n---\n\nUse componentes.\n')
  escrever(join(projeto, 'AGENTS.md'), '# Projeto\n\nRode npm test.\n')
  escrever(join(projeto, '.mcp.json'), { mcpServers: { compartilhado: { command: 'npx', args: ['shared'] } } })

  return { raiz, home, projeto, cache, env: {} as Record<string, string | undefined> }
}
