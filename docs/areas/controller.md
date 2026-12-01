# Controller

Only the rules the code does not make clear. The exact behavior is in the code and the tests.

## What it does

Estimates how many tokens each skill, agent, command, plugin, MCP server and instructions file costs in every conversation (`context`), takes out of the conversation what the task does not use without deleting anything (`library`), applies per-task profiles (`profile`) and gives the AI a router and an MCP connector to load what it needs on demand (`mcp`). It serves Claude Code, Cursor and Codex. Other AIs have no adapter.

## The shared home folder (contract with the manager)

The manager's controller reads and writes the same files, so their names, keys and values are a contract. They keep the names they were first written with, in Portuguese; the code maps them to English types in one place (`src/core/node/controller/store-format.ts`).

- Folder: `~/.specialist-agent`. Inside: `biblioteca/` (the library, with `biblioteca/manifesto.json`), `perfis.json`, `controlador.json`, `controlador.lock` and `mcp-medidas.json`.
- `manifesto.json`: `{ versao: 1, guardados, criados, perfis, ordens }`. A stored item (`guardados[]`) has `id, ia, tipo, nome, descricao, tags, tokens, tokensCheio?, alavanca, para, anterior?, instrucoes?, catalogo?, em`. A lever (`alavanca`) is `{ modo: 'arquivo', caminho }`, `{ modo: 'json', arquivo, chave }`, `{ modo: 'toml', arquivo, tabela }` or `{ modo: 'flag', arquivo, chave }`. A created entry (`criados[]`) has `ia, alavanca, valor, novo?: { arquivo, pai }`. A profile state (`perfis.<ai>`) has `ativo, antes, em`. `ordens` maps `"<file>#<parent key>"` to the key order before the first removal.
- Item kinds on disk and in ids: `skill`, `agente`, `comando`, `plugin`, `mcp`, `regra`, `instrucoes`. A project item's id has the segment `projeto`. The library folders use the same words: `biblioteca/<ai>/<kind>/`.
- `perfis.json`: `{ versao: 1, fixos: [...], perfis: { <id>: { nome, descricao, palavras, categorias, itensCatalogo, incluir, excluir } } }`. Writing the pinned list keeps every other key the file had.
- `controlador.json`: `{ automatico, desde, ultimaTroca, ultimaFalha }`. `mcp-medidas.json`: `{ <fingerprint>: { ferramentas, em } }`.
- Default profile ids stay `video`, `web`, `dados`, `jogos`, `dev`, `terminal`, `local`, `reversa`. `data`, `games` and `reverse` are English aliases (a profile with that very id wins).
- A manifest of another `versao` is never rewritten. Fields the code does not know are not kept when it rewrites the manifest. A whole `guardados` or `criados` entry it cannot decode (a lever mode it does not know, for example one a later manager adds) is never used, and every rewrite puts it back unchanged, so its record and its library copy are not lost.
- Names: this controller is `specialist-context` (npm package, command, MCP connector, plugin) and its router skill is `specialist-context-router`. The npm name `specialist-agent` belongs to the manager's CLI, and the manager creates its own router `specialist-roteador` and connector `specialist-agent`. Items with the old names are never stored (they belong to the manager or to an older build of this controller).

## Old names of an older build

- An older build of this controller created its router as `specialist-roteador` and its connector as `specialist-agent`, the same names the manager uses. Only entries recorded in the manifest's `criados` are candidates.
- The marker: this controller's old router text has the automatic-mode sentence ("With automatic mode on, it really applies the profile"), which the manager's router never had. A recorded old router with the marker is this controller's. With no marked router, nothing is touched: the entries belong to the manager.
- A recorded old connector registration (`mcpServers.specialist-agent`, `[mcp_servers.specialist-agent]`) is this controller's only when it was recorded after a marked router (both controllers append to `criados` and create the router before the connector) and either its AI has a marked router of its own, or its AI has no old router entry at all (the router was skipped because a marked router in a folder the AI also reads was visible) and no old router of the manager is recorded anywhere. Otherwise it may be the manager's and stays.
- Known limit: the records cannot tell the two apart when the manager's router for an AI was made visible by this controller's marked router (for example Cursor reading `~/.claude/skills`): the manager's connector entry for that AI then goes with the old ones. That router goes anyway, so the manager's setup for that AI was already incomplete; the manager creates both again the next time it ensures its router.
- Whenever the controller ensures its router (after a change that leaves something stored, or `library router`), it removes those entries in every AI at once, only when their content is still exactly as recorded (what the person changed stays), drops their records, and creates the current router and connector in each present AI that still has something stored or an active profile (a Cursor project rule stays a project rule).
- A settings.json hook entry with the old command (`specialist-agent sugerir --gancho`) is replaced by `hook on` and removed by `hook off`; `hook status` points it out.

