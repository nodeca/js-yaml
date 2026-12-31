import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dump, load, CORE_SCHEMA, legacyMapTag, YAMLException, YAML11_SCHEMA } from 'js-yaml'

function assertYamlException (fn, pattern) {
  try {
    fn()
  } catch (error) {
    if (!(error instanceof YAMLException)) {
      throw new Error(`expected YAMLException, got ${error.name}`)
    }
    if (pattern && !pattern.test(error.message)) {
      throw new Error(`expected ${error.message} to match ${pattern}`)
    }
    return
  }

  throw new Error('expected YAMLException')
}

function createMergeChain (count) {
  const lines = ['a0: &a0 { k0: 0 }']

  for (let i = 1; i < count; i++) {
    lines.push(`a${i}: &a${i} { <<: *a${i - 1}, k${i}: ${i} }`)
  }

  lines.push(`b: *a${count - 1}`)
  return `${lines.join('\n')}\n`
}

describe('Pathological tests', () => {
  describe('Deep nesting', () => {
    it('throws YAMLException on deep array nesting (not stack overflow error)', () => {
      const start = performance.now()
      assertYamlException(() => { load('['.repeat(100000)) },
        /nesting exceeded maxDepth/)
      assert.ok(performance.now() - start < 5000)
    })

    it('throws YAMLException on deep object nesting (not stack overflow error)', () => {
      const start = performance.now()
      assertYamlException(() => { load('{a: '.repeat(100000)) },
        /nesting exceeded maxDepth/)
      assert.ok(performance.now() - start < 5000)
    })

    it('dumps nested data without repeatedly flattening the output string', () => {
      const start = performance.now()

      // Reading the first character after concatenation forced V8
      // to flatten the entire output string at every nesting level.
      const sequences = [Array(10000).fill(0)]
      for (let i = 0; i < 500; i++) sequences.push([sequences[i]])

      const output = dump(sequences.reverse(), { maxDepth: Infinity })
      assert.equal(output.match(/^- \*/gm)?.length, 500)
      assert.ok(performance.now() - start < 5000)
    })

    it('throws YAMLException when aliased strings expand into huge output', () => {
      const text = 'a\\n'.repeat(1700)
      const aliases = Array(1500).fill('*s').join()
      const data = load(`s: &s "${text}"\nl: ${'['.repeat(90)}${aliases}${']'.repeat(90)}`)

      assertYamlException(() => { dump(data) }, /output exceeded maxOutputLength/)
    })
  })

  describe('Flow collection pairs', () => {
    it('throws YAMLException on nested flow pairs without reparsing keys exponentially', () => {
      const start = performance.now()
      assertYamlException(() => {
        load('[ '.repeat(40) + '1' + ' ]: 0'.repeat(40))
      }, /object-based map does not support complex keys/)
      assert.ok(performance.now() - start < 5000)
    })
  })

  describe('Sparse numeric keys', () => {
    it('loads plain and legacy mappings without quadratic storage conversions', () => {
      const start = performance.now()

      // Jump ahead, then fill backwards. On V8 each group used to switch
      // the entire mapping to dictionary storage and back to an array.
      const lines = []
      for (let group = 1; group <= 800; group++) {
        for (let i = 0; i < 128; i++) lines.push(`${group * 1100 - i}: a`)
      }

      const input = lines.join('\n')
      const schema = CORE_SCHEMA.withTags(legacyMapTag)
      assert.equal(Object.keys(load(input)).length, lines.length)
      assert.equal(Object.keys(load(input, { schema })).length, lines.length)
      assert.ok(performance.now() - start < 5000)
    })
  })

  describe('Merge aliases', () => {
    it('throws YAMLException when merge chain exceeds maxTotalMergeKeys', () => {
      const start = performance.now()
      assertYamlException(() => {
        load(createMergeChain(100000), { schema: YAML11_SCHEMA })
      }, /merge keys exceeded maxTotalMergeKeys/)
      assert.ok(performance.now() - start < 5000)
    })

    // Not relevant after limiting the merge sequence length, but kept for history.
    /* it('counts empty merge sources against maxTotalMergeKeys', () => {
      const n = 100000
      const src = 'arr: &arr [' + '{},'.repeat(n).slice(0, -1) + ']\n' +
        'targets:\n' + '  - <<: *arr\n'.repeat(n)
      assertYamlException(() => {
        load(src, { schema: YAML11_SCHEMA })
      }, /merge keys exceeded maxTotalMergeKeys/)
    }) */
  })
})
