// O idioma dos textos do terminal e do conector MCP: português ou inglês.
export type Idioma = 'pt' | 'en'

/**
 * SPECIALIST_LANG=pt|en vence tudo. Sem ela, vale a primeira variável de local preenchida (LC_ALL, LC_MESSAGES, LANG,
 * nessa ordem): português se começa com "pt". Sem nenhuma, vale o local do Intl. Em qualquer outro caso, inglês.
 */
export function idioma(env: Record<string, string | undefined> = process.env): Idioma {
  const forcado = String(env.SPECIALIST_LANG || '').trim().toLowerCase()
  if (forcado === 'pt' || forcado === 'en') return forcado
  const local = [env.LC_ALL, env.LC_MESSAGES, env.LANG].find((v) => v && v.trim())
  if (local) return /^pt/i.test(local.trim()) ? 'pt' : 'en'
  try {
    return /^pt/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'pt' : 'en'
  } catch {
    return 'en'
  }
}
