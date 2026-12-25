// Editing JSON text in place: where each value sits in the text, taking one array item or one object member out
// without touching the rest of the file, and the difference between two texts (to give a file back byte for byte).
// Pure: also runs in a browser.

export type JsonNode =
  | { kind: 'object'; start: number; end: number; members: { key: string; start: number; node: JsonNode }[] }
  | { kind: 'array'; start: number; end: number; items: JsonNode[] }
  | { kind: 'value'; start: number; end: number }

/** Where each value of the JSON text sits (`end` is exclusive). Throws on text JSON.parse would refuse. */
export function jsonSpans(text: string): JsonNode {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const ws = () => {
    while (i < text.length && /[ \t\r\n]/.test(text[i]!)) i++
  }
  const fail = (): never => {
    throw new SyntaxError(`Unexpected JSON at position ${i}`)
  }
  const string = (): string => {
    const start = i
    if (text[i] !== '"') fail()
    i++
    while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
    if (i >= text.length) fail()
    i++
    return JSON.parse(text.slice(start, i)) as string
  }
  const value = (): JsonNode => {
    ws()
    const start = i
    const c = text[i]
    if (c === '{') {
      i++
      const members: { key: string; start: number; node: JsonNode }[] = []
      ws()
      if (text[i] === '}') return { kind: 'object', start, end: ++i, members }
      for (;;) {
        ws()
        const keyStart = i
        const key = string()
        ws()
        if (text[i] !== ':') fail()
        i++
        members.push({ key, start: keyStart, node: value() })
        ws()
        if (text[i] === ',') i++
        else if (text[i] === '}') return { kind: 'object', start, end: ++i, members }
        else fail()
      }
    }
    if (c === '[') {
      i++
      const items: JsonNode[] = []
      ws()
      if (text[i] === ']') return { kind: 'array', start, end: ++i, items }
      for (;;) {
        items.push(value())
        ws()
        if (text[i] === ',') i++
        else if (text[i] === ']') return { kind: 'array', start, end: ++i, items }
        else fail()
      }
    }
    if (c === '"') {
      string()
      return { kind: 'value', start, end: i }
    }
    const m = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 400))
    if (!m) fail()
    i += m![0].length
    return { kind: 'value', start, end: i }
  }
  const root = value()
  ws()
  if (i !== text.length) fail()
  return root
}

/** The node at a path of keys and indexes, or null. */
export function nodeAt(root: JsonNode, path: readonly (string | number)[]): JsonNode | null {
  let n: JsonNode | null = root
  for (const k of path) {
    if (!n) return null
    if (n.kind === 'object') n = [...n.members].reverse().find((m) => m.key === k)?.node || null
    else if (n.kind === 'array' && typeof k === 'number') n = n.items[k] || null
    else return null
  }
  return n
}

/**
 * The text without the array item or object member `index` of the container: the item with the comma and the line
 * break that separate it from the next one (or from the previous one, when it is the last). The only item leaves `[]`
 * or `{}`. Everything else stays byte for byte.
 */
export function withoutChild(text: string, container: JsonNode, index: number): string {
  if (container.kind === 'value') throw new Error('not a container')
  const spans = container.kind === 'array' ? container.items.map((n) => ({ start: n.start, end: n.end })) : container.members.map((m) => ({ start: m.start, end: m.node.end }))
  const n = spans.length
  if (index < 0 || index >= n) throw new Error('no such child')
  let from: number
  let to: number
  if (n === 1) {
    from = container.start + 1
    to = container.end - 1
  } else if (index < n - 1) {
    from = spans[index]!.start
    to = spans[index + 1]!.start
  } else {
    from = spans[index - 1]!.end
    to = spans[index]!.end
  }
  return text.slice(0, from) + text.slice(to)
}

/** What changed from `before` to `after`: the common start, the common end and the text of `before` in between. */
export interface TextChange {
  /** Characters both texts share at the start. */
  start: number
  /** Characters both texts share at the end (not overlapping the start). */
  end: number
  /** The part of `before` between them. */
  removed: string
}

export function textChange(before: string, after: string): TextChange {
  let start = 0
  const max = Math.min(before.length, after.length)
  while (start < max && before[start] === after[start]) start++
  let end = 0
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return { start, end, removed: before.slice(start, before.length - end) }
}

/** `before` again, from `after` and the change between them; null when `after` is too short for it. */
export function undoTextChange(after: string, change: TextChange): string | null {
  if (change.start + change.end > after.length) return null
  return after.slice(0, change.start) + change.removed + after.slice(after.length - change.end)
}

