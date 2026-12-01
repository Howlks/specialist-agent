// The package version, read from package.json (in the npm package, next to dist/; in the source, at the root).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { t } from '../core/texts.ts'
import { CLI } from './ui.ts'

const HERE = dirname(fileURLToPath(import.meta.url))

function readPackage(): { version?: string } | null {
  for (const file of [join(HERE, '..', 'package.json'), join(HERE, '..', '..', 'package.json')]) {
    try {
      if (!existsSync(file)) continue
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string }
      if (pkg.name === CLI) return pkg
    } catch {
      // unreadable package.json: try the next one
    }
  }
  return null
}

/** The package version as "v1.0.0", or a development text if package.json is not found. */
export function readVersion(): string {
  const v = readPackage()?.version
  return v && /^\d+\.\d+\.\d+/.test(v) ? 'v' + v : t().devVersion
}
