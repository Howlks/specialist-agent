# Controlador

Só as regras que o código não deixa claras. O comportamento exato está no código e nos testes.

## O que faz

Estima quantos tokens cada skill, agente, comando, plugin, conector MCP e arquivo de instruções custa em toda conversa (`contexto`), tira da conversa o que a tarefa não usa sem apagar nada (`biblioteca`), aplica perfis por tarefa (`perfil`) e dá à IA um roteador e um conector MCP para carregar o que precisar sob demanda (`mcp`). Atende Claude Code, Cursor e Codex. Outras IAs não têm adaptador.

## IAs e o que cada adaptador lê

- Uma IA está presente quando a pasta dela existe: `~/.claude` ou `~/.claude.json`; `~/.cursor`; `~/.codex` (ou `CODEX_HOME`). `CLAUDE_CONFIG_DIR` troca a pasta do Claude Code.
- Id do item: `<ia>:<tipo>:<nome>`; item de projeto: `<ia>:projeto:<tipo>:<nome>`. Id repetido ganha sufixo `#2`, `#3`.
- Claude Code: skills, agentes e comandos; plugins (`installed_plugins.json` e `enabledPlugins`); conectores MCP do usuário e do projeto (`~/.claude.json`, `.mcp.json`, `disabledMcpServers`); `CLAUDE.md`. Plugin do usuário fica ligado salvo `false` no `enabledPlugins`; plugin de projeto só fica ligado com `true`. Plugin com hooks nunca é guardado por perfil (vale também para o próprio plugin, que agora tem hooks, e ele já é protegido pelo nome).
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
- `achar_skills` procura só no que a IA não está carregando (desligado ou na biblioteca). Ranking local BM25, sem rede e sem modelo: nome pesa 3, etiquetas 2, descrição 1; sinônimos em português e inglês valem metade. `limite` vai de 1 a 10 (padrão 5); o resumo tem até 160 caracteres. Devolve também o perfil que mais combina; como nome e descrição dos perfis entram no ranking, esse perfil pode variar com o idioma do processo (as palavras dos perfis são bilíngues, então a diferença é rara).
- `carregar_skill` aceita o id ou o nome e devolve o corpo sem o cabeçalho, cortado em 60.000 caracteres; para skill, lista até 40 arquivos da pasta. É instrução de terceiros entregue à IA, sem checagem de conteúdo.
- `ativar_perfil`, com o modo automático desligado (o padrão), nunca muda o disco: mostra o que o perfil ligaria e guardaria, a economia e o comando `specialist-agent perfil <nome>` que a pessoa roda. A IA não confirma por ela. Com o modo automático ligado pela pessoa, aplica de verdade, com as mesmas regras e limites do gancho (seção "Modo automático"), na IA que chamou (Claude Code, Cursor ou Codex) e sem o limiar de confiança do gancho, e devolve `aplicado: true` e o comando que desfaz (`perfil --restaurar`, com `--ia <ia>` quando não é o Claude Code, porque sem `--ia` o comando só restaura o Claude Code); dentro da espera de 10 minutos, com o perfil já ativo, com outra troca em andamento ou depois de uma falha desfeita, não aplica (a falha volta como erro; os outros casos, como a simulação de sempre com o motivo no `aviso`).
- Com `--compacto`, as ferramentas têm descrição curta, o esquema vem sem descrições e a resposta sai sem recuo, sem nulos, sem campos vazios e sem `dica`.

## Gancho a cada mensagem

