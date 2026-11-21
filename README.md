# Specialist Agent

**Take what the task does not use out of your AI's context.** A free, open-source context controller for Claude Code, Cursor and Codex.

[Português](README.pt-BR.md) · MIT license

Every skill, subagent, command, plugin and MCP server you install is described to the AI in every conversation, whether the task needs it or not. That costs tokens, money and attention. The controller:

- **measures** how many tokens each thing costs per conversation (`contexto`);
- **stores** what you do not need right now in a library, without deleting anything, and puts it back on request (`biblioteca`);
- **applies profiles** (video, web, data, games...) that keep on only what a task uses (`perfil`);
- **loads on demand**: a tiny router skill plus an MCP connector let the AI find and load a stored skill only when the task calls for it (`achar_skills`, `carregar_skill`, `ativar_perfil`).

Nothing is deleted: every stored item keeps a way back, and `perfil --restaurar` returns to how things were before the first profile.

## Install

Run it with no install:

```bash
npx specialist-agent
```

Or add it to Claude Code as a plugin:

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-agent@specialist-agent
```

Requires Node.js 20 or newer. The plugin only registers the MCP connector; the commands below come from the npm package.

## Commands

The terminal messages are in Portuguese for now.

| Command | What it does |
|---|---|
| `specialist-agent contexto` | Shows what each AI loads in every conversation and the token cost, and where to save. `--medir` measures MCP servers for real. |
| `specialist-agent biblioteca guardar <items>` | Takes items out of the context (ids from `contexto`). `devolver` puts them back. |
| `specialist-agent perfil <name>` | Keeps on only what the task uses. `--simular` previews, `--restaurar` undoes. |
| `specialist-agent mcp` | The MCP connector (stdio). `--compacto` shortens descriptions and answers. |
| `specialist-agent ajuda [command]` | Help. |
| `specialist-agent versao` | Version. |

Use `--ia claude`, `--ia cursor`, `--ia codex` or `--ia todas` to pick the AI. Examples:

```bash
specialist-agent contexto
specialist-agent perfil video --simular
specialist-agent biblioteca guardar playwright --ia claude
specialist-agent perfil --restaurar
```

## The MCP connector

Three tools, all local, with no network and no model:

| Tool | What it does |
|---|---|
| `achar_skills` | Ranks the stored skills, subagents, commands and MCP servers that fit a task. |
| `carregar_skill` | Returns the instructions of one item, only when needed. |
| `ativar_perfil` | Previews a profile. It never changes the disk: it returns the command for you to run. |

## Supported AIs

| AI | Reads | Manages |
|---|---|---|
| Claude Code | skills, subagents, commands, plugins, MCP servers, `CLAUDE.md` | yes |
| Cursor | skills, `mcp.json`, rules, `AGENTS.md` | yes |
| Codex | skills, `config.toml`, `AGENTS.md` | yes |

## Safety

- It only touches the configuration folders of the AIs it supports and `~/.specialist-agent`.
- Every write goes to a temporary file and is renamed. A configuration file that could not be read is never rewritten.
- The MCP tools never change the disk.

## Develop

```bash
npm install
npm test
npm run typecheck
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/ARQUITETURA.md](docs/ARQUITETURA.md) (in Portuguese) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
