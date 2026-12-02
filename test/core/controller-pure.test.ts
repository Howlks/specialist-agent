// Pure parts of the controller: tokens, ranking, front matter, TOML, profiles and the catalog link.
import { describe, expect, it } from 'vitest'
import { createCatalogLinker } from '../../src/core/controller/catalog-link.ts'
import { descriptionWithoutSecrets, serverDescription } from '../../src/core/controller/mcp-description.ts'
import { firstLine, parseFrontmatter } from '../../src/core/controller/frontmatter.ts'
import { defaultProfiles, findProfile, matches, mergeProfiles, suggestProfile } from '../../src/core/controller/profiles.ts'
import { createIndex, search, stem, terms } from '../../src/core/controller/ranking.ts'
import { ROUTER_DESCRIPTION, routerRule, routerSkill } from '../../src/core/controller/router.ts'
import { estimateTokens, formatTokens, fullMcpCost, listingCost, mcpNamesCost, toolCost } from '../../src/core/controller/tokens.ts'
import { appendTable, keyDefined, keyParts, parseToml, removeTable, setKey, tableByPath } from '../../src/core/controller/toml.ts'
import { type Ai, type CreatedEntry, itemId } from '../../src/core/controller/types.ts'
import { LEGACY_ROUTER_MARKER, ownLegacyEntries } from '../../src/core/controller/legacy.ts'

import { catalog } from './fake-catalog.ts'

describe('context cost', () => {
  it('estimates ~4 characters per token', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
    expect(estimateTokens('x'.repeat(400))).toBe(100)
  })

  it('the skill list cuts the description at 1,536 characters', () => {
    const long = 'a'.repeat(5000)
    expect(listingCost('s', long)).toBe(estimateTokens(`- s: ${'a'.repeat(1536)}`))
    expect(listingCost('name', 'short')).toBe(estimateTokens('- name: short'))
    expect(listingCost('n', 'd', { extra: '/x/SKILL.md' })).toBeGreaterThan(listingCost('n', 'd'))
  })

  it('MCP tools: the full schema costs more than the names only', () => {
    const tools = [
      { name: 'navigate', description: 'Open a page in the browser and wait for it to load completely.', inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'Address' } }, required: ['url'] } },
      { name: 'click', description: 'Click an element.', inputSchema: { type: 'object', properties: { ref: { type: 'string' } } } },
    ]
    const full = fullMcpCost(tools)
    expect(full).toBe(toolCost(tools[0]!) + toolCost(tools[1]!))
    expect(mcpNamesCost('playwright', tools)).toBeLessThan(full)
    expect(mcpNamesCost('playwright', tools)).toBe(estimateTokens('mcp__playwright__navigate') + 1 + estimateTokens('mcp__playwright__click') + 1)
  })

  it('formats thousands in the process language', () => {
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(1234)).toBe('1.2k')
    expect(formatTokens(2000)).toBe('2k')
    expect(formatTokens(150000)).toBe('150k')
    const before = process.env.SPECIALIST_LANG
    process.env.SPECIALIST_LANG = 'pt'
    try {
      expect(formatTokens(950)).toBe('950')
      expect(formatTokens(1234)).toBe('1,2 mil')
      expect(formatTokens(2000)).toBe('2 mil')
      expect(formatTokens(150000)).toBe('150 mil')
    } finally {
      if (before === undefined) delete process.env.SPECIALIST_LANG
      else process.env.SPECIALIST_LANG = before
    }
  })
})

