# Specialist Agent plugin for Claude Code

Adds the Specialist Agent controller's MCP connector to Claude Code as a plugin. It is the same connector as `claude mcp add --scope user specialist-agent -- npx -y specialist-agent mcp`. Claude gets three tools: `achar_skills` and `carregar_skill` find and load, on demand, the skills you stored in the library, and `ativar_perfil` previews what a task profile would turn on. Unless you turn on automatic mode (`specialist-agent automatico ligar`), no tool changes anything on disk: to apply a profile, you run the command it returns. With automatic mode on, `ativar_perfil` applies the profile for real and says how to undo.

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-agent@specialist-agent
```

It also adds a `UserPromptSubmit` hook that runs `specialist-agent sugerir --gancho` on every message: when a stored item or a profile fits, Claude gets a short note (at most 600 characters) with the ids, and can call `carregar_skill` or `ativar_perfil`. When nothing fits it says nothing, it never blocks your message, it uses no network and it changes the disk only if you turned on automatic mode (then, with high confidence, it applies a profile and tells the AI how to undo). The hook calls the installed command, so it needs the package: `npm i -g specialist-agent`. Without it on the `PATH`, the hook exits quietly with 0.

Needs Node.js 20 or newer (`npx` downloads the `specialist-agent` package from npm; the hook command itself uses `node`, so it works the same on Windows, Mac and Linux).

*Português:* liga o conector MCP do controlador do Specialist Agent no Claude Code. Nenhuma ferramenta muda o disco: quem aplica o perfil é você, com o comando que ela devolve (a não ser que você ligue o modo automático com `specialist-agent automatico ligar`: aí `ativar_perfil` aplica de verdade, e o gancho também, com confiança alta). Traz também um gancho `UserPromptSubmit` (`specialist-agent sugerir --gancho`) que, a cada mensagem, avisa a IA dos itens guardados e do perfil que combinam; ele precisa do pacote instalado (`npm i -g specialist-agent`) e, sem ele no `PATH`, sai calado.
