# Specialist Agent

**Tire do contexto da sua IA o que a tarefa não usa.** Controlador de contexto grátis e de código aberto para Claude Code, Cursor e Codex.

[English](README.md) · licença MIT

Toda skill, subagente, comando, plugin e servidor MCP instalado é descrito para a IA em toda conversa, a tarefa precise ou não. Isso gasta tokens, dinheiro e atenção. O controlador:

- **mede** quantos tokens cada coisa custa por conversa (`contexto`);
- **guarda** o que você não precisa agora numa biblioteca, sem apagar nada, e devolve quando você pedir (`biblioteca`);
- **aplica perfis** (vídeo, web, dados, jogos...) que deixam ligado só o que a tarefa usa (`perfil`);
- **carrega sob demanda**: uma skill roteadora minúscula e um conector MCP deixam a IA achar e carregar uma skill guardada só quando a tarefa pede (`achar_skills`, `carregar_skill`, `ativar_perfil`).

Nada é apagado: todo item guardado tem caminho de volta, e `perfil --restaurar` devolve tudo ao que era antes do primeiro perfil.

## Instalar

Rode sem instalar:

```bash
npx specialist-agent
```

Ou adicione ao Claude Code como plugin:

```text
/plugin marketplace add Howlks/specialist-agent
/plugin install specialist-agent@specialist-agent
```