describe('local ranking (BM25)', () => {
  const docs = [
    { id: 'remotion', name: 'remotion-video', description: 'Create videos with Remotion and React: animation and rendering.', tags: ['video'] },
    { id: 'captions', name: 'subtitles', description: 'Add subtitles and captions to video files with ffmpeg.' },
    { id: 'web', name: 'frontend-ui', description: 'Build web pages and UI components with React and Tailwind.' },
    { id: 'sql', name: 'sql-helper', description: 'Write SQL queries for Postgres databases and data analysis.' },
    { id: 'godot', name: 'game-designer', description: 'Designs Godot game levels and mechanics.' },
  ]
  const index = createIndex(docs)

  it('stems join plural and gerund', () => {
    expect(stem('videos')).toBe(stem('video'))
    expect(terms('animações')).toEqual(terms('animacao'))
    expect(stem('testing')).toBe(stem('test'))
    expect(terms('Remotion-Video para o YouTube')).toEqual(['remoti', 'video', 'youtub', 'tube'])
    expect(terms('frontendDesign')).toEqual(['fronte', 'fronte', 'design'])
  })

  it('finds the right skills for the task, the name before the description', () => {
    expect(search(index, 'make a video with remotion')[0]!.doc.id).toBe('remotion')
    expect(search(index, 'banco de dados postgres')[0]!.doc.id).toBe('sql')
    expect(search(index, 'landing page em react com tailwind')[0]!.doc.id).toBe('web')
  })

  it('synonyms link Portuguese and English', () => {
    const r = search(index, 'colocar legenda no vídeo').map((x) => x.doc.id)
    expect(r[0]).toBe('captions')
    expect(r).toContain('remotion')
    expect(search(index, 'criar um jogo')[0]!.doc.id).toBe('godot')
    expect(search(index, 'planilha de dados')[0]!.doc.id).toBe('sql')
  })

  it('without a useful word or a hit, returns nothing', () => {
    expect(search(index, 'o a de para')).toEqual([])
    expect(search(index, 'xyzzy')).toEqual([])
    expect(search(createIndex([]), 'video')).toEqual([])
  })

  it('respects the limit', () => {
    expect(search(index, 'video react', { limit: 1 })).toHaveLength(1)
  })
})

describe('YAML front matter', () => {
  it('reads text, quotes, booleans, lists and blocks', () => {
    const text = [
      '---',
      'name: "my-skill"',
      "description: 'It''s great'",
      'disable-model-invocation: true',
      'tools: [Read, Write]',
      'paths:',
      '  - "*.ts"',
      '  - src/**',
      'metadata:',
      '  author: x',
      'when_to_use: >-',
      '  when the task',
      '  is about video',
      'long: first line',
      '  continues here',
      '---',
      '',
      '# Body',
    ].join('\n')
    const { fields, body } = parseFrontmatter(text)
    expect(fields.name).toBe('my-skill')
    expect(fields.description).toBe("It's great")
    expect(fields['disable-model-invocation']).toBe(true)
    expect(fields.tools).toEqual(['Read', 'Write'])
    expect(fields.paths).toEqual(['*.ts', 'src/**'])
    expect(fields.metadata).toBeUndefined()
    expect(fields.when_to_use).toBe('when the task is about video')
    expect(fields.long).toBe('first line continues here')
    expect(body.trim()).toBe('# Body')
    expect(firstLine(body)).toBe('Body')
  })

  it('without front matter, everything is body; accepts CRLF and BOM', () => {
    expect(parseFrontmatter('just text').fields).toEqual({})
    expect(parseFrontmatter(String.fromCharCode(0xfeff) + '---\r\nname: x\r\n---\r\nbody').fields.name).toBe('x')
  })

  it('the router is small and reads back', () => {
    expect(estimateTokens(ROUTER_DESCRIPTION)).toBeLessThan(40)
    expect(parseFrontmatter(routerSkill()).fields).toEqual({ name: 'specialist-context-router', description: ROUTER_DESCRIPTION })
    expect(parseFrontmatter(routerRule()).fields).toEqual({ description: ROUTER_DESCRIPTION, alwaysApply: false })
    for (const tool of ['find_skills', 'load_skill', 'activate_profile']) expect(routerSkill()).toContain(tool)
  })
})

