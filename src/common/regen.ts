type Range = [number, number]
type Endpoint = number | string
type Part = number | string | readonly [Endpoint, Endpoint] | ReGen

function toCodePoint (value: Endpoint): number {
  if (typeof value === 'number') return value
  if ([...value].length !== 1) throw new RangeError('Expected a single Unicode character')
  return value.codePointAt(0)!
}

/** A set of Unicode code points stored as sorted, disjoint inclusive ranges. */
class ReGen {
  private readonly ranges: Range[] = []

  constructor (...parts: Part[]) {
    const ranges: Readonly<Range>[] = []

    for (const part of parts) {
      if (typeof part === 'number') {
        ranges.push([part, part])
      } else if (typeof part === 'string') {
        for (const char of part) {
          const code = char.codePointAt(0)!
          ranges.push([code, code])
        }
      } else if (part instanceof ReGen) {
        for (const range of part.ranges) ranges.push(range)
      } else {
        ranges.push([toCodePoint(part[0]), toCodePoint(part[1])])
      }
    }

    ranges.sort((a, b) => a[0] - b[0])

    for (const [begin, end] of ranges) {
      if (!Number.isInteger(begin) || !Number.isInteger(end) ||
          begin < 0 || begin > end || end > 0x10FFFF) {
        throw new RangeError('Invalid Unicode range')
      }

      const last = this.ranges[this.ranges.length - 1]
      if (last && begin <= last[1] + 1) last[1] = Math.max(last[1], end)
      else this.ranges.push([begin, end])
    }
  }

  add (...parts: Part[]): ReGen {
    return new ReGen(this, ...parts)
  }

  sub (...parts: Part[]): ReGen {
    const excluded = new ReGen(...parts).ranges
    const result = new ReGen()
    let i = 0

    for (const [begin, end] of this.ranges) {
      let start = begin

      while (i < excluded.length && excluded[i][0] <= end) {
        const [from, to] = excluded[i]
        if (start < from) result.ranges.push([start, from - 1])
        start = Math.max(start, to + 1)

        // An exclusion can extend into the next range.
        if (to > end) break
        i++
      }

      if (start <= end) result.ranges.push([start, end])
    }

    return result
  }

  private rangeSource (): string {
    const code = (n: number) => `\\u{${n.toString(16)}}`
    return this.ranges.map(([begin, end]) =>
      begin === end ? code(begin) : `${code(begin)}-${code(end)}`
    ).join('')
  }

  anyOf (extraFlags = ''): RegExp {
    return new RegExp(`[${this.rangeSource()}]`, 'u' + extraFlags)
  }

  anyExcept (extraFlags = ''): RegExp {
    // V8 misses U+10FFFF when the last excluded range ends at U+10FFFE.
    // Our YAML character sets extend through U+10FFFF, so this bug does not apply.
    return new RegExp(`[^${this.rangeSource()}]`, 'u' + extraFlags)
  }
}

export { ReGen }
