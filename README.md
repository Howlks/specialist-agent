# Specialist Context

**Take what the task does not use out of your AI's context.** A free, open-source context controller for Claude Code, Cursor, Codex, Antigravity, VS Code (Copilot), Gemini CLI, Windsurf and OpenCode.

MIT license

Every skill, subagent, command, plugin and MCP server you install is described to the AI in every conversation, whether the task needs it or not. That costs tokens, money and attention. The controller:

- **measures** how many tokens each thing costs per conversation (`context`);
- **stores** what you do not need right now in a library, without deleting anything, and puts it back on request (`library`);
- **applies profiles** (video, web, data, games...) that keep on only what a task uses (`profile`);
- **loads on demand**: a tiny router skill plus an MCP connector let the AI find and load a stored skill only when the task calls for it (`find_skills`, `load_skill`, `activate_profile`).

Nothing is deleted: every stored item keeps a way back, and `profile --restore` returns to how things were before the first profile.

## Install

Run it with no install:

```bash
npx specialist-context
```

Or add it to Claude Code as a plugin:

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-context@specialist-context
```

Requires Node.js 20 or newer. The plugin registers the MCP connector and a per-message hook (see [The per-message hook](#the-per-message-hook)); the commands below come from the npm package.

## Commands

The terminal messages and the MCP tool descriptions come in English or Portuguese. Portuguese is used when the first of `LC_ALL`, `LC_MESSAGES` and `LANG` that is set starts with `pt` (or, with none set, when the system locale does); otherwise English. `SPECIALIST_LANG=pt` or `SPECIALIST_LANG=en` overrides everything. Commands and options have English names only.

| Command | What it does |
|---|---|
| `specialist-context context` | Shows what each AI loads in every conversation and the token cost, and where to save. `--measure` measures MCP servers for real; `--tools <server>` shows each tool of a server and what it costs. |
| `specialist-context library store <items>` | Takes items out of the context (ids from `context`). `return` puts them back. |
| `specialist-context profile <name>` | Keeps on only what the task uses. `--simulate` previews, `--restore` undoes. |
| `specialist-context suggest <task>` | Says the profile and up to 5 stored items that fit the task. Says nothing if none fits. Read only. |
| `specialist-context hook on\|off\|status` | Turns the per-message hook on or off in `~/.claude/settings.json` (asks first; `--yes` confirms in advance). |
| `specialist-context auto on\|off\|status` | Automatic mode: when on, the hook applies a profile by itself, with high confidence only (asks first; `--yes` confirms in advance). Off by default. |
| `specialist-context mcp` | The MCP connector (stdio). `--compact` shortens descriptions and answers. |
| `specialist-context help [command]` | Help. |
| `specialist-context version` | Version. |

Use `--ai claude` (or `cursor`, `codex`, `antigravity`, `vscode`, `gemini-cli`, `windsurf`, `opencode`), or `--ai all`, to pick the AI. Examples:

```bash
specialist-context context
specialist-context profile video --simulate
specialist-context library store playwright --ai claude
specialist-context profile --restore
```

### Keep only some tools of an MCP server

A profile can keep a server on with only the tools the task uses. In `~/.specialist-agent/profiles.json`:

```json
{ "version": 1, "profiles": { "web": { "tools": { "playwright": ["browser_navigate", "browser_click"] } } } }
```

Measure the servers first (`context --measure`). `profile web` then turns the other tools off: with rules in `permissions.deny` of `~/.claude/settings.json` for Claude Code, and with `enabled_tools` in `config.toml` for Codex. Your own rules stay as they are, and `profile --restore` takes out only what the profile added. The other AIs keep the server whole, and the command says so.

## The MCP connector

Three tools, all local, with no network and no model:

| Tool | What it does |
|---|---|
| `find_skills` | Ranks the stored skills, subagents, commands and MCP servers that fit a task. |
| `load_skill` | Returns the instructions of one item, only when needed. |
| `activate_profile` | Previews a profile. It never changes the disk: it returns the command for you to run. Only with automatic mode on (you turned it on) does it apply the profile, and it says how to undo. |

## The per-message hook

In Claude Code, a `UserPromptSubmit` hook runs `specialist-context suggest --hook` on every message. It reads the message, and when a stored item or a profile fits, it hands the AI a short note (at most 600 characters) with the ids, so the AI can call `load_skill` or `activate_profile`. When nothing fits it says nothing, and it never blocks your message: on any error it exits with 0 and no output. It reads only local files (no network) and changes the disk only if you turned on automatic mode (see below).

- With the plugin, the hook is already there. If `specialist-context` is not on your `PATH` it exits quietly, so the plugin hook needs the package installed: `npm i -g specialist-context`.
- Without the plugin, run `specialist-context hook on` (after `npm i -g specialist-context`). It adds only the hook entry to `~/.claude/settings.json`, keeps a `.sa-bak` copy, and asks you to confirm. `hook off` removes it. An unreadable `settings.json` is never rewritten.

## Automatic mode

Off by default: the hook only suggests. `specialist-context auto on` asks you to confirm (`--yes` is the confirmation in advance) and writes `{"enabled": true, "since": ...}` to `~/.specialist-agent/controller.json`. From then on, when the hook is highly confident about a profile that is not the active one, it applies it the way `profile` does (stores what goes out, brings back what comes in) and tells the AI which profile was turned on, that it takes full effect in the next conversation, and to use `load_skill` for what it needs.

- High confidence: the profile scores at least 2 points on the task (2 for a word in its id, name or categories, 1 for a word in its keywords or description), matches at least 2 distinct words of the task (one generic word such as "docs" is not enough) and is at least 2 points ahead of the runner-up. When in doubt, it only suggests.
- It never touches pinned items, plugins with hooks or project items, and switches profile at most once every 10 minutes (a failed attempt counts too).
- If applying fails halfway, it undoes what it did and does not say the profile was turned on.
- To undo: `specialist-context profile --restore`. To turn it off: `specialist-context auto off`. An unreadable `controller.json` counts as off.
- The MCP tool `activate_profile` follows the same switch: off, it only simulates; on, it really applies the profile the AI picks, without the confidence threshold, with the other limits, and says how to undo (for AIs other than Claude Code: `specialist-context profile --restore --ai <ai>`). Two switches at the same time are serialized by a lock file, so the 10-minute rule holds across processes.

## Supported AIs

| AI | Reads | Manages |
|---|---|---|
| Claude Code | skills, subagents, commands, plugins, MCP servers, `CLAUDE.md` | yes |
| Cursor | skills, `mcp.json`, rules, `AGENTS.md` | yes |
| Codex | skills, `config.toml`, `AGENTS.md` | yes |
| Antigravity | skills, `mcp_config.json`, rules, `AGENTS.md` and `GEMINI.md` | yes |
| VS Code (Copilot) | skills, `mcp-config.json` and the profile's `mcp.json`, `copilot-instructions.md`, `AGENTS.md` | yes |
| Gemini CLI | skills, `settings.json`, `GEMINI.md` | yes |
| Windsurf (Devin Desktop) | skills, `mcp_config.json`, rules, `AGENTS.md` | yes |
| OpenCode | skills, `opencode.json` or `opencode.jsonc`, `AGENTS.md` | yes |

## Safety

- It only touches the configuration folders of the AIs it supports and `~/.specialist-agent`.
- Every write goes to a temporary file and is renamed. A configuration file that could not be read is never rewritten.
- The MCP tools and the hook's `suggest` never change the disk, unless you turned on automatic mode (your confirmation in advance). `hook on` and `off` change only the hook entry of `~/.claude/settings.json`, after you confirm.

## Library API

The package is also an ESM library with TypeScript declarations (Node 20+, no runtime dependency), so other tools can use the same controller instead of a copy of it:

```ts
import { createController, defaultProfiles, SERVER_NAME } from 'specialist-context'

