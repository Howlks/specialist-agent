# Specialist Context (controller)

Context controller for AI: takes out of the conversation what the task does not use, applies profiles, measures the token cost and gives the AI a router and an MCP connector to load on demand. Serves Claude Code, Cursor, Codex, Antigravity, VS Code (Copilot), Gemini CLI, Windsurf and OpenCode. The map of the code is in `docs/ARCHITECTURE.md`; the rules the code does not make clear, in `docs/areas/controller.md`.

## Rules

- Node 22.22 or newer to develop (the published package runs on Node 20+). `npm test` and `npm run typecheck` must pass before each commit.
- Code, comments, file names, docs and commits in English. Commits follow conventional commits and never mention AI. One branch per piece of work, with a PR; never force-push `main`.
- Dependencies with exact versions, published at least 7 days ago. Actions pinned by commit.
- Nothing changes on the person's machine without their confirmation; automatic mode (`auto on`) is the confirmation in advance, turned on by them. Another tool's configuration file is never rewritten if it could not be read. The MCP tools and the hook change the disk only with automatic mode on; off is the default.
- The files in `~/.specialist-agent` are a contract with the manager's controller: keep their names, keys and values (see `docs/areas/controller.md`); only `src/core/node/controller/store-format.ts` maps them. Every name and key there is English, like every other data key; a new one is English too and needs the manager to agree.
- A new AI: a row in `src/core/node/controller/table-adapter.ts`, with the official source of every path, and its part in `AI_PARTS` (`test/core/fake-home.ts`), which the common battery (`test/core/ai-battery.test.ts`) runs.
- Tests use a temporary folder (`test/core/fake-home.ts`): never touch the real `~/.claude`, `~/.cursor`, `~/.codex` or `~/.specialist-agent`.
- A behavior rule changed: change `docs/areas/controller.md` in the same commit.
- Screen text of the terminal and of the MCP connector in Portuguese and in English, in `src/core/texts.ts`.
- Not in this repository: the company's business data or secrets of any kind.
