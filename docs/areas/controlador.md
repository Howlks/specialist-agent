# Controlador

Só as regras que o código não deixa claras. O comportamento exato está no código e nos testes.

## O que faz

Estima quantos tokens cada skill, agente, comando, plugin, conector MCP e arquivo de instruções custa em toda conversa (`contexto`), tira da conversa o que a tarefa não usa sem apagar nada (`biblioteca`), aplica perfis por tarefa (`perfil`) e dá à IA um roteador e um conector MCP para carregar o que precisar sob demanda (`mcp`). Atende Claude Code, Cursor e Codex. Outras IAs não têm adaptador.

## IAs e o que cada adaptador lê

- Uma IA está presente quando a pasta dela existe: `~/.claude` ou `~/.claude.json`; `~/.cursor`; `~/.codex` (ou `CODEX_HOME`). `CLAUDE_CONFIG_DIR` troca a pasta do Claude Code.
- Id do item: `<ia>:<tipo>:<nome>`; item de projeto: `<ia>:projeto:<tipo>:<nome>`. Id repetido ganha sufixo `#2`, `#3`.
- Claude Code: skills, agentes e comandos; plugins (`installed_plugins.json` e `enabledPlugins`); conectores MCP do usuário e do projeto (`~/.claude.json`, `.mcp.json`, `disabledMcpServers`); `CLAUDE.md`. Plugin do usuário fica ligado salvo `false` no `enabledPlugins`; plugin de projeto só fica ligado com `true`. Plugin com hooks nunca é guardado por perfil.
- Cursor: lê as skills de `~/.cursor`, `~/.agents`, `~/.claude` e `~/.codex`, `mcp.json`, as regras `.mdc` e o `AGENTS.md` do projeto. As pastas do Claude Code e do Codex são só leitura (aparecem como "outra IA"); `~/.agents/skills` só é gerenciável quando o Codex não existe. As regras do usuário do Cursor não ficam em arquivo e não são lidas.
- Codex: skills, `config.toml` (`[mcp_servers.<nome>]` e `[[skills.config]]` com `enabled = false`) e `AGENTS.override.md` ou `AGENTS.md`, cada um contado até 32.768 caracteres.
- Não são lidos: comandos e `.cursorrules` do Cursor, prompts do Codex, hooks, `.claude/rules`, imports `@` do `CLAUDE.md`.

## Custo em tokens

- A conta é `ceil(caracteres / 4)`. Não há tokenizador: é uma estimativa para comparar.
- Skill: a linha `- nome: descrição`, com a descrição cortada em 1.536 caracteres. Com `disable-model-invocation: true` custa 0, assim como agente e comando.
- Claude Code: `skillOverrides` `off` e `user-invocable-only` contam como desligada; `name-only` custa só o nome. Com busca de ferramentas ligada (`ENABLE_TOOL_SEARCH` ausente, vazio, `true` ou `1`), o conector MCP custa só os nomes das ferramentas, salvo `alwaysLoad: true`.
- Conector não medido: estimativa de 10 ferramentas, marcada com `~`. `contexto --medir` liga cada conector do usuário (não os remotos), faz `initialize` e `tools/list` e guarda a medida em `~/.specialist-agent/mcp-medidas.json`, pela impressão digital de comando, argumentos e endereço. Configuração e variáveis de ambiente nunca são gravadas.
- A tabela esconde item de custo 0 e mostra 12 linhas por IA; `--todos` mostra tudo.

## Biblioteca

- Tira um item do contexto sem apagar: o item vai para `~/.specialist-agent/biblioteca`, com o caminho de volta no manifesto. Quatro alavancas: mover o arquivo ou a pasta; tirar `mcpServers.<nome>` do JSON e guardar o valor; `enabled = false` na tabela do Codex; `enabledPlugins[id] = false` no Claude Code.
- Só é gerenciável o que é do usuário. Nunca: item de projeto, arquivo de instruções, o roteador, o conector `specialist-agent` (também como plugin) e pasta de outra IA.
- `guardar` anota no manifesto antes de mexer; se a mudança falha, a anotação sai. `devolver` não sobrescreve: se o lugar foi ocupado, falha e o item continua guardado.
- Toda gravação usa um temporário `<arquivo>.<pid>.sa-tmp` e troca de nome. Manifesto ilegível ou de outra versão é lido como vazio.
- Alvo aceita id, nome ou o fim do id. Com `--ia` de uma IA só, alvo ambíguo ou inexistente é erro; sem `--ia` ou com `todas`, vale na IA onde existe.
- `--todos` em `guardar` leva tudo o que é gerenciável, ligado e com custo, menos os fixos e os plugins com hooks. `--simular` mostra sem mexer.
- A configuração de um conector guardado (variáveis, cabeçalhos) fica em texto claro em `biblioteca/<ia>/mcp/*.json`, no disco do próprio usuário.