## AIs and what each adapter reads

- An AI is present when its folder exists: `~/.claude` or `~/.claude.json`; `~/.cursor`; `~/.codex` (or `CODEX_HOME`). `CLAUDE_CONFIG_DIR` changes the Claude Code folder.
- Item id: `<ai>:<kind>:<name>`; project item: `<ai>:projeto:<kind>:<name>`. A repeated id gets the suffix `#2`, `#3`.
- Claude Code: skills, agents and commands; plugins (`installed_plugins.json` and `enabledPlugins`); user and project MCP servers (`~/.claude.json`, `.mcp.json`, `disabledMcpServers`); `CLAUDE.md`. A user plugin stays on unless it is `false` in `enabledPlugins`; a project plugin is on only with `true`. A plugin's MCP servers come from its `.mcp.json` (with or without the `mcpServers` key) plus its manifest's `mcpServers` (an object, a path inside the plugin, or a list of both). A plugin with hooks is never stored by a profile (this includes the controller's own plugin, which has hooks and is also protected by name).
- Cursor: reads the skills of `~/.cursor`, `~/.agents`, `~/.claude` and `~/.codex`, `mcp.json`, the `.mdc` rules and the project's `AGENTS.md`. The Claude Code and Codex folders are read only (they show as "other AI"); `~/.agents/skills` is manageable only when Codex is not there. Cursor user rules are not in a file and are not read.
- Codex: skills, `config.toml` (`[mcp_servers.<name>]` and `[[skills.config]]` with `enabled = false`) and `AGENTS.override.md` or `AGENTS.md`, each counted up to 32,768 characters.
- Not read: Cursor commands and `.cursorrules`, Codex prompts, hooks, `.claude/rules`, `@` imports of `CLAUDE.md`.

## Token cost

- The count is `ceil(characters / 4)`. There is no tokenizer: it is an estimate for comparing.
- Skill: the line `- name: description`, with the description cut at 1,536 characters. With `disable-model-invocation: true` it costs 0, and so do agents and commands with it.
- Claude Code: `skillOverrides` `off` and `user-invocable-only` count as off; `name-only` costs only the name. With tool search on (`ENABLE_TOOL_SEARCH` absent, empty, `true` or `1`), an MCP server costs only its tool names, unless `alwaysLoad: true`.
- A server not measured yet: an estimate of 10 tools, marked with `~`. `context --measure` starts each user server (not the remote ones), runs `initialize` and `tools/list` and keeps the measurement in `~/.specialist-agent/mcp-medidas.json`, by the fingerprint of command, arguments and address. Configuration and environment variables are never written.
- The table hides items that cost 0 and shows 12 rows per AI; `--all` shows everything.

## Library

- Takes an item out of the context without deleting it: the item goes to `~/.specialist-agent/biblioteca`, with the way back in the manifest. Four levers: move the file or folder; take `mcpServers.<name>` out of the JSON and keep its value; `enabled = false` in the Codex table; `enabledPlugins[id] = false` in Claude Code.
- Only what belongs to the user is manageable. Never: a project item, an instructions file, the router, the controller's connector (also as a plugin) and another AI's folder.
- `store` notes it in the manifest before moving; if the change fails, the note goes away (for a server taken out of a JSON file, the library copy goes too). `return` does not overwrite: if the place was taken, it fails and the item stays stored.
- Every write uses a temporary `<file>.<pid>.sa-tmp`, born with the file's mode, sent to the disk (`fsync`) and renamed; on Mac and Linux the folder is sent to the disk after the rename too (a file system that refuses it goes without; Windows cannot). If writing fails, the temporary goes; a temporary older than 1 minute (of this name or the manager's `<file>.<pid>.tmp`) is a dead process's and goes on the file's next write. An unreadable manifest, or one of another version, is read as empty (and is never rewritten: changing stops with the path in the error).
- A JSON configuration file is rewritten with the indentation, line break and end of file it had. JSON on a single line stays on a single line; any other layout (aligned values, spaces inside brackets) follows `JSON.stringify` with the indentation found.
- Another tool's configuration file is written only if it still has the text the controller read: if another program (Claude Code, Cursor, Codex) wrote to it in between, nothing is written or deleted, no `.sa-bak` is made, and the error says to try again. This holds for store, return, creating and updating the connector registration, removing what was created and the settings.json hook.
- A move to another disk copies into a hidden `.<name>.<pid>.<n>.sa-movendo` next to the target, sends the copy to the disk, renames it to the target and only then removes the source: the target never shows up half done, a failed copy leaves nothing, and a dead process's partial copy goes on the next attempt. If the source does not go entirely (a folder in use), the move counts (the item is stored, or back), and the error names what to delete by hand.
- Deleting and copying folders never use `fs.rmSync` alone nor `fs.cpSync`: on Windows, Node 24's `rmSync` silently skips paths with non-ASCII letters and `cpSync` crashes on them. Deleting checks afterwards and goes item by item when needed; copying uses mkdir, readdir and copyFile, and keeps links as links.
- A target accepts an id, a name or the end of an id. With `--ai` of a single AI, an ambiguous or missing target is an error; without `--ai` or with `all`, it counts in the AI where it exists.
- `--all` in `store` takes everything manageable, on and with a cost, except the pinned ones and plugins with hooks. `--simulate` shows without changing. `--project` works only with `library router` (elsewhere it is a usage error).
- A server's description (context table, manifest, `find_skills`) is only the origin of its address, or its executable plus, for `npx`, `uvx`, `bunx` and `pnpm dlx`, the package: never the other arguments, which may carry secrets. A command with the arguments inside it is split first (a quoted head, or a path ending in `.exe`, `.cmd`, `.bat` or `.com`, is the executable; otherwise the first word). Descriptions written before this rule are cleaned on every manifest read.
- A stored server's configuration (variables, headers) stays in plain text in `biblioteca/<ai>/mcp/*.json`, on the user's own disk, with mode 600.

