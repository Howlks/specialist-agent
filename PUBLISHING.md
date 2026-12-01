# Publishing

The package is published to npm as `specialist-context`. The npm name `specialist-agent` belongs to the manager's CLI: never publish this repository under it.

Releases go through the `Publish` workflow (`.github/workflows/publish.yml`), by npm trusted publishing: GitHub Actions proves who it is to npm with a short-lived OIDC token, so no npm token is stored anywhere. While the repository is public, npm also attaches a provenance statement that links the package to the commit and the workflow run that built it.

npm can only configure a trusted publisher for a package that already exists. So the first publish of the name is done once, by hand, by the owner; every release after it goes through the workflow.

## 1. The first publish (once, by the owner)

On your own computer, with Node.js 24 and an npm account that has two-factor authentication:

```bash
git switch main
git pull
npm ci
npm run typecheck
npm test
npm run build          # builds dist/specialist-context.mjs and dist/lib
npm pack --dry-run     # check the file list: dist, README.md, LICENSE, package.json
npm login
npm publish --access public
```

The version is the one in `package.json` (1.0.0). Then tag it: `git tag v1.0.0 && git push origin v1.0.0`.

## 2. Configure the trusted publisher (once)

On npmjs.com, open the `specialist-context` package, then Settings, Trusted Publisher, and choose GitHub Actions:

- Organization or user: `Howlks`
- Repository: `specialist-agent`
- Workflow filename: `publish.yml`
- Environment: leave empty

Then, in the same settings, set Publishing access to "Require two-factor authentication and disallow tokens": from now on only the workflow can publish.

## 3. Every release after that

1. Merge the changes to `main` (the `Validate` workflow must be green).
2. On GitHub, Actions, `Publish`, "Run workflow", and type the new version (for example `1.0.1`).
3. The workflow checks the version is new, runs the typecheck and the tests, sets the version (not committed), builds, publishes and pushes the tag `v<version>`.

Provenance needs the repository to be public: npm refuses `--provenance` for a private source repository. The workflow reads the repository's visibility on each run and passes `--provenance` only when it is public, so releases go through the workflow either way; while the repository is private they are published by trusted publishing without a provenance statement.

## Who depends on it

The manager (`Howlks/specialist-gerenciador`) depends on `specialist-context` for its controller. After a release that changes the library API or the files in `~/.specialist-agent`, update the manager's dependency in the same week, and keep the shared file format described in `docs/areas/controller.md`.