// --- JSON with comments (JSONC): reading it, and changing one member with the rest of the file byte for byte

/**
 * The text as plain JSON: comments (line and block ones) and trailing commas become spaces. The length and the line breaks
 * stay the same, so a position in the result is the same position in the text.
 */
export function plainJson(text: string): string {
  const out = text.split('')
  let comma = -1
  for (let i = 0; i < text.length; ) {
    const c = text[i]!
    if (c === '"') {
      i++
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      i++
      comma = -1
    } else if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const block = text[i + 1] === '*'
      const close = block ? text.indexOf('*/', i + 2) : -1
      if (block && close < 0) throw new SyntaxError(`Unclosed comment in JSON at position ${i}`)
      let end = block ? close + 2 : i
      if (!block) while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++
      for (; i < end; i++) if (text[i] !== '\n' && text[i] !== '\r') out[i] = ' '
    } else {
      if (c === ',') comma = i
      else if (c === '}' || c === ']') {
        // A comma with only spaces and comments before the closing bracket; `{,}` stays an error.
        if (comma >= 0) {
          let before = comma - 1
          while (before >= 0 && /\s/.test(out[before]!)) before--
          if (before >= 0 && !'[{,:'.includes(out[before]!)) out[comma] = ' '
        }
        comma = -1
      } else if (!/\s/.test(c)) comma = -1
      i++
    }
  }
  return out.join('')
}

/** The value of a JSON text that may have comments and trailing commas. Throws on anything else JSON.parse refuses. */
export function parseJsonc(text: string): unknown {
  const s = text.replace(/^\uFEFF/, '')
  try {
    return JSON.parse(s)
  } catch (e) {
    let plain: string
    try {
      plain = plainJson(s)
    } catch {
      throw e
    }
    return JSON.parse(plain)
  }
}

type JsonObject = Extract<JsonNode, { kind: 'object' }>
const isSpace = (c: string | undefined) => c === ' ' || c === '\t'

/** How a JSON text is laid out: the line break, one level of indentation and whether everything is on one line. */
function layoutOf(text: string) {
  return {
    eol: text.includes('\r\n') ? '\r\n' : '\n',
    unit: /\n([ \t]+)\S/.exec(text)?.[1] || '  ',
    oneLine: !/\n/.test(text.replace(/\r?\n$/, '')),
  }
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1
/** The indentation of the line `at` is on. */
const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(lineStart(text, at), at))![0]
/** Only spaces come before `at` on its line. */
const firstOnLine = (text: string, at: number) => /^[ \t]*$/.test(text.slice(lineStart(text, at), at))

/** The JSON of `value` for a member on a line indented by `indent`. */
function formatted(value: unknown, layout: ReturnType<typeof layoutOf>, indent: string): string {
  if (layout.oneLine) return JSON.stringify(value)
  return JSON.stringify(value, null, layout.unit).replace(/\n/g, layout.eol + indent)
}

/** The text of the member (value only) at `path`, as written, comments inside it included; null when it is not there. */
export function memberText(text: string, path: readonly string[]): string | null {
  const node = nodeAt(jsonSpans(plainJson(text)), path)
  return node && text.slice(node.start, node.end)
}

export interface SetMemberOptions {
  /** The value as it was written (see `memberText`): it goes in as is, instead of being formatted. */
  raw?: string | null
  /** The order the keys of the parent had: a new member goes to its place in it, and keys not in it stay after. */
  order?: readonly string[]
}

/**
 * The text with `value` at `path`. An existing member has only its value replaced; a new one is inserted (with the
 * parents that are missing), laid out like its neighbors. Everything else stays byte for byte, comments included.
 */
export function setMember(text: string, path: readonly string[], value: unknown, { raw = null, order }: SetMemberOptions = {}): string {
  const plain = plainJson(text)
  const layout = layoutOf(text)
  let node: JsonNode = jsonSpans(plain)
  if (node.kind !== 'object' || !path.length) throw new Error('not an object')
  const nest = (from: number) => path.slice(from).reduceRight<unknown>((v, k) => Object.fromEntries([[k, v]]), value)
  for (let i = 0; i < path.length; i++) {
    const parent = node as JsonObject
    const member = [...parent.members].reverse().find((m) => m.key === path[i])
    const last = i === path.length - 1
    if (!member) return insertMember(text, plain, parent, path[i]!, last && raw !== null ? { raw } : { value: nest(i + 1) }, layout, last ? order : undefined)
    if (last || member.node.kind !== 'object') {
      const indent = indentAt(text, member.start)
      return text.slice(0, member.node.start) + (last && raw !== null ? raw : formatted(nest(i + 1), layout, indent)) + text.slice(member.node.end)
    }
    node = member.node
  }
  return text
}

