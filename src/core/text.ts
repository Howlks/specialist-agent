// Text helpers used by the search: no accents, lower case and plain spaces.

export const noAccents = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')

export const norm = (s: unknown): string => noAccents(s).toLowerCase().replace(/\s+/g, ' ').trim()
