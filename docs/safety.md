---
title: Safety
category: Main
---

# Safety notes for untrusted input

The YAML spec by design allows compact documents that produce objects which are
expensive to materialize. Guard against this when the input is untrusted.

### 1. Limit `load()` input size

Limit the input size to the smallest acceptable value.

### 2. Catch all exceptions

`load()` throws on malformed input. Always wrap it in `try/catch` and treat any
error as a rejected document.

Always wrap `dump()` in `try/catch` when serializing untrusted data. Even if
`load()` succeeds, aliases can cause `dump()` to exceed `maxDepth` or
`maxOutputLength`. Catch all exceptions, including those outside the
`YAMLException` hierarchy.

### 3. Reject aliases or limit traversal

If you don't need YAML aliases (`*ref`), use `load(input, { maxAliases: 0 })`
to reject documents that contain them.

If you allow aliases, a tiny document can expand into a huge object graph
(the "billion laughs" pattern) or contain circular references. Before calling
`JSON.stringify`, deep cloning or recursively validating the data, estimate
the expanded size and stop if it exceeds your limit.

This example uses an explicit stack to avoid recursion. It counts shared
values each time they appear, so cycles eventually exceed the limit.

```js
import { load } from 'js-yaml'

// arrays, maps and plain objects, but not Date / Uint8Array / etc.
function isContainer(o) {
  if (Array.isArray(o) || o instanceof Map) return true
  if (!o || typeof o !== 'object') return false
  const proto = Object.getPrototypeOf(o)
  return proto === Object.prototype || proto === null
}

function guardSize(root, maxChars = 100_000) {
  let size = 0
  const stack = []

  function add(value) {
    const container = isContainer(value)

    // Approximate length of compact JSON. We count a separator (',' or ':')
    // even where none is needed and ignore extra characters from escaping.
    if (container) size += 3                                      // 2 brackets or braces + 1 separator
    else if (typeof value === 'string') size += value.length + 3  // 2 quotes + 1 separator
    else size += String(value).length + 1                         // 1 separator

    if (size > maxChars) throw new Error('Document too large')
    if (container) stack.push(value)
  }

  add(root)

  while (stack.length) {
    const node = stack.pop()

    if (Array.isArray(node)) {
      for (const value of node) add(value)
    } else if (node instanceof Map) {
      for (const [key, value] of node) {
        add(key)
        add(value)
      }
    } else {
      for (const key in node) {
        if (!Object.hasOwn(node, key)) continue
        add(key)
        add(node[key])
      }
    }
  }
}

try {
  const data = load(input)
  guardSize(data)
  const json = JSON.stringify(data)
} catch (e) {
  console.error(e)
}
```

### 4. Limit `dump()` output size

Set `maxOutputLength` as low as your task allows, for example
`dump(data, { maxOutputLength: 100_000 })`. A tiny document with aliases can
expand to huge output, block the CPU for seconds, and crash the process.

The default of 20 million characters is kept until the next major version, to
avoid breaking existing code. If possible, lowering it to 1 million or even
100 thousand is strongly recommended.

Leave `noRefs` at its default of `false`. With `noRefs: true`, `dump()` expands
repeated references to collections before it starts checking `maxOutputLength`.
This can exhaust memory even with a small output limit.

### 5. Use `realMapTag` if you can

By default, mappings are loaded as `{}` objects, because most users expect plain
JavaScript objects and existing code relies on them.

Using `{}` for YAML mappings has several drawbacks. Numeric keys are coerced
to strings. JavaScript enumerates array-index keys first, in ascending numeric
order, so `load()` followed by `dump()` can change the order of fields. Many such
keys can also be very slow, and js-yaml has to work around that with tricks
that depend on V8 internals.

With `realMapTag`, mappings are loaded as `Map`. It keeps the order and works
reliably with any keys. Pass the tag to both `load()` and `dump()`:

```js
import { load, dump, CORE_SCHEMA, DUMP_SCHEMA, realMapTag } from 'js-yaml'

try {
  const data = load(input, { schema: CORE_SCHEMA.withTags(realMapTag) })
  const output = dump(data, { schema: DUMP_SCHEMA.withTags(realMapTag) })
} catch (e) {
  console.error(e)
}
```
