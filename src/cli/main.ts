#!/usr/bin/env node
// The terminal's entry point.
export {}

const major = Number(process.versions.node.split('.')[0])
if (major < 20) {
  console.error((await import('../core/texts.ts')).t().oldNode)
  process.exit(1)
}

const { run } = await import('./run.ts')
const { t } = await import('../core/texts.ts')

try {
  process.exitCode = (await run(process.argv.slice(2))) ?? 0
} catch (err) {
  console.error(`  ${t().somethingWrong(err instanceof Error ? err.message : String(err))}`)
  process.exitCode = 1
}
