#!/usr/bin/env node
// Entrada do terminal do Specialist Agent.
export {}

const major = Number(process.versions.node.split('.')[0])
if (major < 20) {
  console.error('O specialist-agent precisa do Node.js 20 ou mais novo. Baixe em https://nodejs.org')
  process.exit(1)
}

const { run } = await import('./run.ts')

try {
  process.exitCode = (await run(process.argv.slice(2))) ?? 0
} catch (err) {
  console.error(`  Algo deu errado: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
}
