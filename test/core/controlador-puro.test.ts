// Partes puras do controlador: tokens, ranking, cabeçalhos, TOML, perfis e ligação com o catálogo.
import { describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { criarLigacao } from '../../src/core/controlador/catalogo.ts'
import { descricaoDeConector, descricaoSemSegredo } from '../../src/core/controlador/descricao-mcp.ts'
import { lerCabecalho, primeiraLinha } from '../../src/core/controlador/frontmatter.ts'
import { combina, mesclarPerfis, perfisPadrao, sugerirPerfil } from '../../src/core/controlador/perfis.ts'
import { buscar, criarIndice, raiz, termos } from '../../src/core/controlador/ranking.ts'
import { DESCRICAO_ROTEADOR, regraRoteador, skillRoteador } from '../../src/core/controlador/roteador.ts'
import { custoFerramenta, custoListagem, custoMcpCheio, custoMcpNomes, estimarTokens, formatarTokens } from '../../src/core/controlador/tokens.ts'
import { acrescentarTabela, definirChave, lerToml, partesDaChave, removerTabela, tabelaPorCaminho } from '../../src/core/controlador/toml.ts'

import { catalog } from './catalogo-falso.ts'

describe('custo de contexto', () => {
  it('estima ~4 caracteres por token', () => {
    expect(estimarTokens('')).toBe(0)
    expect(estimarTokens('abcd')).toBe(1)
    expect(estimarTokens('abcde')).toBe(2)
    expect(estimarTokens('x'.repeat(400))).toBe(100)
  })

  it('a lista de skills corta a descrição em 1.536 caracteres', () => {
    const longa = 'a'.repeat(5000)
    expect(custoListagem('s', longa)).toBe(estimarTokens(`- s: ${'a'.repeat(1536)}`))
    expect(custoListagem('nome', 'curta')).toBe(estimarTokens('- nome: curta'))
    expect(custoListagem('n', 'd', { extra: '/x/SKILL.md' })).toBeGreaterThan(custoListagem('n', 'd'))
  })

  it('ferramentas MCP: esquema inteiro custa mais que só os nomes', () => {
    const tools = [
      { name: 'navigate', description: 'Open a page in the browser and wait for it to load completely.', inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'Address' } }, required: ['url'] } },
      { name: 'click', description: 'Click an element.', inputSchema: { type: 'object', properties: { ref: { type: 'string' } } } },
    ]
    const cheio = custoMcpCheio(tools)
    expect(cheio).toBe(custoFerramenta(tools[0]!) + custoFerramenta(tools[1]!))
    expect(custoMcpNomes('playwright', tools)).toBeLessThan(cheio)
    expect(custoMcpNomes('playwright', tools)).toBe(estimarTokens('mcp__playwright__navigate') + 1 + estimarTokens('mcp__playwright__click') + 1)
  })

  it('formata em mil', () => {
    expect(formatarTokens(950)).toBe('950')
    expect(formatarTokens(1234)).toBe('1,2 mil')
    expect(formatarTokens(2000)).toBe('2 mil')
    expect(formatarTokens(150000)).toBe('150 mil')
    const antes = process.env.SPECIALIST_LANG
    process.env.SPECIALIST_LANG = 'en'
    try {
      expect(formatarTokens(950)).toBe('950')
      expect(formatarTokens(1234)).toBe('1.2k')
      expect(formatarTokens(2000)).toBe('2k')
      expect(formatarTokens(150000)).toBe('150k')
    } finally {
      if (antes === undefined) delete process.env.SPECIALIST_LANG
      else process.env.SPECIALIST_LANG = antes
    }
  })
})