## Profiles

- Defaults, in the code: `video`, `web`, `dados`, `jogos`, `dev`, `terminal`, `local`, `reversa`. The person changes or creates profiles in `~/.specialist-agent/perfis.json`; theirs wins, field by field. Id: `^[a-z0-9][a-z0-9-]{0,31}$`.
- An item belongs to the profile, in this order: it is not in `exclude`; it is in `include`; it is a catalog item in `catalogItems`; it has a tag in `categories`; it scores 2 points or more with the keywords (2 per word in the name or tags, 1 in the description, comparing the stem of up to 6 letters). A plugin also belongs when one of its parts matches.
- Always on: the pinned ones (`profile pin` and `profile unpin`) and plugins with hooks.
- Applying brings back what matches and is in the library, and stores what does not match, is manageable, is on and costs more than 0. Before the first profile, the previous state is noted; `profile --restore` goes back to it.
- Without `--ai`, it applies to Claude Code (or the first present AI); `--ai all` applies to all of them. MCP servers, plugins and agents only change in a new session.
- `pin` and `unpin` (and `fixar`, `soltar`) are reserved words. An unknown profile name is an error and exits with 1.

## Router and MCP connector

- The router is the skill `specialist-context-router`. Its English description is the only part always in the context; the body tells the AI to call `find_skills`, `load_skill` and `activate_profile`.
- The connector is registered as `npx -y specialist-context mcp --compact` in `~/.claude.json`, in Cursor's `mcp.json` and in the Codex table `mcp_servers.specialist-context`. On Windows the command is `cmd /c npx ...` in all three. It is not registered if it already exists, nor in Claude Code if the `specialist-context` plugin is installed and on. A registration the controller created with plain `npx` becomes `cmd /c npx` on Windows, only while it is still exactly what was created.
- After each change, the router and the connector are created if something of that AI is still stored. They go when its library is empty and there is no active profile, only if the content is still the same as created (for the Codex table: the same keys with the same values, and no subtable added under it); what the person changed stays and is listed as kept. The router is not created if another one is already visible to the AI. In Cursor, `--project` makes it a `.mdc` rule of the open project.
- The calling AI comes from the `clientInfo.name` of `initialize` (`claude-code`, `cursor`, `codex`). Unknown client: nothing is read or changed.
- `find_skills` searches only what the AI is not loading (off or in the library). Local BM25 ranking, no network and no model: name weighs 3, tags 2, description 1; Portuguese and English synonyms count half. `limit` goes from 1 to 10 (default 5); the summary has up to 160 characters. It also returns the best-fitting profile; since profile names and descriptions enter the ranking, that profile may vary with the process language (the profile keywords are bilingual, so the difference is rare).
- `load_skill` accepts the id or the name and returns the body without the front matter, cut at 60,000 characters; for a skill, it lists up to 40 files of its folder. It is third-party instructions handed to the AI, with no content check.
- `activate_profile`, with automatic mode off (the default), never changes the disk: it shows what the profile would turn on and store, the savings and the command `specialist-context profile <name>` the person runs. The AI does not confirm for the person. With automatic mode turned on by the person, it really applies, with the same rules and limits as the hook (section "Automatic mode"), in the AI that called (Claude Code, Cursor or Codex) and without the hook's confidence threshold, and returns `applied: true` and the undo command (`profile --restore`, with `--ai <ai>` when it is not Claude Code, because without `--ai` the command only restores Claude Code). Within the 10-minute cooldown, with the profile already active, with another switch in progress or after an undone failure, it does not apply (the failure comes back as an error; the other cases as the usual simulation with the reason in `notice`).
- With `--compact`, the tools have short descriptions, the schema comes without descriptions and the answer has no indentation, no nulls, no empty fields and no `tip`.

