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

/**
 * The words that, in a name (env key, header, option, address parameter), say its value is a secret. Kept for the
 * public API; the check itself is `isSecretName`, which also needs the word to end there.
 */
export const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD/i

/**
 * The name says its value is a secret: one of the words (KEY, TOKEN, SECRET, PASSWORD by default) ends there, at the
 * end of the name, before a non-letter (`API_KEY`, `api-key`, `apikey`, `TOKEN_2`) or before a capital letter after a
 * lower-case word (`apiKeyValue`). A word inside another word is not one: `MAX_TOKENS`, `TOKENIZERS_PARALLELISM`,
 * `keyring-backend`, `KEYBOARD`.
 */
export function isSecretName(name: string, words: readonly string[] = ['key', 'token', 'secret', 'password']): boolean {
  const re = new RegExp(words.join('|'), 'gi')
  for (const m of String(name).matchAll(re)) {
    const next = name[m.index! + m[0].length]
    if (next === undefined || !/[a-z]/i.test(next)) return true
    if (/[a-z]/.test(m[0].at(-1)!) && /[A-Z]/.test(next)) return true
  }
  return false
}

/** Only a number or a yes/no word (`4096`, `true`, `off`): not a secret, whatever the name says. */
export const isPlainSetting = (v: string): boolean => /^\s*(?:[-+]?\d+(?:\.\d+)?|true|false|yes|no|on|off)\s*$/i.test(v)

/** The mask that takes a secret's place in every text shown. */
export const MASK = '***'

/** The text has a value in a known key format. */
export const hasKeyFormat = (s: unknown): boolean => typeof s === 'string' && KEY_FORMATS.some((r) => r.test(s))

/** The value refers to a variable (`${...}`, or `$NAME` alone): the secret is not written there. */
export const isVariableReference = (v: unknown): boolean => typeof v === 'string' && (/\$\{[^}]+\}/.test(v) || /^\$[A-Za-z_]\w*$/.test(v.trim()))

/** A header whose value is a credential even without a secret word in its name. */
const CREDENTIAL_HEADER = /^(authorization|proxy-authorization|cookie)$/i

/**
 * An `env` or `headers` entry with a secret in plain text: a name that says secret (`isSecretName`) or an Authorization
 * header, with a value that is not empty, has no variable reference and is not only a number or a yes/no word; or any
 * value in a known key format.
 */
export function isPlainSecretEntry(name: string, value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim() || isVariableReference(value)) return false
  if (hasKeyFormat(value)) return true
  return !isPlainSetting(value) && (isSecretName(name) || CREDENTIAL_HEADER.test(name))
}

const OPTION_WORDS = ['key', 'token', 'secret', 'password', 'passwd', 'pwd']
const SECRET_WORD = '[\\w.-]*(?:key|token|secret|password|passwd|pwd)[\\w.-]*'
// An option's value never starts with `-` (that is the next option).
const VALUE = `("[^"]*"|'[^']*'|[^\\s"'&#-][^\\s"'&#]*)`
const unquote = (v: string) => v.replace(/^["']|["']$/g, '')

/** The masked text for a name and its value, or the text as it was when the name or the value is not a secret. */
function maskValue(whole: string, head: string, name: string, value: string, words?: readonly string[]): string {
  const v = unquote(value)
  if (!isSecretName(name, words) || isVariableReference(v) || isPlainSetting(v)) return whole
  return `${head}${MASK}`
}

/**
 * The text with every secret it shows replaced by `***`: values in a known key format, the value of an option or an
 * assignment whose name says secret (`--api-key=...`, `--token ...`, `API_KEY=...`, see `isSecretName`), the credential
 * after `Bearer` or `Basic`, the user and password of an address and an address parameter whose name says secret. A
 * variable reference (`${TOKEN}`, `$TOKEN`) stays: it is not the secret; so does a value that is only a number or a
 * yes/no word (`--max-tokens 4096`).
 */
export function maskSecrets(text: string): string {
  let s = String(text ?? '')
  for (const r of KEY_FORMATS) s = s.replace(new RegExp(r.source, 'g'), MASK)
  // Address credentials and parameters.
  s = s.replace(/([a-z][\w+.-]*:\/\/)[^\s/@"']+@/gi, `$1${MASK}@`)
  s = s.replace(new RegExp(`([?&](${SECRET_WORD})=)([^&#\\s"']+)`, 'gi'), (w, head: string, name: string, v: string) => maskValue(w, head, name, v, OPTION_WORDS))
  // Options and assignments.
  s = s.replace(new RegExp(`(--?(${SECRET_WORD})(?:=|\\s+))${VALUE}`, 'gi'), (w, head: string, name: string, v: string) => maskValue(w, head, name, v, OPTION_WORDS))
  s = s.replace(new RegExp(`(\\b((?:[A-Za-z_]\\w*)?(?:KEY|TOKEN|SECRET|PASSWORD)\\w*)\\s*[=:]\\s*)${VALUE}`, 'gi'), (w, head: string, name: string, v: string) => maskValue(w, head, name, v))
  s = s.replace(/\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{8,})/g, (w, head: string, v: string) => (isVariableReference(v) ? w : `${head} ${MASK}`))
  return s
}
