# Arquitetura

Um pacote só (`specialist-agent`), TypeScript estrito, sem dependência de execução. O `esbuild` junta tudo em `dist/specialist-agent.mjs`, o arquivo que o `bin` aponta.

```
src/
├── core/
│   ├── controlador/       regras puras (rodam em qualquer lugar): ranking, perfis, tokens, TOML, cabeçalhos, roteador, gancho
│   ├── node/controlador/  tudo o que toca o disco: adaptadores das IAs, biblioteca, medição, o controlador
│   ├── types.ts           tipos mínimos de catálogo (opcional) e de sistema
│   ├── hardware.ts        só o sistema atual (win, mac, linux)
│   ├── idioma.ts          o idioma do processo (pt ou en)
│   ├── textos.ts          todos os textos de tela, por idioma
│   └── text.ts            texto sem acento
└── cli/
    ├── main.ts, run.ts    entrada e distribuição dos comandos
    ├── args.ts, help.ts, ui.ts, context.ts, controlador.ts
    ├── commands/          perfil, biblioteca, contexto, sugerir, gancho, automatico
    └── mcp/               servidor MCP por stdio e as três ferramentas
test/                      Vitest; a pasta do usuário é falsa
plugins/specialist-agent/  plugin do Claude Code (conector MCP e gancho a cada mensagem)
.claude-plugin/            marketplace do Claude Code
scripts/empacotar.mjs      gera o dist
```

## Como as partes se ligam

- `criarControlador` (`core/node/controlador/controlador.ts`) junta os três adaptadores (`claude.ts`, `cursor.ts`, `codex.ts`), que implementam a mesma interface `Adaptador`, a biblioteca (`~/.specialist-agent/biblioteca`) e a medição de conectores MCP.
- O terminal (`cli/commands`) e o servidor MCP (`cli/mcp`) só chamam o controlador. Nenhum dos dois tem regra própria.
- O modo automático guarda o estado em `~/.specialist-agent/controlador.json` (`node/controlador/automatico.ts`); o controlador decide e aplica (`aplicarAutomatico`), e o gancho e o `ativar_perfil` só o chamam.
- O servidor MCP fala JSON-RPC por stdin e stdout, sem SDK. A IA do cliente vem do `clientInfo.name` do `initialize`.
- O catálogo é opcional. Hoje o pacote não traz nenhum: `criarControlador` recebe `catalog: null`, os itens instalados não são reconhecidos pelo nome e os perfis usam só palavras e categorias.

## Comandos

| Comando | O que faz |
|---|---|
| `npm install` | instala as dependências de desenvolvimento |
| `npm test` | roda os testes |
| `npm run typecheck` | confere os tipos do código e dos testes |
| `npm run cli -- contexto` | roda o terminal direto do código |
| `npm run build` | gera `dist/specialist-agent.mjs` |

## Publicação

O workflow `publicar.yml` roda só à mão (`workflow_dispatch`, com o campo de versão), grava a versão, cria a tag e publica no npm por publicação confiável (OIDC), sem token guardado.
