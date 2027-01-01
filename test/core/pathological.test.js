'use strict'

const { describe, it } = require('node:test')
const assert = require('assert')
const yaml = require('js-yaml')

function assertYamlException (fn, pattern) {
  try {
    fn()
  } catch (error) {
    assert(
      error instanceof yaml.YAMLException,
      `expected YAMLException, got ${error.name}`
    )
    if (pattern) assert.match(error.message, pattern)
    return
  }

  assert.fail('expected YAMLException')
}

function createMergeChain (count) {
  const lines = ['a0: &a0 { k0: 0 }']

  for (let i = 1; i < count; i++) {
    lines.push(`a${i}: &a${i} { <<: *a${i - 1}, k${i}: ${i} }`)
  }

  lines.push(`b: *a${count - 1}`)
  return `${lines.join('\n')}\n`
}

describe('Pathological tests', function () {
  describe('Deep nesting', function () {
    it('throws YAMLException on deep array nesting (not stack overflow error)', function () {
      assertYamlException(function () { yaml.load('['.repeat(100000)) },
        /nesting exceeded maxDepth/)
    })

    it('throws YAMLException on deep object nesting (not stack overflow error)', function () {
      assertYamlException(function () { yaml.load('{a: '.repeat(100000)) },
        /nesting exceeded maxDepth/)
    })

    it('limits depth while looking for duplicate references before dumping', function () {
      let data = []
      for (let i = 0; i < 10000; i++) data = [data]
      assertYamlException(() => yaml.dump(data), /nesting exceeded maxDepth \(100\)/)
    })
  })

  describe('Dump limits', function () {
    it('counts collections even without indentation or reference tracking', function () {
      const data = [{ a: [] }]
      const options = { flowLevel: 0, noRefs: true, maxDepth: 3 }
      assert.strictEqual(yaml.dump(data, options), '[{a: []}]\n')
      options.maxDepth = 2
      assertYamlException(() => yaml.dump(data, options), /nesting exceeded maxDepth \(2\)/)
    })

    it('checks depth when sorting moves an anchor deeper', function () {
      const shared = ['x']
      const data = { b: shared, a: [shared] }
      assert.strictEqual(yaml.dump(data, { maxDepth: 2 }), 'b: &ref_0\n  - x\na:\n  - *ref_0\n')
      assertYamlException(() => yaml.dump(data, { maxDepth: 2, sortKeys: true }), /maxDepth/)
    })

    it('counts the final newline and excludes skipped pairs', function () {
      const data = { a: { ignored: undefined } }
      assert.strictEqual(yaml.dump(data, { indent: 8, maxOutputLength: 6 }), 'a: {}\n')
      assertYamlException(() => yaml.dump(data, { maxOutputLength: 5 }), /output exceeded maxOutputLength \(5\)/)
    })

    it('stops expanding aliased multiline strings as soon as the output exceeds the limit', function () {
      const data = yaml.load('[&s "a\\nb", *s, *s]')
      assert.strictEqual(yaml.dump(data, { maxOutputLength: 39 }).length, 39)
      assertYamlException(() => yaml.dump(data, {
        maxOutputLength: 20,
        replacer (key, value) {
          if (key === '2') assert.fail('should have stopped after the second item')
          return value
        }
      }), /maxOutputLength/)
    })
  })

  describe('Sparse numeric keys', function () {
    it('loads mappings without quadratic storage conversions', function () {
      // Jump ahead, then fill backwards. On V8 each group used to switch
      // the entire mapping to dictionary storage and back to an array.
      const lines = []
      for (let group = 1; group <= 800; group++) {
        for (let i = 0; i < 128; i++) lines.push(`${group * 1100 - i}: a`)
      }

      const input = lines.join('\n')
      const start = performance.now()
      assert.strictEqual(Object.keys(yaml.load(input)).length, lines.length)
      assert.ok(performance.now() - start < 5000)
    })

    it('loads numeric anchors without quadratic storage conversions', function () {
      // The anchored first key puts all anchors into a transaction too.
      const items = []
      for (let group = 1; group <= 400; group++) {
        for (let i = 0; i < 128; i++) items.push(`&${group * 1100 - i} [a]`)
      }

      const input = `&x first: 1\nsecond: [${items.join()}]`
      const start = performance.now()
      assert.strictEqual(yaml.load(input).second.length, items.length)
      assert.ok(performance.now() - start < 5000)
    })

    it('merges numeric keys without quadratic storage conversions', function () {
      const lines = []
      for (let group = 1; group <= 300; group++) {
        for (let i = 0; i < 128; i++) lines.push(`<<: {${group * 1100 - i}: a}`)
      }

      const input = lines.join('\n')
      const start = performance.now()
      const result = yaml.load(input, { maxTotalMergeKeys: -1 })
      assert.strictEqual(Object.keys(result).length, lines.length)
      assert.ok(performance.now() - start < 5000)
    })
  })

  describe('Merge aliases', function () {
    it('throws YAMLException when merge chain exceeds maxTotalMergeKeys', function () {
      assertYamlException(function () {
        yaml.load(createMergeChain(100000))
      }, /merge keys exceeded maxTotalMergeKeys/)
    })
  })

  describe('Sequence key aliases', function () {
    it('loads a sequence key with large string alias fan-out without expanding it', function () {
      // Unbounded stringification would create a key with over 10 billion characters.
      const source = `scalar: &s ${'x'.repeat(100000)}\n` +
        `? [${Array(100000).fill('*s').join(', ')}]\n: value\n`

      assert.doesNotThrow(function () { yaml.load(source) })
    })
  })
})