const ctl = createController({ cli: 'my-tool' }) // home, project, env, os, catalog and now can be given too
const [claude] = ctl.context(['claude']) // what Claude Code loads and what it costs
const plan = ctl.applyProfile('video', 'claude', { simulate: true }) // what the profile would turn on and store
ctl.store(['playwright'], { ai: 'claude' }) // take an item out of the context (returns a ChangeResult per AI)
```

| Export | What it is |
|---|---|
| `createController(options)` | The controller: `context`, `recommendations`, `items`, `store`, `unstore`, `applyProfile`, `restore`, `profilePlan`, `connectorTools`, `find`, `load`, `pin`, `unpin`, `ensureRouter`, `measure`, `register`, `removeConnector`, `autoState`, `enableAuto`, `disableAuto`, `applyAuto`, `projectStatus`, `projectEntries`. `store` and `unstore` take `noRouter`. `measure` takes `listSkipped` and `trustProject`. `cli` is the command name its messages show; `baseFolder` is where `repo` catalog items are cloned (default `~/SpecialistAgent`). |
| `parseProjectManifest`, `checkProjectManifest`, `diffProjectManifest`, `projectEntriesFromItems`, `projectManifestText`, `projectProfile`, `readProjectManifest`, `gitHead` | The project manifest (`specialist.json`): read and check it, compare it with what an AI has installed, build it from that, turn its profile into a `Profile`, and read a git folder's commit without running git. |
| `createClaudeAdapter`, `createCursorAdapter`, `createCodexAdapter`, `createTableAdapter(ai, env)` | The adapters, one per AI (`Adapter`: `present`, `inventory`, `servers` (the user's), `allServers` (every server, for measuring), `router`). |
| `createLibrary` | The library and its manifest in `~/.specialist-agent/library`. |
| `defaultProfiles`, `mergeProfiles`, `findProfile`, `matches`, `suggestProfile`, `confidentProfile`, `pinMatch`, `toolsFor` | Profiles, what is pinned and the tools a profile keeps of a connector. |
| `createToolFilters`, `TOOL_FILTERS_FILE`, `addDeny`, `removeDeny`, `setEnabledTools`, `restoreEnabledTools`, `setToolList`, `restoreToolList`, `addPermissions`, `removePermissions` | The tools a profile turns off in each AI that has a filter, and the way back. |
| `jsonSpans`, `nodeAt`, `setMember`, `removeMember`, `removeItem`, `parseJsonc`, `textChange`, `undoTextChange` | Editing a JSON file in place (comments allowed), keeping every other byte. |
| `measureServer`, `inspectServer`, `measureAll`, `estimateTokens`, `listingCost` | Measuring MCP servers (tools and instructions text) and estimating token cost. |
| `routerSkill`, `routerRule`, `ROUTER_NAME`, `SERVER_NAME`, `SERVER_ARGS` | The router and the connector registration. |
| `manifestFromDisk`, `manifestToDisk`, `profilesConfigFromDisk`, `autoStateFromDisk` | The format of the files in `~/.specialist-agent`, shared with the manager. |
| Types | `Controller`, `ControllerOptions`, `ContextItem`, `StoredItem`, `Manifest`, `Profile`, `ChangeResult`, `Summary`, `Adapter`, `Ai`, `ItemKind`, `Lever` and the rest. |

The full list is in [src/index.ts](src/index.ts); the rules are in [docs/areas/controller.md](docs/areas/controller.md).

## Develop

```bash
npm install
npm test
npm run typecheck
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/areas/controller.md](docs/areas/controller.md), [PUBLISHING.md](PUBLISHING.md) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
