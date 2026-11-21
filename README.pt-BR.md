# Specialist Agent

**Tire do contexto da sua IA o que a tarefa não usa.** Controlador de contexto grátis e de código aberto para Claude Code, Cursor e Codex.

[English](README.md) · licença MIT

Toda skill, subagente, comando, plugin e servidor MCP instalado é descrito para a IA em toda conversa, a tarefa precise ou não. Isso gasta tokens, dinheiro e atenção. O controlador:

- **mede** quantos tokens cada coisa custa por conversa (`contexto`);
- **guarda** o que você não precisa agora numa biblioteca, sem apagar nada, e devolve quando você pedir (`biblioteca`);
- **aplica perfis** (vídeo, web, dados, jogos...) que deixam ligado só o que a tarefa usa (`perfil`);
- **carrega sob demanda**: uma skill roteadora minúscula e um conector MCP deixam a IA achar e carregar uma skill guardada só quando a tarefa pede (`achar_skills`, `carregar_skill`, `ativar_perfil`).

Nada é apagado: todo item guardado tem caminho de volta, e `perfil --restaurar` devolve tudo ao que era antes do primeiro perfil.

## Instalar

Rode sem instalar:

```bash
npx specialist-agent
```

Ou adicione ao Claude Code como plugin:

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-agent@specialist-agent
```

Precisa do Node.js 20 ou mais novo. O plugin só registra o conector MCP; os comandos abaixo vêm do pacote do npm.

## Comandos

| Comando | O que faz |
|---|---|
| `specialist-agent contexto` | Mostra o que cada IA carrega em toda conversa, o custo em tokens e onde economizar. `--medir` mede os servidores MCP de verdade. |
| `specialist-agent biblioteca guardar <itens>` | Tira itens do contexto (ids vistos em `contexto`). `devolver` põe de volta. |
| `specialist-agent perfil <nome>` | Deixa ligado só o que a tarefa usa. `--simular` mostra antes, `--restaurar` desfaz. |
| `specialist-agent mcp` | O conector MCP (stdio). `--compacto` encurta descrições e respostas. |
| `specialist-agent ajuda [comando]` | Ajuda. |
| `specialist-agent versao` | Versão. |

Use `--ia claude`, `--ia cursor`, `--ia codex` ou `--ia todas` para escolher a IA. Exemplos:

```bash
specialist-agent contexto
specialist-agent perfil video --simular
specialist-agent biblioteca guardar playwright --ia claude
specialist-agent perfil --restaurar
```

## O conector MCP

Três ferramentas, todas locais, sem rede e sem modelo:

| Ferramenta | O que faz |
|---|---|
| `achar_skills` | Ranqueia as skills, subagentes, comandos e servidores MCP guardados que servem à tarefa. |
| `carregar_skill` | Devolve as instruções de um item, só quando precisa. |
| `ativar_perfil` | Mostra o que um perfil faria. Nunca muda o disco: devolve o comando para você rodar. |

## IAs atendidas

| IA | Lê | Gerencia |
|---|---|---|
| Claude Code | skills, subagentes, comandos, plugins, servidores MCP, `CLAUDE.md` | sim |
| Cursor | skills, `mcp.json`, regras, `AGENTS.md` | sim |
| Codex | skills, `config.toml`, `AGENTS.md` | sim |

## Segurança

- Só mexe nas pastas de configuração das IAs atendidas e em `~/.specialist-agent`.
- Toda gravação vai para um arquivo temporário e troca de nome. Arquivo de configuração que não deu para ler nunca é regravado.
- As ferramentas MCP nunca mudam o disco.

## Desenvolver

```bash
npm install
npm test
npm run typecheck
npm run build
```

Veja [CONTRIBUTING.md](CONTRIBUTING.md), [docs/ARQUITETURA.md](docs/ARQUITETURA.md), [docs/areas/controlador.md](docs/areas/controlador.md) e [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE).