## Hook on every message

- `suggest <task>` says the best-fitting profile and up to 5 items `find_skills` would find (the same ranking, always for Claude Code, or the AI of `--ai`). With nothing that fits, it says nothing. Read only: no network, no server measuring, no history; it never changes the disk.
- `suggest --hook` is the Claude Code `UserPromptSubmit` event: it reads the stdin JSON (field `prompt`) and answers `hookSpecificOutput` with `hookEventName: "UserPromptSubmit"` and `additionalContext`, an English text of up to 600 characters with the ids (the last ids drop if it does not fit) and the reminder of `load_skill` and `activate_profile` (with automatic mode on, only `load_skill`: there `activate_profile` really applies, and a low-confidence suggestion must not become a switch). It never blocks: any error (invalid stdin, unreadable library, wrong option) exits with 0 and no output. An interactive terminal or stdin that does not end (3 s) counts as empty. Target: under 300 ms per call. Only with automatic mode on (section below) does the hook change the disk, by applying a profile.
- The hook command is `node -e` calling `specialist-context suggest --hook` through a shell, with the error ignored: it works the same in bash, cmd and PowerShell, and exits quietly with 0 if the command is not on the `PATH`. The hook needs the package installed (`npm i -g specialist-context`). The Portuguese names (`sugerir --gancho`) still work, for hook entries written by older builds.
- `hook on|off|status` is for people who use Claude Code without the plugin: it writes or removes only that entry in `settings.json` (in `CLAUDE_CONFIG_DIR`, if set), with the `.sa-bak` copy, the indentation and the line break the file already had. It asks for confirmation in the terminal; `--yes` is the confirmation in advance; without a terminal and without `--yes`, it does not write and exits with 1. An unreadable `settings.json`, or one with `hooks` in a strange format, is not rewritten: the error names the path. With the controller's plugin installed and on, `on` does not write (the hook already comes from it), to avoid a duplicate. It recognizes our entry by the command (English or Portuguese names); entries of other tools are not touched.

## Automatic mode

