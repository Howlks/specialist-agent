#!/usr/bin/env node
// Builds the npm package: dist/specialist-context.mjs, the terminal and the MCP connector in a single file.
import { build } from 'esbuild'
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

console.log('Package ready in dist.')