Precisa do Node.js 20 ou mais novo. O plugin registra o conector MCP e um gancho a cada mensagem (veja [O gancho a cada mensagem](#o-gancho-a-cada-mensagem)); os comandos abaixo vêm do pacote do npm.

## Comandos

As mensagens do terminal e as descrições das ferramentas MCP saem em português ou em inglês. Vale português quando a primeira de `LC_ALL`, `LC_MESSAGES` e `LANG` que estiver preenchida começa com `pt` (ou, sem nenhuma, quando o local do sistema começa); nos outros casos, inglês. `SPECIALIST_LANG=pt` ou `SPECIALIST_LANG=en` vence tudo. Os nomes dos comandos e das opções são os mesmos nos dois.

| Comando | O que faz |
|---|---|
| `specialist-agent contexto` | Mostra o que cada IA carrega em toda conversa, o custo em tokens e onde economizar. `--medir` mede os servidores MCP de verdade. |
| `specialist-agent biblioteca guardar <itens>` | Tira itens do contexto (ids vistos em `contexto`). `devolver` põe de volta. |
| `specialist-agent perfil <nome>` | Deixa ligado só o que a tarefa usa. `--simular` mostra antes, `--restaurar` desfaz. |
| `specialist-agent sugerir <tarefa>` | Diz o perfil e até 5 itens guardados que servem à tarefa. Sem nada que combine, não diz nada. Só lê. |
| `specialist-agent gancho ligar\|desligar\|status` | Liga ou desliga o gancho a cada mensagem no `~/.claude/settings.json` (pergunta antes; `--sim` confirma de antemão). |
| `specialist-agent automatico ligar\|desligar\|status` | Modo automático: ligado, o gancho aplica um perfil sozinho, só com confiança alta (pergunta antes; `--sim` confirma de antemão). Desligado por padrão. |
| `specialist-agent mcp` | O conector MCP (stdio). `--compacto` encurta descrições e respostas. |
| `specialist-agent ajuda [comando]` | Ajuda. |
| `specialist-agent versao` | Versão. |

Use `--ia claude`, `--ia cursor`, `--ia codex` ou `--ia todas` para escolher a IA. Exemplos:

```bash
specialist-agent contexto
specialist-agent perfil video --simular
specialist-agent biblioteca guardar playwright --ia claude
specialist-agent perfil --restaurar
```

## O conector MCP

Três ferramentas, todas locais, sem rede e sem modelo:

| Ferramenta | O que faz |
|---|---|
| `achar_skills` | Ranqueia as skills, subagentes, comandos e servidores MCP guardados que servem à tarefa. |
| `carregar_skill` | Devolve as instruções de um item, só quando precisa. |
| `ativar_perfil` | Mostra o que um perfil faria. Nunca muda o disco: devolve o comando para você rodar. Só com o modo automático ligado (por você) ele aplica o perfil, e diz como desfazer. |

## O gancho a cada mensagem

No Claude Code, um gancho `UserPromptSubmit` roda `specialist-agent sugerir --gancho` a cada mensagem. Ele lê a mensagem e, quando um item guardado ou um perfil combina, entrega à IA uma nota curta (até 600 caracteres) com os ids, para ela chamar `carregar_skill` ou `ativar_perfil`. Sem nada que combine, não diz nada, e nunca bloqueia a mensagem: em qualquer erro sai com 0 e sem saída. Lê só arquivos locais (sem rede) e só muda o disco se você ligou o modo automático (veja abaixo).

- Com o plugin, o gancho já vem junto. Se o `specialist-agent` não está no `PATH`, ele sai calado: o gancho do plugin precisa do pacote instalado com `npm i -g specialist-agent`.
- Sem o plugin, rode `specialist-agent gancho ligar` (depois de `npm i -g specialist-agent`). Ele acrescenta só a entrada do gancho ao `~/.claude/settings.json`, guarda a cópia `.sa-bak` e pede a sua confirmação. `gancho desligar` tira a entrada. Um `settings.json` ilegível nunca é regravado.

## Modo automático

Desligado por padrão: o gancho só sugere. `specialist-agent automatico ligar` pede a sua confirmação (`--sim` é a confirmação de antemão) e grava `{"automatico": true, "desde": ...}` em `~/.specialist-agent/controlador.json`. A partir daí, quando o gancho tem confiança alta num perfil que não é o ativo, ele o aplica como o `perfil` faz (guarda o que sai, devolve o que entra) e avisa a IA qual perfil foi ligado, que vale por inteiro na próxima conversa e que ela deve usar `carregar_skill` para o que precisar.

- Confiança alta: o perfil soma pelo menos 2 pontos na tarefa (a mesma regra de 2 pontos dos itens: 2 por palavra no id, no nome ou nas categorias, 1 por palavra nas palavras ou na descrição), casa pelo menos 2 palavras distintas da tarefa (uma palavra genérica só, como "docs", não basta) e fica pelo menos 2 pontos à frente do segundo colocado. Na dúvida, só sugere.
- Nunca mexe em item fixo, em plugin com hooks nem em item de projeto, e troca de perfil no máximo uma vez a cada 10 minutos (uma tentativa que falhou também conta).
- Se a aplicação falha no meio, desfaz o que fez e não diz que ligou o perfil.
- Para desfazer: `specialist-agent perfil --restaurar`. Para desligar: `specialist-agent automatico desligar`. Um `controlador.json` ilegível vale desligado.
- A ferramenta MCP `ativar_perfil` segue a mesma chave: desligado, só simula; ligado, aplica de verdade o perfil que a IA escolher (Claude Code, Cursor ou Codex), sem o limiar de confiança, com os outros limites, e diz como desfazer (no Cursor e no Codex: `specialist-agent perfil --restaurar --ia <ia>`). Duas trocas ao mesmo tempo são serializadas por um arquivo de trava, e a regra dos 10 minutos vale entre processos.

## IAs atendidas

| IA | Lê | Gerencia |
|---|---|---|
| Claude Code | skills, subagentes, comandos, plugins, servidores MCP, `CLAUDE.md` | sim |
| Cursor | skills, `mcp.json`, regras, `AGENTS.md` | sim |
| Codex | skills, `config.toml`, `AGENTS.md` | sim |

## Segurança

- Só mexe nas pastas de configuração das IAs atendidas e em `~/.specialist-agent`.
- Toda gravação vai para um arquivo temporário e troca de nome. Arquivo de configuração que não deu para ler nunca é regravado.
- As ferramentas MCP e o `sugerir` do gancho nunca mudam o disco, a não ser que você tenha ligado o modo automático (a sua confirmação de antemão). `gancho ligar` e `desligar` mudam só a entrada do gancho no `~/.claude/settings.json`, depois da sua confirmação.

## Desenvolver

```bash
npm install
npm test
npm run typecheck
npm run build
```

Veja [CONTRIBUTING.md](CONTRIBUTING.md), [docs/ARQUITETURA.md](docs/ARQUITETURA.md), [docs/areas/controlador.md](docs/areas/controlador.md) e [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE).
