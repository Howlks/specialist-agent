// Secrets in configuration text: the known key formats, the names that say a value is a secret, and the masking every
// text goes through before it is shown (hook commands, permission rules, the security report). Pure: also runs in a
// browser.

/** Known key formats: a value that matches is a secret wherever it is (argument, command, address). */
const KEY_FORMATS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{16,}/,
  /sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/,
  /(?:sk|rk|pk)_live_[A-Za-z0-9]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{30,}/,
  /glpat-[A-Za-z0-9_-]{20,}/,
  /xox[abposr]-[A-Za-z0-9-]{10,}/,
  /AKIA[0-9A-Z]{16}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /npm_[A-Za-z0-9]{36}/,
  /hf_[A-Za-z0-9]{30,}/,
  /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
]

/** A name (env key, header, option, address parameter) that says its value is a secret. */
export const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD/i

/** The mask that takes a secret's place in every text shown. */
export const MASK = '***'

/** The text has a value in a known key format. */
export const hasKeyFormat = (s: unknown): boolean => typeof s === 'string' && KEY_FORMATS.some((r) => r.test(s))

/** The value refers to a variable (`${...}`, or `$NAME` alone): the secret is not written there. */
export const isVariableReference = (v: unknown): boolean => typeof v === 'string' && (/\$\{[^}]+\}/.test(v) || /^\$[A-Za-z_]\w*$/.test(v.trim()))

/** A header whose value is a credential even without a secret word in its name. */
const CREDENTIAL_HEADER = /^(authorization|proxy-authorization|cookie)$/i

/**
 * An `env` or `headers` entry with a secret in plain text: a name with KEY, TOKEN, SECRET or PASSWORD (or an
 * Authorization header) and a value that is not empty and has no variable reference, or any value in a known key format.
 */
export function isPlainSecretEntry(name: string, value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim() || isVariableReference(value)) return false
  return SECRET_NAME.test(name) || CREDENTIAL_HEADER.test(name) || hasKeyFormat(value)
}

const SECRET_WORD = '[\\w.-]*(?:key|token|secret|password|passwd|pwd)[\\w.-]*'
const VALUE = `("[^"]*"|'[^']*'|[^\\s"'&#]+)`
const keepReference = (whole: string, head: string, value: string) => (isVariableReference(value.replace(/^["']|["']$/g, '')) ? whole : `${head}${MASK}`)

/**
 * The text with every secret it shows replaced by `***`: values in a known key format, the value of an option or an
 * assignment whose name says secret (`--api-key=...`, `--token ...`, `API_KEY=...`), the credential after `Bearer` or
 * `Basic`, the user and password of an address and an address parameter whose name says secret. A variable reference
 * (`${TOKEN}`, `$TOKEN`) stays: it is not the secret.
 */
export function maskSecrets(text: string): string {
  let s = String(text ?? '')
  for (const r of KEY_FORMATS) s = s.replace(new RegExp(r.source, 'g'), MASK)
  // Address credentials and parameters.
  s = s.replace(/([a-z][\w+.-]*:\/\/)[^\s/@"']+@/gi, `$1${MASK}@`)
  s = s.replace(new RegExp(`([?&]${SECRET_WORD}=)([^&#\\s"']+)`, 'gi'), (w, head: string, v: string) => keepReference(w, head, v))
  // Options and assignments.
  s = s.replace(new RegExp(`(--?${SECRET_WORD}(?:=|\\s+))${VALUE}`, 'gi'), (w, head: string, v: string) => (v.startsWith('-') ? w : keepReference(w, head, v)))
  s = s.replace(new RegExp(`(\\b[A-Za-z_]\\w*(?:KEY|TOKEN|SECRET|PASSWORD)\\w*\\s*[=:]\\s*)${VALUE}`, 'gi'), (w, head: string, v: string) => keepReference(w, head, v))
  s = s.replace(/\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{8,})/g, (w, head: string, v: string) => (isVariableReference(v) ? w : `${head} ${MASK}`))
  return s
}