describe('ranking local (BM25)', () => {
  const docs = [
    { id: 'remotion', nome: 'remotion-video', descricao: 'Create videos with Remotion and React: animation and rendering.', tags: ['video'] },
    { id: 'legendas', nome: 'subtitles', descricao: 'Add subtitles and captions to video files with ffmpeg.' },
    { id: 'web', nome: 'frontend-ui', descricao: 'Build web pages and UI components with React and Tailwind.' },
    { id: 'sql', nome: 'sql-helper', descricao: 'Write SQL queries for Postgres databases and data analysis.' },
    { id: 'godot', nome: 'game-designer', descricao: 'Designs Godot game levels and mechanics.' },
  ]
  const indice = criarIndice(docs)

  it('raízes juntam plural e gerúndio', () => {
    expect(raiz('videos')).toBe(raiz('video'))
    expect(termos('animações')).toEqual(termos('animacao'))
    expect(raiz('testing')).toBe(raiz('test'))
    expect(termos('Remotion-Video para o YouTube')).toEqual(['remoti', 'video', 'youtub', 'tube'])
    expect(termos('frontendDesign')).toEqual(['fronte', 'fronte', 'design'])
  })

  it('acha as skills certas para a tarefa, nome antes da descrição', () => {
    expect(buscar(indice, 'make a video with remotion')[0]!.doc.id).toBe('remotion')
    expect(buscar(indice, 'banco de dados postgres')[0]!.doc.id).toBe('sql')
    expect(buscar(indice, 'landing page em react com tailwind')[0]!.doc.id).toBe('web')
  })

  it('sinônimos ligam português e inglês', () => {
    const r = buscar(indice, 'colocar legenda no vídeo').map((x) => x.doc.id)
    expect(r[0]).toBe('legendas')
    expect(r).toContain('remotion')
    expect(buscar(indice, 'criar um jogo')[0]!.doc.id).toBe('godot')
    expect(buscar(indice, 'planilha de dados')[0]!.doc.id).toBe('sql')
  })

  it('sem palavra útil ou sem acerto, não devolve nada', () => {
    expect(buscar(indice, 'o a de para')).toEqual([])
    expect(buscar(indice, 'xyzzy')).toEqual([])
    expect(buscar(criarIndice([]), 'video')).toEqual([])
  })

  it('respeita o limite', () => {
    expect(buscar(indice, 'video react', { limite: 1 })).toHaveLength(1)
  })
})

describe('cabeçalho YAML', () => {
  it('lê texto, aspas, booleanos, listas e blocos', () => {
    const t = [
      '---',
      'name: "minha-skill"',
      "description: 'It''s great'",
      'disable-model-invocation: true',
      'tools: [Read, Write]',
      'paths:',
      '  - "*.ts"',
      '  - src/**',
      'metadata:',
      '  autor: x',
      'when_to_use: >-',
      '  quando a tarefa',
      '  for de vídeo',
      'longa: primeira linha',
      '  continua aqui',
      '---',
      '',
      '# Corpo',
    ].join('\n')
    const { campos, corpo } = lerCabecalho(t)
    expect(campos.name).toBe('minha-skill')
    expect(campos.description).toBe("It's great")
    expect(campos['disable-model-invocation']).toBe(true)
    expect(campos.tools).toEqual(['Read', 'Write'])
    expect(campos.paths).toEqual(['*.ts', 'src/**'])
    expect(campos.metadata).toBeUndefined()
    expect(campos.when_to_use).toBe('quando a tarefa for de vídeo')
    expect(campos.longa).toBe('primeira linha continua aqui')
    expect(corpo.trim()).toBe('# Corpo')
    expect(primeiraLinha(corpo)).toBe('Corpo')
  })

  it('sem cabeçalho, tudo é corpo; aceita CRLF e BOM', () => {
    expect(lerCabecalho('só texto').campos).toEqual({})
    expect(lerCabecalho('\uFEFF---\r\nname: x\r\n---\r\ncorpo').campos.name).toBe('x')
  })

  it('o roteador é pequeno e se lê de volta', () => {
    expect(estimarTokens(DESCRICAO_ROTEADOR)).toBeLessThan(40)
    expect(lerCabecalho(skillRoteador()).campos).toEqual({ name: 'specialist-roteador', description: DESCRICAO_ROTEADOR })
    expect(lerCabecalho(regraRoteador()).campos).toEqual({ description: DESCRICAO_ROTEADOR, alwaysApply: false })
  })
})

