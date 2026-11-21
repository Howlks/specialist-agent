# Specialist Agent plugin for Claude Code

Adds the Specialist Agent controller's MCP connector to Claude Code as a plugin. It is the same connector as `claude mcp add --scope user specialist-agent -- npx -y specialist-agent mcp`. Claude gets three tools: `achar_skills` and `carregar_skill` find and load, on demand, the skills you stored in the library, and `ativar_perfil` previews what a task profile would turn on. No tool changes anything on disk: to apply a profile, you run the command it returns.

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-agent@specialist-agent
```

Needs Node.js 20 or newer (`npx` downloads the `specialist-agent` package from npm).

*Português:* liga o conector MCP do controlador do Specialist Agent no Claude Code. Nenhuma ferramenta muda o disco: quem aplica o perfil é você, com o comando que ela devolve.
