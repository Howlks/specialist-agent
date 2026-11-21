# Security

The Specialist Agent controller moves files and edits the configuration of other tools (Claude Code, Cursor, Codex) on your computer, so any flaw matters. Thank you for reporting with care.

## How to report

**Do not open a public issue.**

1. Prefer GitHub's private report: **Security > Report a vulnerability** in this repository.
2. If that is not available, email **hello@howlks.com** with the subject "Security: Specialist Agent".

Tell us what happens, the steps to reproduce, the version (`specialist-agent versao`) and your system. Do not send other people's personal data.

## What to expect

- An acknowledgment within 7 days.
- An assessment and a fix timeline agreed with you.
- Credit in the advisory and the release notes, if you wish.
- Good-faith research that does not access other people's data or disrupt a service will not face action from us.

## In scope

- Writing outside the tool configuration folders, or overwriting a file that could not be read.
- Any MCP tool that changes the disk, or that acts without the user's request.
- Leaking connector configuration (tokens, headers, environment variables) outside the user's own disk.
- The publish workflow and the plugin manifest.

Out of scope: flaws in third-party skills, plugins or MCP servers the controller manages. Report them upstream.

## Supported versions

Only the latest 4.x release receives fixes.

---

## Em português

**Não abra issue pública.** Use o relato privado do GitHub (**Security > Report a vulnerability**) ou escreva para **hello@howlks.com** com o assunto "Segurança: Specialist Agent". Respondemos em até 7 dias, combinamos o prazo de correção com você e damos o crédito, se quiser. Só a versão 4.x mais nova recebe correções.