describe('Codex TOML', () => {
  const text = [
    'model = "gpt-5" # comment',
    '',
    '[mcp_servers.blender]',
    'command = "uvx"',
    'args = [',
    '  "blender-mcp", # one',
    "  'other',",
    ']',
    'env = { KEY = "v", N = 2 }',
    '',
    '[mcp_servers."with space".env]',
    'A = "1"',
    '',
    '[mcp_servers.idle]',
    'command = "npx"',
    'enabled = false',
    '',
    '[[skills.config]]',
    'path = "C:\\\\x\\\\SKILL.md"',
    'enabled = false',
  ].join('\n')

  it('reads tables, multi-line lists and inline tables', () => {
    const ts = parseToml(text)
    expect(ts[0]!.values.model).toBe('gpt-5')
    const b = tableByPath(ts, ['mcp_servers', 'blender'])!
    expect(b.values).toEqual({ command: 'uvx', args: ['blender-mcp', 'other'], env: { KEY: 'v', N: 2 } })
    expect(tableByPath(ts, ['mcp_servers', 'with space', 'env'])!.values.A).toBe('1')
    expect(tableByPath(ts, ['mcp_servers', 'idle'])!.values.enabled).toBe(false)
    const list = ts.find((x) => x.isList)!
    expect(list.path).toEqual(['skills', 'config'])
    expect(list.values.path).toBe('C:\\x\\SKILL.md')
    expect(keyParts('a."b.c".d')).toEqual(['a', 'b.c', 'd'])
  })

  it('changes one key by touching only its line', () => {
    const off = setKey(text, ['mcp_servers', 'blender'], 'enabled', 'false')!
    expect(tableByPath(parseToml(off), ['mcp_servers', 'blender'])!.values.enabled).toBe(false)
    expect(off.split('\n').length).toBe(text.split('\n').length + 1)
    expect(off).toContain('model = "gpt-5" # comment')
    const back = setKey(off, ['mcp_servers', 'blender'], 'enabled', null)!
    expect(back).toBe(text)
    const on = setKey(text, ['mcp_servers', 'idle'], 'enabled', 'true')!
    expect(tableByPath(parseToml(on), ['mcp_servers', 'idle'])!.values.enabled).toBe(true)
    expect(setKey(text, ['mcp_servers', 'missing'], 'enabled', 'false')).toBeNull()
  })

  it('appends and removes a whole table', () => {
    const withIt = appendTable(text, ['mcp_servers', 'specialist-context'], { command: 'npx', args: ['-y', 'specialist-context', 'mcp'] })
    expect(tableByPath(parseToml(withIt), ['mcp_servers', 'specialist-context'])!.values).toEqual({ command: 'npx', args: ['-y', 'specialist-context', 'mcp'] })
    expect(withIt).toContain('args = ["-y", "specialist-context", "mcp"]')
    const without = removeTable(withIt, ['mcp_servers', 'specialist-context'])!
    expect(tableByPath(parseToml(without), ['mcp_servers', 'specialist-context'])).toBeUndefined()
    expect(without.trimEnd()).toBe(text.trimEnd())
    expect(appendTable('', ['a'], { x: true })).toBe('[a]\nx = true\n')
  })

  it('a key path defined as a header, an inline table or dotted keys counts as existing', () => {
    const path = ['mcp_servers', 'specialist-context']
    expect(keyDefined(parseToml(text), ['mcp_servers', 'blender'])).toBe(true)
    expect(keyDefined(parseToml(text), ['mcp_servers', 'with space'])).toBe(true)
    expect(keyDefined(parseToml(text), path)).toBe(false)
    expect(keyDefined(parseToml('[mcp_servers]\n"specialist-context" = { command = "npx", args = ["x"] }\n'), path)).toBe(true)
    expect(keyDefined(parseToml('[mcp_servers]\nspecialist-context.command = "npx"\n'), path)).toBe(true)
    expect(keyDefined(parseToml('mcp_servers.specialist-context.command = "npx"\n[other]\n'), path)).toBe(true)
    expect(keyDefined(parseToml('mcp_servers = { specialist-context = { command = "npx" } }\n'), path)).toBe(true)
    expect(keyDefined(parseToml('[mcp_servers.specialist-context.env]\nA = "1"\n'), path)).toBe(true)
    expect(keyDefined(parseToml('[mcp_servers]\nother = { command = "npx" }\n'), path)).toBe(false)
  })
})