- `auto on|off|status` (aliases `automatic`, `automatico`, `automático`; actions `ligar`, `desligar`). The state lives in `~/.specialist-agent/controlador.json`: `{"automatico": true, "desde": <ISO date>}`, plus `ultimaTroca` and `ultimaFalha` (ISO dates the controller itself notes). It writes to a temporary file and renames. Only the value `true` turns it on: an absent, unreadable or out-of-format file counts as off, and the hook goes back to only suggesting.
- Turning it on is the confirmation in advance: it asks for confirmation in the terminal, explaining what starts happening; `--yes` confirms without asking; without a terminal and without `--yes`, it does not write and exits with 1. Turning it off asks nothing and does not undo the profile already applied (that is `profile --restore`). Turning it on over an unreadable `controlador.json` rewrites it: the file belongs to the controller.
- Off (default): the hook only suggests. On: if the hook finds a high-confidence profile that is not the AI's active one, it applies it the same way as the `profile` command (brings back what comes in, stores what goes out, the same note of the previous state), only for Claude Code. It never touches a project item, a pinned item or a plugin with hooks (the profile plan already excludes them).
- High confidence: each distinct task word is worth 2 points if it is in the profile's id, name or categories and 1 if it is in its keywords or description (stem of up to 6 letters, the item rule). The leader needs 2 points or more, 2 distinct task words matched and a lead of 2 points or more over the runner-up. A generic word alone (e.g. "docs" or "auto", worth 2 points for being in the categories), a weak word alone or two tied areas are not enough. This count is its own: it is not the same as the profile `find_skills` and `suggest` show.
- Cooldown: at most one switch every 10 minutes, counted from the last switch or the last undone failure (the latest); a clock with a date more than 10 minutes in the future does not lock. A manual switch (`profile`) does not count.
- Failure: if any item fails, it undoes everything (puts back to the previous state what it stored, stores again what it brought back, and restores the note of the previous profile), notes `ultimaFalha` and does not say it applied: the hook falls back to the usual suggestion. If not even the undo works, the error says so. The `ultimaTroca` mark is written before touching the folders: if it does not write, nothing moves (without a mark the cooldown would not hold and every message would switch again).
- Lock between processes: the switch runs under `~/.specialist-agent/controlador.lock` (created only if it does not exist; it goes by itself after 2 minutes if the process died). Whoever does not get the lock does not switch and falls back to the suggestion (in the connector, the notice says another switch is in progress). The active-profile and cooldown checks are redone with the lock held. So two hooks, or the hook and the connector, do not switch twice in 10 minutes.
- Turning it off in the middle: after applying, `controlador.json` is read again. If the person turned it off in the meantime, what was done is undone and no mark is noted over their choice; `ultimaTroca` and `ultimaFalha` are always merged into what is in the file at that moment.
- The notice to the AI (`additionalContext`, English, up to 600 characters) says which profile was turned on, that it takes full effect in the next conversation (MCP connector and skills load at the start), that it should use `load_skill` until then, and the command `specialist-context profile --restore`.
- The confirmation of `auto on` says the two things that start happening: the hook applying with high confidence and, in any served AI, `activate_profile` really applying the profile the AI picks, without the threshold.

## Claude Code plugin

- The repository is a marketplace (`specialist-context`) with a single plugin, which registers the MCP connector (`npx -y specialist-context mcp`, without `--compact`) and the `UserPromptSubmit` hook above (`hooks/hooks.json`). It brings no skills, commands or agents.
- Install: `/plugin marketplace add Howlks/specialist-agent` and then `/plugin install specialist-context@specialist-context`. It only works with the public repository.
- The controller treats as protected every plugin whose id, before the `@`, is `specialist-context` (or the old `specialist-agent`): it never goes to the library and the search ignores it.
- It needs Node.js 20 or newer, the same `engines` as the package.

## Commands and language

- Commands and options are in English; the Portuguese names are aliases: `context|contexto`, `library|biblioteca` (`store|guardar`, `return|devolver`, `router|roteador`), `profile|perfil` (`pin|fixar`, `unpin|soltar`), `suggest|sugerir`, `hook|gancho`, `auto|automatico`, `help|ajuda`, `version|versao`; `--all|--todos`, `--simulate|--simular|--dry-run`, `--ai|--ia` (`all|todas`), `--measure|--medir`, `--restore|--restaurar`, `--compact|--compacto`, `--project|--projeto`, `--hook|--gancho`, `--yes|--sim`.
- Every screen text of the terminal and the descriptions and answers of the MCP tools exist in English and Portuguese, in one place (`src/core/texts.ts`); the type makes both languages have the same keys.
- Language: `SPECIALIST_LANG=pt|en` wins over everything; without it, the first of `LC_ALL`, `LC_MESSAGES` and `LANG` that is set counts (Portuguese if it starts with `pt`); with none, the `Intl` locale. Any other case is English. It is read on every use, not once.
- Not translated: command, option and MCP tool names, JSON keys of the answers, ids and paths. The router's description and body stay in English in both cases.
- The default profiles' names and descriptions follow the language; the ones the person defines in `perfis.json` stay as they wrote them.

## Known limits

- The plugin's `.mcp.json` uses plain `npx` (it cannot know the system).
- Pinned entries are texts compared with the exact id or name: `profile pin caveman` does not match `caveman@marketplace`.
- Without a bundled catalog, installed items are not recognized by name and profiles depend only on their words.
- Library and profiles do not sync between computers.
