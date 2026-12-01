#!/usr/bin/env node
// Builds the npm package:
// - dist/specialist-context.mjs: the terminal and the MCP connector in a single file (esbuild);
// - dist/lib: the library API (src/index.ts) as ESM with TypeScript declarations (tsc, tsconfig.build.json).
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(ROOT, 'dist')

rmSync(DIST, { recursive: true, force: true })
mkdirSync(DIST, { recursive: true })

await build({
  entryPoints: { 'specialist-context': join(ROOT, 'src', 'cli', 'main.ts') },
  outdir: DIST,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
  logLevel: 'warning',
})

const tsc = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(ROOT, 'tsconfig.build.json')], { stdio: 'inherit' })
if (tsc.status !== 0) {
  console.error('The library build (tsc -p tsconfig.build.json) failed.')
  process.exit(tsc.status || 1)
}

console.log('Package ready in dist.')