describe('TOML do Codex', () => {
  const texto = [
    'model = "gpt-5" # comentário',
    '',
    '[mcp_servers.blender]',
    'command = "uvx"',
    'args = [',
    '  "blender-mcp", # um',
    "  'outro',",
    ']',
    'env = { KEY = "v", N = 2 }',
    '',
    '[mcp_servers."com espaço".env]',
    'A = "1"',
    '',
    '[mcp_servers.parado]',
    'command = "npx"',
    'enabled = false',
    '',
    '[[skills.config]]',
    'path = "C:\\\\x\\\\SKILL.md"',
    'enabled = false',
  ].join('\n')

  it('lê tabelas, listas de várias linhas e tabelas em linha', () => {
    const ts = lerToml(texto)
    expect(ts[0]!.valores.model).toBe('gpt-5')
    const b = tabelaPorCaminho(ts, ['mcp_servers', 'blender'])!
    expect(b.valores).toEqual({ command: 'uvx', args: ['blender-mcp', 'outro'], env: { KEY: 'v', N: 2 } })
    expect(tabelaPorCaminho(ts, ['mcp_servers', 'com espaço', 'env'])!.valores.A).toBe('1')
    expect(tabelaPorCaminho(ts, ['mcp_servers', 'parado'])!.valores.enabled).toBe(false)
    const lista = ts.find((t) => t.lista)!
    expect(lista.caminho).toEqual(['skills', 'config'])
    expect(lista.valores.path).toBe('C:\\x\\SKILL.md')
    expect(partesDaChave('a."b.c".d')).toEqual(['a', 'b.c', 'd'])
  })

  it('muda uma chave mexendo só na linha dela', () => {
    const desligado = definirChave(texto, ['mcp_servers', 'blender'], 'enabled', 'false')!
    expect(tabelaPorCaminho(lerToml(desligado), ['mcp_servers', 'blender'])!.valores.enabled).toBe(false)
    expect(desligado.split('\n').length).toBe(texto.split('\n').length + 1)
    expect(desligado).toContain('model = "gpt-5" # comentário')
    const devolvido = definirChave(desligado, ['mcp_servers', 'blender'], 'enabled', null)!
    expect(devolvido).toBe(texto)
    const ligado = definirChave(texto, ['mcp_servers', 'parado'], 'enabled', 'true')!
    expect(tabelaPorCaminho(lerToml(ligado), ['mcp_servers', 'parado'])!.valores.enabled).toBe(true)
    expect(definirChave(texto, ['mcp_servers', 'nao-existe'], 'enabled', 'false')).toBeNull()
  })

  it('acrescenta e tira uma tabela inteira', () => {
    const com = acrescentarTabela(texto, ['mcp_servers', 'specialist-agent'], { command: 'npx', args: ['-y', 'specialist-agent', 'mcp'] })
    expect(tabelaPorCaminho(lerToml(com), ['mcp_servers', 'specialist-agent'])!.valores).toEqual({ command: 'npx', args: ['-y', 'specialist-agent', 'mcp'] })
    expect(com).toContain('args = ["-y", "specialist-agent", "mcp"]')
    const sem = removerTabela(com, ['mcp_servers', 'specialist-agent'])!
    expect(tabelaPorCaminho(lerToml(sem), ['mcp_servers', 'specialist-agent'])).toBeUndefined()
    expect(sem.trimEnd()).toBe(texto.trimEnd())
    expect(acrescentarTabela('', ['a'], { x: true })).toBe('[a]\nx = true\n')
  })
})