describe('profiles', () => {
  const profiles = defaultProfiles(catalog)
  const p = (id: string) => profiles.find((x) => x.id === id)!

  it('come from the catalog themes, with video, web, dados and jogos', () => {
    const ids = profiles.map((x) => x.id)
    for (const id of ['video', 'web', 'dados', 'jogos', 'dev', 'terminal', 'local', 'reversa']) expect(ids).toContain(id)
    expect(p('video').categories).toContain('midia')
    expect(p('jogos').catalogItems.length).toBeGreaterThan(0)
    for (const id of p('jogos').catalogItems) expect(catalog.pacotes.some((x) => x.tema === 'jogos' && x.mods.includes(id))).toBe(true)
    expect(defaultProfiles(null).map((x) => x.id).sort()).toEqual(ids.slice().sort())
    expect(p('dados').name).toBe('Data')
  })

  it('English aliases find the default profiles with Portuguese ids; a profile with that very id wins', () => {
    expect(findProfile(profiles, 'data')!.id).toBe('dados')
    expect(findProfile(profiles, 'GAMES')!.id).toBe('jogos')
    expect(findProfile(profiles, 'reverse')!.id).toBe('reversa')
    expect(findProfile(profiles, 'nope')).toBeNull()
    const mine = mergeProfiles(profiles, { version: 1, pinned: [], profiles: { data: { name: 'Mine' } } })
    expect(findProfile(mine, 'data')!.name).toBe('Mine')
  })

  it('an item belongs by its name, its tags or two words in the description', () => {
    const item = (name: string, description = '', tags: string[] = []) => ({ id: `claude:skill:${name}`, name, description, tags })
    expect(matches(p('video'), item('remotion-video'))).toBe(true)
    expect(matches(p('video'), item('helper', 'Adds subtitles to video files'))).toBe(true)
    expect(matches(p('video'), item('helper', 'Mentions a video once'))).toBe(false)
    expect(matches(p('web'), item('x', '', ['sites']))).toBe(true)
    expect(matches(p('dados'), item('sql-helper', 'Write SQL queries'))).toBe(true)
    expect(matches(p('jogos'), item('frontend-ui', 'Build web pages'))).toBe(false)
    expect(matches(p('jogos'), { ...item('anything'), catalogId: p('jogos').catalogItems[0] })).toBe(true)
  })

  it('a default profile does not pull an item by one generic word; a precise word still does', () => {
    const item = (name: string, description = '') => ({ id: `claude:skill:${name}`, name, description, tags: [] })
    for (const [profile, generic] of [
      ['dev', 'code-helper'],
      ['dev', 'test-runner'],
      ['dev', 'git-notes'],
      ['web', 'web-scraper'],
      ['web', 'ui-kit'],
      ['dados', 'data-cleaner'],
      ['local', 'model-picker'],
      ['video', 'image-resizer'],
      ['video', 'edit-notes'],
      ['terminal', 'token-counter'],
    ] as const)
      expect(matches(p(profile), item(generic)), `${profile} ${generic}`).toBe(false)
    for (const [profile, precise] of [
      ['dev', 'typescript-helper'],
      ['web', 'tailwind-kit'],
      ['dados', 'sql-helper'],
      ['local', 'ollama-runner'],
      ['video', 'ffmpeg-tools'],
      ['terminal', 'tmux-layouts'],
    ] as const)
      expect(matches(p(profile), item(precise)), `${profile} ${precise}`).toBe(true)
    // The 2-point rule stays: two description words still add up.
    expect(matches(p('dev'), item('helper', 'Lint and refactor TypeScript'))).toBe(true)
  })

  it('the person changes and creates profiles; include and exclude beat the keywords', () => {
    const m = mergeProfiles(profiles, { version: 1, pinned: [], profiles: { video: { include: ['frontend-ui'], exclude: ['remotion-video'] }, podcast: { name: 'Podcast', keywords: ['podcast', 'audio'] }, 'X Y': { name: 'invalid' } } })
    const video = m.find((x) => x.id === 'video')!
    expect(video.keywords).toEqual(p('video').keywords)
    expect(matches(video, { id: 'a', name: 'frontend-ui', description: '', tags: [] })).toBe(true)
    expect(matches(video, { id: 'b', name: 'remotion-video', description: '', tags: [] })).toBe(false)
    expect(m.find((x) => x.id === 'podcast')!.name).toBe('Podcast')
    expect(m.some((x) => x.id === 'X Y')).toBe(false)
  })

  it('suggests the task profile, in Portuguese or English', () => {
    expect(suggestProfile(profiles, 'editar um vídeo para o youtube')!.id).toBe('video')
    expect(suggestProfile(profiles, 'consulta sql no postgres')!.id).toBe('dados')
    expect(suggestProfile(profiles, 'a new level in my godot game')!.id).toBe('jogos')
    // "level" is no longer a keyword (it is generic) and "godot" alone is one keyword: 1 point, below the rule.
    expect(suggestProfile(profiles, 'a new level in godot')).toBeNull()
    expect(suggestProfile(profiles, 'xyzzy')).toBeNull()
    expect(suggestProfile(profiles, 'edit a video with subtitles')!.id).toBe('video')
  })

  it('a single weak word in common (a keyword or the description) suggests no profile', () => {
    // "ffmpeg" is only a keyword of video (1 point): below the 2-point rule.
    expect(suggestProfile(profiles, 'ffmpeg')).toBeNull()
    expect(suggestProfile(profiles, 'ffmpeg remotion')!.id).toBe('video')
  })
})

describe('item ids', () => {
  it('keep the kind and project segments of the shared contract', () => {
    expect(itemId('claude', 'agent', 'x', 'user')).toBe('claude:agente:x')
    expect(itemId('claude', 'command', 'x', 'user')).toBe('claude:comando:x')
    expect(itemId('cursor', 'rule', 'x', 'project')).toBe('cursor:projeto:regra:x')
    expect(itemId('codex', 'instructions', 'AGENTS.md', 'user')).toBe('codex:instrucoes:AGENTS.md')
    expect(itemId('claude', 'skill', 'x', 'project')).toBe('claude:projeto:skill:x')
  })
})