/** The member the new one goes before, by the previous order of the keys; -1: at the end. */
function placeOf(members: readonly { key: string }[], key: string, order?: readonly string[]): number {
  const at = order ? order.indexOf(key) : -1
  if (at < 0) return -1
  const later = members.findIndex((m) => order!.indexOf(m.key) > at)
  if (later >= 0) return later
  let before = -1
  members.forEach((m, i) => {
    if (order!.includes(m.key)) before = i
  })
  return before + 1 < members.length ? before + 1 : -1
}

function insertMember(text: string, plain: string, parent: JsonObject, key: string, what: { raw: string } | { value: unknown }, layout: ReturnType<typeof layoutOf>, order?: readonly string[]): string {
  const { members } = parent
  const sample = members[0]
  // "key":value or "key": value, like the neighbors.
  const colon = sample ? plain.slice(plain.indexOf('"', sample.start) + JSON.stringify(sample.key).length, sample.node.start) : ''
  const separator = /^\s*:[ \t]*$/.test(colon) ? colon : layout.oneLine && !/": /.test(plain) ? ':' : ': '
  const member = (indent: string) => JSON.stringify(key) + separator + ('raw' in what ? what.raw : formatted(what.value, layout, indent))
  const put = (at: number, s: string, base = text) => base.slice(0, at) + s + base.slice(at)

  if (!sample) {
    const inner = text.slice(parent.start + 1, parent.end - 1)
    const pad = /^[ \t]+$/.test(inner) ? ' ' : ''
    if (layout.oneLine || pad) return text.slice(0, parent.start + 1) + pad + member(indentAt(text, parent.start)) + pad + text.slice(parent.end - 1)
    const outer = indentAt(text, parent.start)
    const indent = outer + layout.unit
    // Comments inside an empty object stay, above the new member.
    const kept = inner.replace(/\s+$/, '')
    return text.slice(0, parent.start + 1) + kept + layout.eol + indent + member(indent) + layout.eol + outer + text.slice(parent.end - 1)
  }

  const place = placeOf(members, key, order)
  if (place >= 0) {
    const next = members[place]!
    const indent = indentAt(text, next.start)
    const gap = firstOnLine(text, next.start) ? layout.eol + indent : betweenOnLine(plain, members)
    return put(next.start, member(indent) + ',' + gap)
  }

  const last = members[members.length - 1]!
  // A line break after it too: the text there may end in a // comment.
  const ownLine = firstOnLine(text, last.start) || text.slice(last.node.end, parent.end - 1).includes('\n')
  const indent = indentAt(text, last.start)
  // A trailing comma after the last member is already the separator; the new last member keeps the style.
  const trailing = /^\s*,/.test(withoutComments(text, plain, last.node.end, parent.end - 1))
  const end = parent.start + 1 + text.slice(parent.start + 1, parent.end - 1).replace(/\s+$/, '').length
  const withNew = put(end, (ownLine ? layout.eol + indent : trailing ? ' ' : betweenOnLine(plain, members)) + member(indent) + (trailing ? ',' : ''))
  return trailing ? withNew : put(last.node.end, ',', withNew)
}

/** The spaces between two members on the same line; without two, one space when the file writes `": "`. */
function betweenOnLine(plain: string, members: JsonObject['members']): string {
  if (members.length > 1) {
    const m = /^\s*,([ \t]*)$/.exec(plain.slice(members[0]!.node.end, members[1]!.start))
    if (m) return m[1]!
  }
  return /": /.test(plain) ? ' ' : ''
}

/** The text from `from` to `to` with the comments blanked and the trailing commas kept. */
function withoutComments(text: string, plain: string, from: number, to: number): string {
  let out = ''
  let inComment: '' | '//' | '/*' = ''
  for (let i = from; i < to; i++) {
    const c = text[i]!
    if (inComment === '//') {
      if (c === '\n') inComment = ''
    } else if (inComment === '/*') {
      if (c === '*' && text[i + 1] === '/') {
        inComment = ''
        i++
        out += '  '
        continue
      }
    } else if (c === '/' && plain[i] === ' ') inComment = text[i + 1] === '*' ? '/*' : '//'
    else {
      out += c
      continue
    }
    out += /\s/.test(c) ? c : ' '
  }
  return out
}

