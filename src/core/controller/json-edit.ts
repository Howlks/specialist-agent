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
