// Ajudantes de texto usados na busca: sem acento, minúsculo e espaços normais.

export const noAccents = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')

export const norm = (s: unknown): string => noAccents(s).toLowerCase().replace(/\s+/g, ' ').trim()
