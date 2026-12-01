# Specialist Agent plugin for Claude Code

Adds the Specialist Agent controller's MCP connector to Claude Code as a plugin. It is the same connector as `claude mcp add --scope user specialist-agent -- npx -y specialist-agent mcp`. Claude gets three tools: `find_skills` and `load_skill` find and load, on demand, the skills you stored in the library, and `activate_profile` previews what a task profile would turn on. Unless you turn on automatic mode (`specialist-agent auto on`), no tool changes anything on disk: to apply a profile, you run the command it returns. With automatic mode on, `activate_profile` applies the profile for real and says how to undo.

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-agent@specialist-agent
```

It also adds a `UserPromptSubmit` hook that runs `specialist-agent suggest --hook` on every message: when a stored item or a profile fits, Claude gets a short note (at most 600 characters) with the ids, and can call `load_skill` or `activate_profile`. When nothing fits it says nothing, it never blocks your message, it uses no network and it changes the disk only if you turned on automatic mode (then, with high confidence, it applies a profile and tells the AI how to undo). The hook calls the installed command, so it needs the package: `npm i -g specialist-agent`. Without it on the `PATH`, the hook exits quietly with 0.

Needs Node.js 20 or newer (`npx` downloads the `specialist-agent` package from npm; the hook command itself uses `node`, so it works the same on Windows, Mac and Linux).
