import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EVENT_ID, getScalarValue, load, loadAll, parseEvents } from 'js-yaml'

describe('parser', () => {
  it('keeps an implicit null mapping value before a document marker', () => {
    const samples = [
      ['a:\n---\nx: 1\n', ['a', '', 'x', '1']],
      ['a:\n...\n', ['a', '']]
    ]

    for (const [source, expected] of samples) {
      const values = parseEvents(source, {})
        .filter(event => event.type === EVENT_ID.SCALAR)
        .map(event => getScalarValue(source, event))

      assert.deepEqual(values, expected)
    }

    assert.deepEqual(
      loadAll('a:\n---\nx: 1\n'),
      [{ a: null }, { x: 1 }]
    )
  })

  it('preserves leading spaces in a root block scalar with explicit indentation', () => {
    // YAML 1.2.2 uses a parent indent of -1 at root. yaml/PyYAML use 0 instead,
    // diverging from the spec. We may revisit this behavior for interoperability:
    // https://github.com/nodeca/js-yaml/issues/816
    assert.equal(load('|3-\n     a\n  b \n\n   c\n    d\n'), '   a\nb \n\n c\n  d')
  })

  it('ends a whitespace-only block scalar at a less indented line', () => {
    assert.deepEqual(load('a: |+\n   \nb: 1\n'), { a: '\n', b: 1 })
    assert.deepEqual(load('a:\n  b: |+\n      \n  c: 1\n'), { a: { b: '\n', c: 1 } })
    // Leading empty lines longer than the first content line are still an error
    assert.throws(() => load('a: |\n   \n b\n'), /bad indentation/)
  })

  it('rejects out-of-range Unicode escapes', () => {
    // The maximum Unicode code point is 0x10FFFF.
    assert.throws(() => parseEvents(String.raw`a: "\U00110000"`, {}), /expected a valid Unicode code point \(1:5\)/)
  })
})