## Perfis

- Padrão, no código: `video`, `web`, `dados`, `jogos`, `dev`, `terminal`, `local`, `reversa`. A pessoa muda ou cria perfis em `~/.specialist-agent/perfis.json`; o dela ganha, campo a campo. Id: `^[a-z0-9][a-z0-9-]{0,31}$`.
- Um item entra no perfil, nesta ordem: não está em `excluir`; está em `incluir`; é item de catálogo em `itensCatalogo`; tem etiqueta em `categorias`; soma 2 pontos ou mais com as palavras (2 por palavra no nome ou nas etiquetas, 1 na descrição, comparando a raiz de até 6 letras). Plugin entra também quando alguma parte dele combina.
- Ficam sempre ligados os `fixos` (`perfil fixar` e `perfil soltar`) e os plugins com hooks.
- Aplicar devolve o que combina e está na biblioteca e guarda o que não combina, é gerenciável, está ligado e custa mais que 0. Antes do primeiro perfil, o estado anterior é registrado; `perfil --restaurar` volta a ele.
- Sem `--ia`, vale para o Claude Code (ou a primeira IA presente); `--ia todas` aplica em todas. Conectores MCP, plugins e agentes só mudam numa sessão nova.
- `fixar` e `soltar` são palavras reservadas. Nome de perfil desconhecido é erro e sai com 1.

## Roteador e conector MCP

- O roteador é a skill `specialist-roteador`. A descrição, em inglês, é a única parte sempre no contexto; o corpo manda a IA chamar `achar_skills`, `carregar_skill` e `ativar_perfil`.
- O conector é registrado como `npx -y specialist-agent mcp --compacto` (com `cmd /c` no Windows, no Claude Code) no `~/.claude.json`, no `mcp.json` do Cursor e na tabela `mcp_servers.specialist-agent` do Codex. Não é registrado se já existe, nem no Claude Code se o plugin `specialist-agent` está instalado e ligado.
- Depois de cada mudança, o roteador e o conector são criados se sobra algo guardado daquela IA. Saem quando a biblioteca dela esvazia e não há perfil ativo, só se o conteúdo continua igual ao criado. O roteador não é criado se outro já está visível para a IA. No Cursor, `--projeto` o torna uma regra `.mdc` do projeto aberto.
- A IA que chama vem do `clientInfo.name` do `initialize` (`claude-code`, `cursor`, `codex`). Cliente desconhecido: nada é lido nem mudado.
- `achar_skills` procura só no que a IA não está carregando (desligado ou na biblioteca). Ranking local BM25, sem rede e sem modelo: nome pesa 3, etiquetas 2, descrição 1; sinônimos em português e inglês valem metade. `limite` vai de 1 a 10 (padrão 5); o resumo tem até 160 caracteres. Devolve também o perfil que mais combina.
- `carregar_skill` aceita o id ou o nome e devolve o corpo sem o cabeçalho, cortado em 60.000 caracteres; para skill, lista até 40 arquivos da pasta. É instrução de terceiros entregue à IA, sem checagem de conteúdo.
- `ativar_perfil` nunca muda o disco: mostra o que o perfil ligaria e guardaria, a economia e o comando `specialist-agent perfil <nome>` que a pessoa roda. A IA não confirma por ela.
- Com `--compacto`, as ferramentas têm descrição curta, o esquema vem sem descrições e a resposta sai sem recuo, sem nulos, sem campos vazios e sem `dica`.

## Plugin do Claude Code

- O repositório é um marketplace (`specialist-agent`) com um plugin só, que registra o conector MCP (`npx -y specialist-agent mcp`, sem `--compacto`). Não traz skills, hooks, comandos nem agentes.
- Instalação: `/plugin marketplace add Howlks/specialist-agent` e depois `/plugin install specialist-agent@specialist-agent`. Só funciona com o repositório público.
- O controlador trata como protegido todo plugin cujo id, antes do `@`, é `specialist-agent`: nunca vai para a biblioteca e a busca o ignora.
- Precisa do Node.js 20 ou mais novo, o mesmo `engines` do pacote.

## Limites conhecidos

- No Cursor e no Codex o conector é registrado como `npx` puro, também no Windows; só o Claude Code recebe `cmd /c`. O `.mcp.json` do plugin também usa `npx` puro.
- `fixos` são textos comparados com o id ou o nome exato: `perfil fixar caveman` não casa com `caveman@marketplace`.
- Sem catálogo embutido, itens instalados não são reconhecidos pelo nome e os perfis dependem só das palavras.
- Biblioteca e perfis não sincronizam entre computadores.