describe('perfis', () => {
  const perfis = perfisPadrao(catalog)
  const p = (id: string) => perfis.find((x) => x.id === id)!

  it('vêm dos temas do catálogo, com video, web, dados e jogos', () => {
    const ids = perfis.map((x) => x.id)
    for (const id of ['video', 'web', 'dados', 'jogos', 'dev', 'terminal', 'local', 'reversa']) expect(ids).toContain(id)
    expect(p('video').categorias).toContain('midia')
    expect(p('jogos').itensCatalogo.length).toBeGreaterThan(0)
    for (const id of p('jogos').itensCatalogo) expect(catalog.pacotes.some((x) => x.tema === 'jogos' && x.mods.includes(id))).toBe(true)
    expect(perfisPadrao(null).map((x) => x.id).sort()).toEqual(ids.slice().sort())
  })

  it('o item entra pelo nome, pelas etiquetas ou por duas palavras na descrição', () => {
    const item = (nome: string, descricao = '', tags: string[] = []) => ({ id: `claude:skill:${nome}`, nome, descricao, tags })
    expect(combina(p('video'), item('remotion-video'))).toBe(true)
    expect(combina(p('video'), item('helper', 'Adds subtitles to video files'))).toBe(true)
    expect(combina(p('video'), item('helper', 'Mentions a video once'))).toBe(false)
    expect(combina(p('web'), item('x', '', ['sites']))).toBe(true)
    expect(combina(p('dados'), item('sql-helper', 'Write SQL queries'))).toBe(true)
    expect(combina(p('jogos'), item('frontend-ui', 'Build web pages'))).toBe(false)
    expect(combina(p('jogos'), { ...item('qualquer'), catalogo: p('jogos').itensCatalogo[0] })).toBe(true)
  })

  it('a pessoa muda e cria perfis; incluir e excluir ganham das palavras', () => {
    const m = mesclarPerfis(perfis, { versao: 1, fixos: [], perfis: { video: { incluir: ['frontend-ui'], excluir: ['remotion-video'] }, podcast: { nome: 'Podcast', palavras: ['podcast', 'audio'] }, 'X Y': { nome: 'inválido' } } })
    const video = m.find((x) => x.id === 'video')!
    expect(video.palavras).toEqual(p('video').palavras)
    expect(combina(video, { id: 'a', nome: 'frontend-ui', descricao: '', tags: [] })).toBe(true)
    expect(combina(video, { id: 'b', nome: 'remotion-video', descricao: '', tags: [] })).toBe(false)
    expect(m.find((x) => x.id === 'podcast')!.nome).toBe('Podcast')
    expect(m.some((x) => x.id === 'X Y')).toBe(false)
  })

  it('sugere o perfil da tarefa', () => {
    expect(sugerirPerfil(perfis, 'editar um vídeo para o youtube')!.id).toBe('video')
    expect(sugerirPerfil(perfis, 'consulta sql no postgres')!.id).toBe('dados')
    expect(sugerirPerfil(perfis, 'fase nova no godot')!.id).toBe('jogos')
    expect(sugerirPerfil(perfis, 'xyzzy')).toBeNull()
  })
})

describe('ligação com o catálogo', () => {
  it('reconhece item pelo id, plugin e conector, e herda categorias e tema', () => {
    const ligar = criarLigacao(catalog)
    const fd = ligar('frontend-design@claude-plugins-official')
    expect(fd?.id).toBe('frontend-design')
    expect(fd?.cats).toContain('design')
    expect(ligar('nao-existe-no-catalogo')).toBeNull()
    expect(criarLigacao(null)('frontend-design')).toBeNull()
  })
})

describe('descrição de um conector sem segredo (R16)', () => {
  it('por endereço: só esquema e host; por comando: o executável e, nos lançadores, o pacote', () => {
    expect(descricaoDeConector({ url: 'https://u:p@mcp.exemplo.com:8443/x?key=SEG#frag' })).toBe('https://mcp.exemplo.com:8443')
    expect(descricaoDeConector({ url: 'não é um endereço' })).toBe('')
    expect(descricaoDeConector({ command: 'npx', args: ['-y', 'pacote@1', '--token=SEG'] })).toBe('npx pacote@1')
    expect(descricaoDeConector({ command: 'uvx', args: ['--from', 'git+https://u:SEG@host.io/repo', 'x'] })).toBe('uvx git+https://host.io')
    expect(descricaoDeConector({ command: 'bunx', args: ['pacote'] })).toBe('bunx pacote')
    expect(descricaoDeConector({ command: 'pnpm', args: ['dlx', '--silent', 'pacote', '--key', 'SEG'] })).toBe('pnpm dlx pacote')
    expect(descricaoDeConector({ command: 'docker', args: ['run', '-e', 'KEY=SEG', 'imagem'] })).toBe('docker')
    expect(descricaoDeConector({ command: 'node', args: ['servidor.js', '--senha=SEG'] })).toBe('node')
    expect(descricaoDeConector({ command: 'cmd', args: ['/c', 'npx', '-y', 'specialist-agent', 'mcp'] })).toBe('npx specialist-agent')
    expect(descricaoDeConector({ command: 'npx' })).toBe('npx')
    expect(descricaoDeConector({})).toBe('')
  })

  it('uma descrição gravada com a linha inteira vira a nova, e a nova fica como está', () => {
    expect(descricaoSemSegredo('npx -y pacote@1 --token=SEG')).toBe('npx pacote@1')
    expect(descricaoSemSegredo('https://h.io/mcp?api_key=SEG')).toBe('https://h.io')
    expect(descricaoSemSegredo('docker run -e KEY=SEG imagem')).toBe('docker')
    for (const nova of ['npx pacote@1', 'https://h.io', 'docker', 'pnpm dlx pacote', 'node', '']) expect(descricaoSemSegredo(nova)).toBe(nova)
  })
})
