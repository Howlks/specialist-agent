#!/usr/bin/env node
// Gera o pacote do npm: dist/specialist-agent.mjs, o terminal e o conector MCP num arquivo só.
import { build } from 'esbuild'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(RAIZ, 'dist')

rmSync(DIST, { recursive: true, force: true })
mkdirSync(DIST, { recursive: true })

await build({
  entryPoints: { 'specialist-agent': join(RAIZ, 'src', 'cli', 'main.ts') },
  outdir: DIST,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
  logLevel: 'warning',
})

console.log('Pacote pronto em dist.')
