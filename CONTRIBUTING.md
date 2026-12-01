# Contributing

Thanks for wanting to help the Specialist Context controller. By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).

## Ways to help

| I want to... | Where |
|---|---|
| Report a bug | A GitHub issue with the version (`specialist-context version`), your system and the steps |
| Suggest a feature | A GitHub issue or discussion |
| Report a security flaw | **Never in a public issue.** See [SECURITY.md](SECURITY.md) |
| Change code or docs | A pull request (below) |

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.22 or newer (24 recommended). The map of the code is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and the behavior rules are in [docs/areas/controller.md](docs/areas/controller.md).

```bash
npm install
npm run cli -- context    # run the terminal from the source
npm test                  # run the tests
npm run typecheck         # check the types
npm run build             # build dist/specialist-context.mjs
```

Tests use a temporary fake home folder. They must never touch the real `~/.claude`, `~/.cursor`, `~/.codex` or `~/.specialist-agent`.

## Pull requests

- One change per pull request, with tests when you touch code.
- `npm test` and `npm run typecheck` must pass.
- Code, comments, docs and commits in English. Commits follow [Conventional Commits](https://www.conventionalcommits.org): `feat(profile): ...`, `fix(library): ...`, `docs: ...`.
- Sign your commits off with `git commit -s` ([Developer Certificate of Origin](https://developercertificate.org)).
- Dependencies use exact versions, published at least 7 days ago. GitHub Actions are pinned by commit.
- If you change a behavior rule, change `docs/areas/controller.md` in the same commit.
- Never send keys, passwords, tokens or `.env` files.

## License of contributions

By contributing, you agree your code is released under the [MIT](LICENSE) license.
