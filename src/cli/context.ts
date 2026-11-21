// A versão do pacote, lida do package.json (no pacote do npm, ao lado de dist/; no código, na raiz).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { t } from '../core/textos.ts'

const HERE = dirname(fileURLToPath(import.meta.url))

function lerPacote(): { version?: string } | null {
  for (const file of [join(HERE, '..', 'package.json'), join(HERE, '..', '..', 'package.json')]) {
    try {
      if (!existsSync(file)) continue
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string }
      if (pkg.name === 'specialist-agent') return pkg
    } catch {
      // package.json ilegível: tenta o próximo
    }
  }
  return null
}

/** A versão do pacote como "v4.0.0", ou um texto de desenvolvimento se não achar o package.json. */
export function readVersion(): string {
  const v = lerPacote()?.version
  return v && /^\d+\.\d+\.\d+/.test(v) ? 'v' + v : t().versaoDev
}