- `sugerir <tarefa>` diz o perfil que mais combina e até 5 itens que o `achar_skills` acharia (o mesmo ranking, sempre para o Claude Code, ou a IA de `--ia`). Sem nada que combine, não diz nada. Só lê: sem rede, sem medir conector, sem histórico; nunca muda o disco.
- `sugerir --gancho` é o evento `UserPromptSubmit` do Claude Code: lê o JSON do stdin (campo `prompt`) e responde `hookSpecificOutput` com `hookEventName: "UserPromptSubmit"` e `additionalContext`, um texto em inglês de até 600 caracteres com os ids (os últimos ids caem se não couber) e a lembrança de `carregar_skill` e `ativar_perfil` (com o modo automático ligado, só de `carregar_skill`: lá o `ativar_perfil` aplica de verdade, e uma sugestão de baixa confiança não pode virar troca). Nunca bloqueia: qualquer erro (stdin inválido, biblioteca ilegível, opção errada) sai com 0 e sem saída. Terminal interativo ou stdin que não termina (3 s) valem vazio. Meta: menos de 300 ms por chamada. Só com o modo automático ligado (seção abaixo) o gancho muda o disco, aplicando um perfil.
- O comando do gancho é `node -e` chamando `specialist-agent sugerir --gancho` por um shell, com o erro ignorado: vale igual em bash, cmd e PowerShell, e sai calado com 0 se o comando não está no `PATH`. O gancho precisa do pacote instalado (`npm i -g specialist-agent`).
- `gancho ligar|desligar|status` é para quem usa o Claude Code sem o plugin: grava ou tira só essa entrada em `settings.json` (na `CLAUDE_CONFIG_DIR`, se houver), com a cópia `.sa-bak`, o recuo e a quebra de linha que o arquivo já tinha. Pede confirmação no terminal; `--sim` é a confirmação de antemão; sem terminal e sem `--sim`, não grava e sai com 1. `settings.json` ilegível, ou com `hooks` num formato estranho, não é regravado: o erro diz o caminho. Com o plugin `specialist-agent` instalado e ligado, `ligar` não grava (o gancho já vem dele), para não duplicar. Reconhece a entrada nossa pelo comando; as de outras ferramentas não são tocadas.

## Modo automático

- `automatico ligar|desligar|status` (apelidos `automatic`, `automático`). O estado fica em `~/.specialist-agent/controlador.json`: `{"automatico": true, "desde": <data ISO>}`, mais `ultimaTroca` e `ultimaFalha` (datas ISO que o próprio controlador anota). Grava num temporário e troca de nome. Só o valor `true` liga: arquivo ausente, ilegível ou fora do formato vale desligado, e o gancho volta a só sugerir.
- Ligar é a confirmação dada de antemão: pede confirmação no terminal, explicando o que passa a acontecer; `--sim` confirma sem perguntar; sem terminal e sem `--sim`, não grava e sai com 1. Desligar não pede nada e não desfaz o perfil já aplicado (isso é `perfil --restaurar`). Ligar por cima de um `controlador.json` ilegível o regrava: o arquivo é do próprio controlador.
- Desligado (padrão): o gancho só sugere. Ligado: se o gancho acha um perfil de confiança alta e ele não é o ativo da IA, aplica pelo mesmo caminho do comando `perfil` (devolve o que entra, guarda o que sai, mesmo registro do estado anterior), só para o Claude Code. Nunca toca em item de projeto, em item fixo ou em plugin com hooks (o plano do perfil já os exclui).
- Confiança alta: cada palavra distinta da tarefa vale 2 pontos se está no id, no nome ou nas categorias do perfil e 1 se está nas palavras ou na descrição dele (raiz de até 6 letras, a regra dos itens). O líder precisa de 2 pontos ou mais, de 2 palavras distintas da tarefa casadas e de 2 pontos ou mais de vantagem sobre o segundo. Uma palavra genérica sozinha (ex.: "docs" ou "auto", que valem 2 pontos por estarem nas categorias), uma palavra fraca sozinha ou duas áreas empatadas não bastam. Esta conta é própria: não é a mesma do perfil que o `achar_skills` e o `sugerir` mostram.
- Espera: no máximo uma troca a cada 10 minutos, contada da última troca ou da última falha desfeita (a mais recente); relógio com data futura além de 10 minutos não trava. A troca manual (`perfil`) não entra na conta.
- Falha: se algum item falha, desfaz tudo (devolve ao estado de antes o que guardou e guarda de novo o que devolveu, e volta o registro do perfil anterior), anota `ultimaFalha` e não diz que ligou: o gancho cai na sugestão de sempre. Se nem o desfazer funciona, o erro diz isso. A marca `ultimaTroca` é gravada antes de mexer nas pastas: se ela não grava, nada é movido (sem marca a espera não valeria e cada mensagem trocaria de novo).
- Trava entre processos: a troca roda sob `~/.specialist-agent/controlador.lock` (criado só se não existe; some sozinho depois de 2 minutos se o processo morreu). Quem não pega a trava não troca e cai na sugestão (no conector, o aviso diz que há outra troca em andamento). As checagens de perfil ativo e de espera são refeitas já com a trava. Assim dois ganchos, ou o gancho e o conector, não trocam duas vezes em 10 minutos.
- Desligar no meio: depois de aplicar, o `controlador.json` é relido. Se a pessoa desligou nesse meio tempo, o que foi feito é desfeito e nenhuma marca é anotada por cima da escolha dela; `ultimaTroca` e `ultimaFalha` são sempre juntadas ao que está no arquivo naquele momento.
- O aviso à IA (`additionalContext`, inglês, até 600 caracteres) diz qual perfil foi ligado, que vale por inteiro na próxima conversa (conector MCP e skills carregam no início), que ela deve usar `carregar_skill` até lá, e o comando `specialist-agent perfil --restaurar`.
- A confirmação de `automatico ligar` diz as duas coisas que passam a acontecer: o gancho aplicando com confiança alta e, em qualquer IA atendida, o `ativar_perfil` aplicando de verdade o perfil que a IA escolher, sem o limiar.

