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
