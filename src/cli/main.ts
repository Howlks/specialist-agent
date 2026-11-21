#!/usr/bin/env node
// Entrada do terminal do Specialist Agent.
export {}

const major = Number(process.versions.node.split('.')[0])
if (major < 20) {
  console.error((await import('../core/textos.ts')).t().nodeAntigo)
  process.exit(1)
}

const { run } = await import('./run.ts')
const { t } = await import('../core/textos.ts')

try {
  process.exitCode = (await run(process.argv.slice(2))) ?? 0
} catch (err) {
  console.error(`  ${t().algoDeuErrado(err instanceof Error ? err.message : String(err))}`)
  process.exitCode = 1
}
