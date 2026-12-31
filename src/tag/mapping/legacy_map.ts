import { defineMappingTag } from '../../tag.ts'
import { isPlainObject } from '../../common/object.ts'

const MAX_SEQ_KEY_ITEMS = 20
const MAX_SEQ_KEY_LENGTH = 256

// Coerce a constructed key into the string identity a `{}` representation uses.
// Bound sequence key expansion through aliases. Returns null for a nested array
// element or a binary key, both of which can explode when stringified.
function normalizeKey (key: unknown): string | null {
  if (Array.isArray(key)) {
    let result = ''

    for (let index = 0; index < key.length; index++) {
      if (index === MAX_SEQ_KEY_ITEMS || result.length === MAX_SEQ_KEY_LENGTH) return result + '...'

      let item = key[index]
      if (Array.isArray(item)) return null

      if (index > 0) result += ','
      const remaining = MAX_SEQ_KEY_LENGTH - result.length

      if (item === null || item === undefined) {
        item = ''
      } else if (typeof item === 'object') {
        const cls = Object.prototype.toString.call(item)
        if (cls === '[object Object]') item = '[object Object]'
        else if (cls === '[object Uint8Array]') item = '[Binary]'
      }

      const part = String(item)
      if (part.length > remaining) return result + part.slice(0, remaining) + '...'
      result += part
    }

    return result
  }

  if (typeof key === 'object' && key !== null) {
    const cls = Object.prototype.toString.call(key)
    if (cls === '[object Object]') return '[object Object]'
    if (cls === '[object Uint8Array]') return null
  }

  return String(key)
}

/**
 * This implementation preserves v4-style key coercion, but truncates sequence
 * keys after 20 elements or 256 characters, appending `...` when truncated.
 * Binary keys are rejected; binary elements of sequence keys become `[Binary]`.
 * Its use is strongly discouraged. If complex or non-string keys are needed,
 * use {@link realMapTag} instead.
 *
 * @category Tags
 */
const legacyMapTag = defineMappingTag('tag:yaml.org,2002:map', {
  create: () => {
    // Force V8 dictionary mode to prevent quadratic time on sparse numeric
    // keys (see mapTag). Do this upfront because the ES5 backport cannot
    // rely on WeakSet.
    const container: Record<string, unknown> = {}
    Object.defineProperty(container, 0, { configurable: true })
    delete container[0]
    return container
  },
  identify: isPlainObject,
  // Dump side: wrap the plain object into the canonical `Map` form the writer
  // walks. Shallow — keys/values stay references to the originals.
  represent: (o: Record<string, unknown>) => {
    const map = new Map<string, unknown>()
    for (const key of Object.keys(o)) map.set(key, o[key])
    return map
  },
  addPair: (container, key, value) => {
    const normalizedKey = normalizeKey(key)
    if (normalizedKey === null) {
      return Array.isArray(key)
        ? 'nested arrays are not supported inside keys'
        : 'binary keys are not supported'
    }
    if (normalizedKey === '__proto__') {
      // Define as an own data property so a literal `__proto__` key stays data
      // and never invokes the prototype setter.
      Object.defineProperty(container, normalizedKey, {
        value, enumerable: true, configurable: true, writable: true
      })
    } else {
      container[normalizedKey] = value
    }
    return ''
  },
  // hasOwn, not `in`: a plain object inherits `toString` and friends.
  has: (container, key) => {
    const normalizedKey = normalizeKey(key)
    return normalizedKey !== null && Object.prototype.hasOwnProperty.call(container, normalizedKey)
  },
  keys: (container) => Object.keys(container),
  get: (container, key) => {
    const normalizedKey = String(key)
    // key is from `keys()` only. Strong check is not needed, but leave for sure.
    if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null
    return container[normalizedKey]
  }
})

export { legacyMapTag, isPlainObject }