## Plugin do Claude Code

- O repositório é um marketplace (`specialist-agent`) com um plugin só, que registra o conector MCP (`npx -y specialist-agent mcp`, sem `--compacto`) e o gancho `UserPromptSubmit` acima (`hooks/hooks.json`). Não traz skills, comandos nem agentes.
- Instalação: `/plugin marketplace add Howlks/specialist-agent` e depois `/plugin install specialist-agent@specialist-agent`. Só funciona com o repositório público.
- O controlador trata como protegido todo plugin cujo id, antes do `@`, é `specialist-agent`: nunca vai para a biblioteca e a busca o ignora.
- Precisa do Node.js 20 ou mais novo, o mesmo `engines` do pacote.

## Idioma

- Todo texto de tela do terminal e as descrições e respostas das ferramentas MCP existem em português e em inglês, num lugar só (`core/textos.ts`); o tipo obriga os dois idiomas a ter as mesmas chaves.
- Idioma: `SPECIALIST_LANG=pt|en` vence tudo; sem ela vale a primeira de `LC_ALL`, `LC_MESSAGES` e `LANG` que estiver preenchida (português se começa com `pt`); sem nenhuma, o local do `Intl`. Qualquer outro caso é inglês. É lido a cada uso, não uma vez só.
- Não se traduzem: nomes de comando, opção e ferramenta MCP, chaves do JSON das respostas, ids e caminhos. A descrição do roteador e o corpo dele ficam em inglês nos dois casos.
- Nomes e descrições dos perfis padrão seguem o idioma; os que a pessoa define em `perfis.json` ficam como ela escreveu.

## Limites conhecidos

- No Cursor e no Codex o conector é registrado como `npx` puro, também no Windows; só o Claude Code recebe `cmd /c`. O `.mcp.json` do plugin também usa `npx` puro.
- `fixos` são textos comparados com o id ou o nome exato: `perfil fixar caveman` não casa com `caveman@marketplace`.
- Sem catálogo embutido, itens instalados não são reconhecidos pelo nome e os perfis dependem só das palavras.
- Biblioteca e perfis não sincronizam entre computadores.
