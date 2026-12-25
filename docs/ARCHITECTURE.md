# Architecture

A single package (`specialist-context`), strict TypeScript, with no runtime dependency. It ships two builds, both made by `npm run build` (`scripts/build.mjs`):

- `esbuild` bundles the terminal and the MCP connector into `dist/specialist-context.mjs`, the file the `bin` points to;
- `tsc -p tsconfig.build.json` emits the library API (`src/index.ts`) as ESM with declarations into `dist/lib`, the target of the package `exports`, and its pure part (`src/browser.ts`, exported as `specialist-context/browser`, with no `node:*` import) for pages such as the site's profile showcase. The manager depends on it instead of keeping its own copy of the controller.

```
src/
├── index.ts               the library API (everything another program may import)
├── browser.ts             the pure part of the API, for a browser (specialist-context/browser)
├── core/
│   ├── controller/        pure rules (run anywhere): ranking, profiles, sharing and preview, the project manifest,
│   │                      tokens, TOML, front matter, YAML, router, hook, JSON edits in place, the text of the
│   │                      tool filters, secrets masking,
│   │                      Claude Code hooks and permissions, the security report
│   ├── node/controller/   everything that touches the disk: the AI adapters, the library, measuring, the controller,
│   │                      tool-filters.ts (the tools of a connector a profile turns off),
│   │                      backup.ts (export and import for the manager's backup), and store-format.ts, the format
│   │                      of the files shared with the manager
│   ├── types.ts           minimal catalog (optional) and system types
│   ├── hardware.ts        only the current system (win, mac, linux)
│   ├── language.ts        the process language (pt or en)
│   ├── texts.ts           every screen text, per language
│   └── text.ts            text without accents
└── cli/
    ├── main.ts, run.ts    entry and command dispatch
    ├── args.ts, help.ts, ui.ts, version.ts, controller.ts
    ├── commands/          profile, library, context, suggest, hook, auto
    └── mcp/               the stdio MCP server and the three tools
test/                      Vitest; the user folder is fake
plugins/specialist-context/  Claude Code plugin (MCP connector and per-message hook)
.claude-plugin/            Claude Code marketplace
scripts/build.mjs          builds dist
```

## How the parts connect

- `createController` (`core/node/controller/controller.ts`) joins the adapters (`claude.ts`, `cursor.ts`, `codex.ts`, and `table-adapter.ts` for the other AIs, one table row each), which implement the same `Adapter` interface, the library (`~/.specialist-agent/library`) and the MCP server measurement.
- The terminal (`cli/commands`) and the MCP server (`cli/mcp`) only call the controller. Neither has rules of its own.
- Automatic mode keeps its state in `~/.specialist-agent/controller.json` (`node/controller/auto.ts`); the controller decides and applies (`applyAuto`), and the hook and `activate_profile` only call it.
- The files in `~/.specialist-agent` are shared with the manager's controller. Their names and keys are English, the same words as the type fields; `store-format.ts` is the only place that reads and writes them, and a file without `version` reads as empty.
- `node/controller/transaction.ts` makes a change of several files whole or nothing: inside `library.operation`, each write, move and removal of `files.ts` notes its way back.
- A profile's `tools` is applied by `node/controller/tool-filters.ts` over the pure text edits of `controller/tool-filter-text.ts`; the way back is `~/.specialist-agent/tool-filters.json`, also shared with the manager.
- Claude Code hooks and permission rules are read in `node/controller/hooks-and-permissions.ts` (settings files, plugins, skill and subagent front matter) and shaped by `controller/hooks-and-permissions.ts` (pure); one entry is stashed in `~/.specialist-agent/saved-settings.json` and restored from it. The security report is built and formatted in `controller/security-report.ts` (pure) from what the controller reads (`securityReport`); the manager's `report` command writes it.
- The project manifest (`specialist.json`) is read, checked and compared in `controller/project-manifest.ts` (pure); `node/controller/project.ts` finds the item folders and reads their git commit from the files; the manager's `project` command calls them.
- The MCP server speaks JSON-RPC over stdin and stdout, with no SDK. The client's AI comes from the `clientInfo.name` of `initialize`.
- The catalog is optional. Today the package bundles none: `createController` gets `catalog: null`, installed items are not recognized by name and profiles use only words and categories.

## Commands

| Command | What it does |
|---|---|
| `npm install` | installs the development dependencies |
| `npm test` | runs the tests |
| `npm run typecheck` | checks the types of the code and the tests |
| `npm run cli -- context` | runs the terminal straight from the source |
| `npm run build` | builds `dist/specialist-context.mjs` (CLI) and `dist/lib` (library with declarations) |

## Publishing

The `Validate` workflow (`validate.yml`) runs the typecheck, the tests and both builds on every push to `main` and every pull request, on Linux, Windows and Mac. The `Publish` workflow (`publish.yml`) runs on every push to `main`: `scripts/release.ts` picks the next version from the conventional commits since the last tag (none for `docs`, `ci`, `chore` and the like), and when there is one the workflow checks, sets the version (not committed), builds, publishes `specialist-context` to npm by trusted publishing (OIDC), with no stored token (with provenance only while the repository is public: npm refuses it for a private one), and creates the tag and the GitHub Release. "Run workflow" forces a patch, minor or major release by hand. The first publish of the name is done once by hand; see [PUBLISHING.md](../PUBLISHING.md).
