// Changing one member of a JSON file with comments: the rest of the file stays byte for byte.
import { describe, expect, it } from 'vitest'
import { memberText, parseJsonc, plainJson, removeMember, setMember } from '../../src/core/controller/json-edit.ts'

describe('parseJsonc', () => {
  it('accepts comments and trailing commas, also with // inside a text and a BOM', () => {
    expect(parseJsonc('\uFEFF{\n // a, }\n "u": "https://x/*y*/", /* b */ "l": [1, 2, /* c */ ],\n}')).toEqual({ u: 'https://x/*y*/', l: [1, 2] })
    expect(parseJsonc('{"q":"a\\"//b",}')).toEqual({ q: 'a"//b' })
  })
  it.each(['', '{,}', '[,]', '[1,,]', '{"a":,}', '{"a" 1}', '{ /* x }', '{ // x }', "{'a':1}", '{"a":1} x', '{"a":"x'])('refuses %s', (s) => expect(() => parseJsonc(s)).toThrow())
  it('keeps every position', () => {
    const s = '{ // é\r\n "a": 1, /* x\n y */ }'
    expect(plainJson(s)).toHaveLength(s.length)
    expect(plainJson(s).replace(/[^\r\n]/g, '')).toBe('\r\n\n')
  })
})

describe('removeMember and setMember', () => {
  const back = (text: string, key: string, order: string[]) => {
    const raw = memberText(text, ['s', key])
    const value = (parseJsonc(text) as any).s[key]
    const without = removeMember(text, ['s', key])
    expect(Object.keys((parseJsonc(without) as any).s)).toEqual(order.filter((k) => k !== key))
    return setMember(without, ['s', key], value, { raw, order })
  }
  it.each([
    ['two spaces', '{\n  "s": {\n    "a": { "x": 1 },\n    "b": {\n      "y": [1, 2]\n    },\n    "c": 3\n  },\n  "z": 1\n}\n'],
    ['tabs, CRLF and no final line break', '{\r\n\t"s": {\r\n\t\t"a": 1,\r\n\t\t"b": {\r\n\t\t\t"y": 1\r\n\t\t},\r\n\t\t"c": 3\r\n\t}\r\n}'],
    ['one line', '{"s":{"a":1,"b":{"y":1},"c":3}}'],
    ['one line with spaces', '{ "s": { "a": 1, "b": { "y": 1 }, "c": 3 } }\n'],
    ['members on one line of a longer file', '{\n  "s": { "a": 1, "b": 2, "c": 3 }\n}\n'],
    ['trailing commas', '{\n  "s": {\n    "a": 1,\n    "b": 2,\n    "c": 3,\n  },\n}\n'],
    ['comments', '{\n  // top\n  "s": {\n    // about a\n    "a": 1, // one\n    /* about b */\n    "b": 2,\n    // about c\n    "c": 3\n    // end\n  }\n}\n'],
  ])('%s: out and back is the same text', (name, text) => {
    for (const k of ['a', 'b', 'c']) {
      const again = back(text, k, ['a', 'b', 'c'])
      expect(parseJsonc(again)).toEqual(parseJsonc(text))
      // With comments, those after the member may end up before it; none is lost.
      if (name === 'comments') for (const c of ['// top', '// about a', '// one', '/* about b */', '// about c', '// end']) expect(again).toContain(c)
      else expect(again).toBe(text)
    }
  })

  it('the only member: {} and back', () => {
    for (const text of ['{\n  "s": {\n    "a": 1\n  }\n}\n', '{ "s": { "a": 1 } }', '{"s":{"a":1}}']) expect(back(text, 'a', ['a'])).toBe(text)
    expect(removeMember('{\n  "s": {\n    // kept\n    "a": 1\n  }\n}', ['s', 'a'])).toBe('{\n  "s": {\n    // kept\n  }\n}')
  })

  it('a // comment at the end does not swallow the new member', () => {
    expect(parseJsonc(setMember('{ "a": 1 // x\n}', ['b'], 2))).toEqual({ a: 1, b: 2 })
    expect(parseJsonc(setMember('{ // x\n}', ['b'], 2))).toEqual({ b: 2 })
    expect(setMember('{\n  "a": 1 // x\n}', ['b'], 2)).toBe('{\n  "a": 1, // x\n  "b": 2\n}')
  })

  it('creates the missing parents, replaces only the value and lays it out like the file', () => {
    expect(setMember('{\n    "k": 1\n}\n', ['mcp', 'servers', 'x'], { c: ['a'] })).toBe('{\n    "k": 1,\n    "mcp": {\n        "servers": {\n            "x": {\n                "c": [\n                    "a"\n                ]\n            }\n        }\n    }\n}\n')
    expect(setMember('{}', ['a', 'b'], 1)).toBe('{"a":{"b":1}}')
    expect(setMember('{ "a": true, /* c */ "b": 1 }', ['a'], false)).toBe('{ "a": false, /* c */ "b": 1 }')
    expect(setMember('{ "a": null }', ['a', 'b'], 1)).toBe('{ "a": {"b":1} }')
  })

  it('a repeated key goes whole, and a missing one changes nothing', () => {
    expect(removeMember('{"a":1,"b":2,"a":3}', ['a'])).toBe('{"b":2}')
    expect(removeMember('{"a":1}', ['x', 'y'])).toBe('{"a":1}')
  })

  it('a key written after the previous order stays after it', () => {
    expect(setMember('{"c":3,"new":4}', ['a'], 1, { order: ['a', 'c'] })).toBe('{"a":1,"c":3,"new":4}')
    expect(setMember('{"a":1,"new":4}', ['c'], 3, { order: ['a', 'c'] })).toBe('{"a":1,"c":3,"new":4}')
  })
})
