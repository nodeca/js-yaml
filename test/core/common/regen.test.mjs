import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { ReGen } from '../../../src/common/regen.ts'

function matchingChars (pattern, input) {
  return [...input].filter(char => pattern.test(char)).join('')
}

describe('ReGen', () => {
  it('merges overlapping and adjacent inclusive ranges into Unicode character classes', () => {
    const set = new ReGen(['d', 'f'], 'abcf', new ReGen(['e', 'g']))

    assert.deepEqual(set.anyOf(), /[\u{61}-\u{67}]/u)
    assert.deepEqual(set.anyExcept(), /[^\u{61}-\u{67}]/u)
  })

  it('keeps Unicode mode when adding flags', () => {
    const set = new ReGen('a')

    assert.equal(set.anyOf('gi').flags, 'giu')
    assert.equal(set.anyExcept('g').flags, 'gu')
  })

  it('accepts mixed arguments in add and sub without changing the operands', () => {
    const first = new ReGen('01')
    const last = new ReGen('89')
    const parts = [0x32, '34', ['5', '7'], last]
    const digits = '0123456789'
    const all = first.add(...parts)
    const rest = all.sub(...parts)

    assert.equal(matchingChars(first.anyOf(), digits), '01')
    assert.equal(matchingChars(last.anyOf(), digits), '89')
    assert.equal(matchingChars(all.anyOf(), digits), digits)
    assert.equal(matchingChars(rest.anyOf(), digits), '01')
  })

  it('splits ranges and subtracts across gaps', () => {
    const set = new ReGen(['0', '4'], ['6', '9']).sub('1', ['3', '7'])

    assert.equal(matchingChars(set.anyOf(), '0123456789'), '0289')
    assert.equal(matchingChars(new ReGen('cde').sub('ae').anyOf(), 'abcde'), 'cd')
  })

  it('accepts astral symbols as range endpoints', () => {
    const set = new ReGen(['😀', '😂'])

    assert.equal(matchingChars(set.anyOf(), '😀😁😂😃'), '😀😁😂')
  })

  it('treats metacharacters and astral symbols in strings as literal code points', () => {
    const chars = '^[]-\\😃'
    const set = new ReGen(chars)
    const input = chars + 'a😄\n'

    assert.equal(matchingChars(set.anyOf(), input), chars)
    assert.equal(matchingChars(set.anyExcept(), input), 'a😄\n')
  })

  it('handles empty sets and both ends of the Unicode range', () => {
    const all = new ReGen([0, 0x10FFFF])
    const input = '\0\u{10FFFF}'

    assert.equal(matchingChars(all.anyOf(), input), input)
    assert.equal(matchingChars(all.sub(all).anyOf(), input), '')
    assert.equal(matchingChars(new ReGen().anyExcept(), input), input)
  })

  it('rejects invalid code points, invalid endpoints and reversed ranges', () => {
    for (const part of [-1, 0x110000, 1.5, ['z', 'a'], ['', 'b'], ['a', 'bc']]) {
      assert.throws(() => new ReGen(part), RangeError)
    }
  })
})
