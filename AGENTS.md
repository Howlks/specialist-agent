# Specialist Agent (controlador)

Controlador de contexto para IA: tira da conversa o que a tarefa não usa, aplica perfis, mede o custo em tokens e dá à IA um roteador e um conector MCP para carregar sob demanda. Atende Claude Code, Cursor e Codex. O mapa do código está em `docs/ARQUITETURA.md`; as regras que o código não deixa claras, em `docs/areas/controlador.md`.

## Regras

- Node 22.22 ou mais novo para desenvolver (o pacote publicado roda no Node 20+). `npm test` e `npm run typecheck` têm de passar antes do commit.
- Commits em inglês, no formato conventional commits, sem citar IA. Uma branch por trabalho, com PR; nunca push forçado na `main`.
- Dependência com versão exata, publicada há pelo menos 7 dias. Action fixada pelo commit.
- Nada muda na máquina da pessoa sem ela pedir. Arquivo de configuração de outra ferramenta nunca é regravado se não deu para ler. As ferramentas MCP nunca mudam o disco.
- Os testes usam pasta temporária (`test/core/casa-falsa.ts`): nunca toque em `~/.claude`, `~/.cursor`, `~/.codex` nem `~/.specialist-agent` reais.
- Mudou regra de comportamento, mude `docs/areas/controlador.md` no mesmo commit.
- Texto do terminal em português; código, nomes de pasta e commits em inglês ou como o arquivo já está.
- Não entra neste repositório: dado de negócio da empresa nem segredo de qualquer tipo.
