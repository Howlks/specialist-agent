// The language of the terminal and MCP connector texts: Portuguese or English.
export type Language = 'pt' | 'en'

/**
 * SPECIALIST_LANG=pt|en wins over everything. Without it, the first filled locale variable counts (LC_ALL,
 * LC_MESSAGES, LANG, in this order): Portuguese if it starts with "pt". With none, the Intl locale counts. In any
 * other case, English.
 */
export function language(env: Record<string, string | undefined> = process.env): Language {
  const forced = String(env.SPECIALIST_LANG || '').trim().toLowerCase()
  if (forced === 'pt' || forced === 'en') return forced
  const locale = [env.LC_ALL, env.LC_MESSAGES, env.LANG].find((v) => v && v.trim())
  if (locale) return /^pt/i.test(locale.trim()) ? 'pt' : 'en'
  try {
    return /^pt/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'pt' : 'en'
  } catch {
    return 'en'
  }
}