/**
 * The text without the member at `path` (every one, when the key repeats): the member, its comma and, when nothing
 * else is left on its lines, the lines. Comments around it stay. A member that is not there leaves the text the same.
 */
export function removeMember(text: string, path: readonly string[]): string {
  for (;;) {
    const plain = plainJson(text)
    const parent = nodeAt(jsonSpans(plain), path.slice(0, -1))
    if (parent?.kind !== 'object') return text
    const index = parent.members.findLastIndex((m) => m.key === path[path.length - 1])
    if (index < 0) return text
    text = withoutMember(text, plain, parent, index)
  }
}

/**
 * The text without item `index` of the array at `path`, the same way: the item, its comma and, when nothing else is left
 * on its lines, the lines. Comments around it stay. An array or an item that is not there leaves the text the same.
 */
export function removeItem(text: string, path: readonly string[], index: number): string {
  const plain = plainJson(text)
  const list = nodeAt(jsonSpans(plain), path)
  if (list?.kind !== 'array' || !list.items[index]) return text
  return withoutMember(text, plain, { start: list.start, end: list.end, members: list.items.map((node) => ({ start: node.start, node })) }, index)
}

/** An object, or an array read as one: each child with where it starts (its key, or itself) and its value. */
interface Children {
  start: number
  end: number
  members: readonly { start: number; node: JsonNode }[]
}

function withoutMember(text: string, plain: string, parent: Children, index: number): string {
  const { members } = parent
  const { start, node } = members[index]!
  const limit = members[index + 1]?.start ?? parent.end - 1
  const after = withoutComments(text, plain, node.end, limit).indexOf(',')
  const cuts: { from: number; to: number }[] = []
  if (after >= 0) {
    const comma = node.end + after
    // The comma right after the value goes with it; a comment between the two stays.
    if (/^\s*$/.test(text.slice(node.end, comma))) cuts.push(lines(text, start, comma + 1))
    else cuts.push({ from: comma, to: comma + 1 }, { from: start, to: node.end })
  } else {
    cuts.push(lines(text, start, node.end, true))
    // The last one, without a comma after it: the comma of the previous one goes.
    const previous = members[index - 1]
    if (previous) {
      const comma = previous.node.end + withoutComments(text, plain, previous.node.end, start).indexOf(',')
      cuts.push({ from: comma, to: Math.min(comma + 1, cuts[0]!.from) })
      if (cuts[0]!.from <= comma) cuts[0]!.from = comma + 1
    }
  }
  let out = text
  for (const c of cuts) out = out.slice(0, c.from) + out.slice(c.to)
  if (members.length > 1) return out
  // The only one went: {} or [] again, unless a comment is left inside. A padded { "a": 1 } keeps one space.
  const removed = cuts.reduce((n, c) => n + c.to - c.from, 0)
  const inner = out.slice(parent.start + 1, parent.end - 1 - removed)
  if (inner.trim()) return out
  const padded = /^[ \t]+$/.test(text.slice(parent.start + 1, start))
  return out.slice(0, parent.start + 1) + (padded ? ' ' : '') + out.slice(parent.end - 1 - removed)
}

/**
 * The span to cut for a member from `from` to `to` (its comma included): the whole lines when nothing else is on them;
 * otherwise the spaces after it, or, for the last one, the spaces before it.
 */
function lines(text: string, from: number, to: number, last = false): { from: number; to: number } {
  let end = to
  while (isSpace(text[end])) end++
  const lineEnd = text[end] === '\r' && text[end + 1] === '\n' ? end + 2 : text[end] === '\n' ? end + 1 : -1
  const begin = lineStart(text, from)
  if (lineEnd >= 0 && begin > 0 && firstOnLine(text, from)) {
    // From the line break before it, so that the line of the closing bracket stays as it is.
    if (last) return { from: text[begin - 2] === '\r' ? begin - 2 : begin - 1, to: lineEnd - (text[lineEnd - 2] === '\r' ? 2 : 1) }
    return { from: begin, to: lineEnd }
  }
  if (!last) return { from, to: lineEnd >= 0 ? to : end }
  let start = from
  while (isSpace(text[start - 1])) start--
  return { from: start, to }
}