describe('catalog link', () => {
  it('recognizes an item by id, plugin and server, and inherits categories and theme', () => {
    const link = createCatalogLinker(catalog)
    const fd = link('frontend-design@claude-plugins-official')
    expect(fd?.id).toBe('frontend-design')
    expect(fd?.cats).toContain('design')
    expect(link('not-in-the-catalog')).toBeNull()
    expect(createCatalogLinker(null)('frontend-design')).toBeNull()
  })
})

describe('a server description without secrets (R16)', () => {
  it('by address: only scheme and host; by command: the executable and, for launchers, the package', () => {
    expect(serverDescription({ url: 'https://u:p@mcp.example.com:8443/x?key=SEC#frag' })).toBe('https://mcp.example.com:8443')
    expect(serverDescription({ url: 'not an address' })).toBe('')
    expect(serverDescription({ command: 'npx', args: ['-y', 'package@1', '--token=SEC'] })).toBe('npx package@1')
    expect(serverDescription({ command: 'uvx', args: ['--from', 'git+https://u:SEC@host.io/repo', 'x'] })).toBe('uvx git+https://host.io')
    expect(serverDescription({ command: 'bunx', args: ['package'] })).toBe('bunx package')
    expect(serverDescription({ command: 'pnpm', args: ['dlx', '--silent', 'package', '--key', 'SEC'] })).toBe('pnpm dlx package')
    expect(serverDescription({ command: 'docker', args: ['run', '-e', 'KEY=SEC', 'image'] })).toBe('docker')
    expect(serverDescription({ command: 'node', args: ['server.js', '--password=SEC'] })).toBe('node')
    expect(serverDescription({ command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-context', 'mcp'] })).toBe('npx specialist-context')
    expect(serverDescription({ command: 'npx' })).toBe('npx')
    expect(serverDescription({})).toBe('')
  })

  it('a description written with the whole line becomes the new one, and the new one stays as it is', () => {
    expect(descriptionWithoutSecrets('npx -y package@1 --token=SEC')).toBe('npx package@1')
    expect(descriptionWithoutSecrets('https://h.io/mcp?api_key=SEC')).toBe('https://h.io')
    expect(descriptionWithoutSecrets('docker run -e KEY=SEC image')).toBe('docker')
    for (const fresh of ['npx package@1', 'https://h.io', 'docker', 'pnpm dlx package', 'node', '']) expect(descriptionWithoutSecrets(fresh)).toBe(fresh)
  })
})

describe('which old-name entries an older build of this controller created', () => {
  const marked = `# router\n\n${LEGACY_ROUTER_MARKER} and tells how to undo it.\n`
  const router = (ai: Ai, dir: string, own: boolean): CreatedEntry => ({ ai, lever: { mode: 'file', path: `/h/${dir}/skills/specialist-roteador/SKILL.md` }, value: own ? marked : '# router\n' })
  const server = (ai: Ai): CreatedEntry =>
    ai === 'codex'
      ? { ai, lever: { mode: 'toml', file: '/h/.codex/config.toml', table: ['mcp_servers', 'specialist-agent'] }, value: {} }
      : { ai, lever: { mode: 'json', file: `/h/${ai}.json`, key: ['mcpServers', 'specialist-agent'] }, value: {} }

  it('its marked routers and the connectors of its AIs and of the AIs that saw its router', () => {
    const created = [router('claude', '.claude', true), server('claude'), server('cursor'), server('codex')]
    expect(ownLegacyEntries(created)).toEqual(created)
  })

  it('a connector of an AI without its own router stays when the manager has an old router too: it may belong to the manager', () => {
    const managerRouter = router('codex', '.agents', false)
    const created = [managerRouter, server('codex'), router('claude', '.claude', true), server('claude'), server('cursor')]
    expect(ownLegacyEntries(created)).toEqual([created[2], created[3]])
  })

  it('a connector recorded before any marked router does not belong to this controller', () => {
    const created = [server('cursor'), router('claude', '.claude', true), server('claude')]
    expect(ownLegacyEntries(created)).toEqual([created[1], created[2]])
  })

  it('with no marked router, nothing is legacy', () => {
    expect(ownLegacyEntries([router('claude', '.claude', false), server('claude'), server('cursor')])).toEqual([])
  })
})
