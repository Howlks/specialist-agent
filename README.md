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

Requires Node.js 20 or newer. The plugin registers the MCP connector and a per-message hook (see [The per-message hook](#the-per-message-hook)); the commands below come from the npm package.

## Commands

The terminal messages and the MCP tool descriptions come in English or Portuguese. Portuguese is used when the first of `LC_ALL`, `LC_MESSAGES` and `LANG` that is set starts with `pt` (or, with none set, when the system locale does); otherwise English. `SPECIALIST_LANG=pt` or `SPECIALIST_LANG=en` overrides everything. Command and option names stay the same in both.

| Command | What it does |
|---|---|
| `specialist-agent contexto` | Shows what each AI loads in every conversation and the token cost, and where to save. `--medir` measures MCP servers for real. |
| `specialist-agent biblioteca guardar <items>` | Takes items out of the context (ids from `contexto`). `devolver` puts them back. |
| `specialist-agent perfil <name>` | Keeps on only what the task uses. `--simular` previews, `--restaurar` undoes. |
| `specialist-agent sugerir <task>` | Says the profile and up to 5 stored items that fit the task. Says nothing if none fits. Read only. |
| `specialist-agent gancho ligar\|desligar\|status` | Turns the per-message hook on or off in `~/.claude/settings.json` (asks first; `--sim` confirms in advance). |
| `specialist-agent automatico ligar\|desligar\|status` | Automatic mode: when on, the hook applies a profile by itself, with high confidence only (asks first; `--sim` confirms in advance). Off by default. |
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
| `ativar_perfil` | Previews a profile. It never changes the disk: it returns the command for you to run. Only with automatic mode on (you turned it on) does it apply the profile, and it says how to undo. |

## The per-message hook

In Claude Code, a `UserPromptSubmit` hook runs `specialist-agent sugerir --gancho` on every message. It reads the message, and when a stored item or a profile fits, it hands the AI a short note (at most 600 characters) with the ids, so the AI can call `carregar_skill` or `ativar_perfil`. When nothing fits it says nothing, and it never blocks your message: on any error it exits with 0 and no output. It reads only local files (no network) and changes the disk only if you turned on automatic mode (see below).

- With the plugin, the hook is already there. If `specialist-agent` is not on your `PATH` it exits quietly, so the plugin hook needs the package installed: `npm i -g specialist-agent`.
- Without the plugin, run `specialist-agent gancho ligar` (after `npm i -g specialist-agent`). It adds only the hook entry to `~/.claude/settings.json`, keeps a `.sa-bak` copy, and asks you to confirm. `gancho desligar` removes it. An unreadable `settings.json` is never rewritten.

## Automatic mode

Off by default: the hook only suggests. `specialist-agent automatico ligar` asks you to confirm (`--sim` is the confirmation in advance) and writes `{"automatico": true, "desde": ...}` to `~/.specialist-agent/controlador.json`. From then on, when the hook is highly confident about a profile that is not the active one, it applies it the way `perfil` does (stores what goes out, brings back what comes in) and tells the AI which profile was turned on, that it takes full effect in the next conversation, and to use `carregar_skill` for what it needs.

- High confidence: the profile scores at least 2 points on the task (the same 2-point rule as items: 2 for a word in its id, name or categories, 1 for a word in its keywords or description), matches at least 2 distinct words of the task (one generic word such as "docs" is not enough) and is at least 2 points ahead of the runner-up. When in doubt, it only suggests.
- It never touches pinned items, plugins with hooks or project items, and switches profile at most once every 10 minutes (a failed attempt counts too).
- If applying fails halfway, it undoes what it did and does not say the profile was turned on.
- To undo: `specialist-agent perfil --restaurar`. To turn it off: `specialist-agent automatico desligar`. An unreadable `controlador.json` counts as off.
- The MCP tool `ativar_perfil` follows the same switch: off, it only simulates; on, it really applies the profile the AI picks (Claude Code, Cursor or Codex), without the confidence threshold, with the other limits, and says how to undo (for Cursor and Codex: `specialist-agent perfil --restaurar --ia <ai>`). Two switches at the same time are serialized by a lock file, so the 10-minute rule holds across processes.

## Supported AIs

| AI | Reads | Manages |
|---|---|---|
| Claude Code | skills, subagents, commands, plugins, MCP servers, `CLAUDE.md` | yes |
| Cursor | skills, `mcp.json`, rules, `AGENTS.md` | yes |
| Codex | skills, `config.toml`, `AGENTS.md` | yes |

## Safety

- It only touches the configuration folders of the AIs it supports and `~/.specialist-agent`.
- Every write goes to a temporary file and is renamed. A configuration file that could not be read is never rewritten.
- The MCP tools and the hook's `sugerir` never change the disk, unless you turned on automatic mode (your confirmation in advance). `gancho ligar` and `desligar` change only the hook entry of `~/.claude/settings.json`, after you confirm.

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
