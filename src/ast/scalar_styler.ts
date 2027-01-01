import { SCALAR_STYLE, type ScalarStyle } from '../parser/events.ts'
import { type Node, type ScalarNode } from './nodes.ts'
import { type PresenterOptions } from './presenter.ts'
import { MIN_SCALAR_CONTENT_WIDTH } from './styler_defaults.ts'

/** Scalar presentation state passed to styling rules. @category AST */
interface ScalarLayout {
  readonly node: Readonly<ScalarNode>
  readonly parent: Readonly<Node> | null
  readonly level: number
  readonly isKey: boolean
  readonly flowOnly: boolean
  readonly shiftOfParent: number
  readonly shiftOfContent: number
  readonly shiftOfFirstLine: number
  readonly presenterOptions: Readonly<Required<PresenterOptions>>
  /**
   * Bit mask of allowed styles; each bit corresponds to a {@link SCALAR_STYLE}
   * value.
   */
  allowedStylesMask: number
  /**
   * Selected output style, which styling rules may modify. To avoid overriding
   * earlier decisions, a rule should normally modify it only while it is
   * {@link SCALAR_STYLE.PLAIN}.
   */
  style: ScalarStyle
}

/** Function signature for scalar styling rules. @category AST */
type ScalarStyleRule = (layout: ScalarLayout) => void

function setBit (mask: number, bit: number): number { return mask | (1 << bit) }

// The style checks below used to be regexps matching the whole value with a
// repeated group, `^(?:...)*$`, built directly from the YAML 1.2.2 BNF.
// Engines spend a stack frame per repetition, so dumping a string of a few
// million characters overflowed the call stack. The checks are now written
// so that no repetition spans the value: single character classes where the
// production is one, and a search for the first violating position for plain
// style, whose grammar is local (every rule looks at a character and its
// immediate neighbours).
//
// Character classes are the YAML 1.2.2 productions written out explicitly.
// https://yaml.org/spec/1.2.2/#51-character-set

// [34] ns-char: [1] c-printable minus [3] b-char, [4] c-byte-order-mark
// and [32] s-white.
const CLS_NS_CHAR = '[\\x21-\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'

// [129] ns-plain-safe(flow-in): ns-char minus [23] c-flow-indicator.
const CLS_NS_PLAIN_SAFE_FLOW_IN =
  '[\\x21-\\x2B\\x2D-\\x5A\\\\\\x5E-\\x7A\\x7C\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'

// The first alternative of [126] ns-plain-first(c): ns-char minus
// [22] c-indicator. The second alternative, one of `?:-` followed by
// ns-plain-safe(c), is spelled out in plainStyleViolation below.
const CLS_NS_PLAIN_FIRST =
  '[\\x24\\x28-\\x29\\x2B\\x2E-\\x39\\x3B-\\x3D\\x41-\\x5A\\\\\\x5E-\\x5F\\x61-\\x7A\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'

// Characters that may appear anywhere in a plain value: c-printable minus
// CR and c-byte-order-mark. LF is the folded line break of [134]-[135];
// the one-line variants (keys) exclude it. The flow-in variants also
// exclude c-flow-indicator, which [130] ns-plain-char(flow-in) cannot
// consume in any position.
const CLS_PLAIN_VALUE =
  '[\\x09\\x0A\\x20-\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'
const CLS_PLAIN_VALUE_FLOW_IN =
  '[\\x09\\x0A\\x20-\\x2B\\x2D-\\x5A\\\\\\x5E-\\x7A\\x7C\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'
const CLS_PLAIN_VALUE_ONE_LINE =
  '[\\x09\\x20-\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'
const CLS_PLAIN_VALUE_ONE_LINE_FLOW_IN =
  '[\\x09\\x20-\\x2B\\x2D-\\x5A\\\\\\x5E-\\x7A\\x7C\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFEFE\\uFF00-\\uFFFD\\u{10000}-\\u{10FFFF}]'

// Matches the first position where a value breaks [131] ns-plain(n,c)
// (or [133] ns-plain-one-line(c) for keys), instead of matching the whole
// value. Each alternative is one local rule of [126]-[135]:
//
// - empty value, or a first character that is not ns-plain-first(c);
// - a character that cannot appear in a plain value at all;
// - `:` not followed by ns-plain-safe(c), per [130] ns-plain-char(c);
// - `#` at the start or after s-white or a line break: [130] only lets
//   `#` follow a plain character, where it is part of the scalar;
// - s-white before a line break or at the end, a trailing line break, or
//   s-white starting a continuation line: [132] nb-ns-plain-in-line(c)
//   and [134] s-ns-plain-next-line(n,c) require every line to end and
//   (after the first) start with a plain character.
function plainStyleViolation (safe: string, value: string): RegExp {
  return new RegExp(
    '^$' +
    `|^(?!(?:${CLS_NS_PLAIN_FIRST}|[?:-](?=${safe})))[^]` +
    `|(?!${value})[^]` +
    `|:(?!${safe})` +
    '|(?:^|[ \\t\\n])#' +
    '|[ \\t](?=\\n)|[ \\t\\n]$|\\n[ \\t]',
    'u'
  )
}

const NS_PLAIN_FLOW_OUT_VIOLATION = plainStyleViolation(CLS_NS_CHAR, CLS_PLAIN_VALUE)
const NS_PLAIN_FLOW_IN_VIOLATION =
  plainStyleViolation(CLS_NS_PLAIN_SAFE_FLOW_IN, CLS_PLAIN_VALUE_FLOW_IN)
const NS_PLAIN_BLOCK_KEY_VIOLATION =
  plainStyleViolation(CLS_NS_CHAR, CLS_PLAIN_VALUE_ONE_LINE)
const NS_PLAIN_FLOW_KEY_VIOLATION =
  plainStyleViolation(CLS_NS_PLAIN_SAFE_FLOW_IN, CLS_PLAIN_VALUE_ONE_LINE_FLOW_IN)

// YAML 1.2.2 [118]-[125], projected to ScalarNode.value: doubled quotes
// are already decoded, and flow folding represents content line feeds as LF.
// [2] nb-json as a single character class; the multi-line variant also
// allows LF.
const NB_SINGLE_ONE_LINE = /^[\x09\x20-\uD7FF\uE000-\uFFFF\u{10000}-\u{10FFFF}]*$/u
const NB_SINGLE_MULTI_LINE = /^[\x09\x0A\x20-\uD7FF\uE000-\uFFFF\u{10000}-\u{10FFFF}]*$/u

// YAML 1.2.2 [170]-[182], projected to ScalarNode.value: source line breaks
// are normalized to LF; every other content character must be [33] nb-char,
// which is c-printable minus b-char and c-byte-order-mark.
const BLOCK_SCALAR_CONTENT =
  /^[\x09\x0A\x20-\x7E\x85\xA0-\uD7FF\uE000-\uFEFE\uFF00-\uFFFD\u{10000}-\u{10FFFF}]*$/u

// YAML 1.2.2 [206] c-forbidden.
// https://yaml.org/spec/1.2.2/#912-document-markers
const C_FORBIDDEN_FIRST_LINE = /^(?:---|\.\.\.)(?=$|[ \t\n\r])/
const C_FORBIDDEN_CONTENT = /^(?:---|\.\.\.)(?=$|[ \t\n\r])/m

function canUsePlain (layout: ScalarLayout): boolean {
  const str = layout.node.value

  // Schemas such as failsafe and JSON don't resolve empty scalars as null.
  // Force quoting in such cases to avoid ambiguity and empty content at the document root.
  if (str === '' && !layout.node.tagged &&
      layout.node.tag === layout.presenterOptions.schema.defaultScalarTag.tagName) return false

  // Allow null to be rendered as an empty scalar; its tag is checked below.
  if (str !== '') {
    const nsPlainViolation = layout.isKey
      ? (layout.flowOnly ? NS_PLAIN_FLOW_KEY_VIOLATION : NS_PLAIN_BLOCK_KEY_VIOLATION)
      : (layout.flowOnly ? NS_PLAIN_FLOW_IN_VIOLATION : NS_PLAIN_FLOW_OUT_VIOLATION)

    if (nsPlainViolation.test(str)) return false
    if (layout.shiftOfFirstLine === 0 && C_FORBIDDEN_FIRST_LINE.test(str)) return false

    if (layout.shiftOfContent === 0) {
      const firstLineBreak = str.indexOf('\n')

      if (firstLineBreak !== -1) {
        const content = str.slice(firstLineBreak + 1)

        if (C_FORBIDDEN_CONTENT.test(content)) return false
      }
    }
  }

  // Outside the plain-syntax BNF: preserve the node tag under implicit resolution.
  const resolvedTag = layout.presenterOptions.schema.checkImplicitScalarTag(str).tagName

  if (!layout.node.tagged && resolvedTag !== layout.node.tag) return false

  // Outside YAML 1.2.2: preserve YAML 1.1 !!value semantics.
  // https://yaml.org/type/value.html
  if (!layout.node.tagged && str === '=' &&
      resolvedTag === layout.presenterOptions.schema.defaultScalarTag.tagName) return false

  return true
}

function canUseSingleQuoted (layout: ScalarLayout): boolean {
  const str = layout.node.value
  const nbSingleText = layout.isKey ? NB_SINGLE_ONE_LINE : NB_SINGLE_MULTI_LINE

  if (!nbSingleText.test(str)) return false

  // [123]-[125] exclude trailing and leading s-white around a folded break;
  // single-quoted style has no escape that could preserve it.
  if (/[ \t]\n|\n[ \t]/.test(str)) return false

  // A decoded LF is rendered through flow folding. At zero continuation
  // indentation, c-forbidden would terminate the quoted scalar.
  if (!layout.isKey && layout.shiftOfContent === 0) {
    const firstLineBreak = str.indexOf('\n')

    if (firstLineBreak !== -1 &&
        C_FORBIDDEN_CONTENT.test(str.slice(firstLineBreak + 1))) return false
  }

  return true
}

function canUseBlock (layout: ScalarLayout): boolean {
  if (layout.flowOnly || !BLOCK_SCALAR_CONTENT.test(layout.node.value)) return false

  const contentIndent = layout.shiftOfContent - layout.shiftOfParent

  if (contentIndent < 1) return false

  // A leading space requires [163] c-indentation-indicator. Its value is 1-9.
  if (contentIndent > 9 && /^\n* /.test(layout.node.value)) return false

  // Block content starts on its own line, so every zero-indented content line
  // is subject to [206] c-forbidden.
  if (layout.shiftOfContent === 0 && C_FORBIDDEN_CONTENT.test(layout.node.value)) return false

  return true
}

function detectAllowedStyles (layout: ScalarLayout): void {
  // [107] Double-quoted style can express arbitrary strings through escape sequences.
  let mask = setBit(0, SCALAR_STYLE.DOUBLE_QUOTED)

  if (canUsePlain(layout)) mask = setBit(mask, SCALAR_STYLE.PLAIN)
  if (canUseSingleQuoted(layout)) mask = setBit(mask, SCALAR_STYLE.SINGLE_QUOTED)

  if (canUseBlock(layout)) {
    mask = setBit(setBit(mask, SCALAR_STYLE.LITERAL_BLOCK), SCALAR_STYLE.FOLDED_BLOCK)
  }

  layout.allowedStylesMask = mask
}

function renderScalar (layout: ScalarLayout): string {
  switch (layout.style) {
    case SCALAR_STYLE.PLAIN:
      return renderPlain(layout)
    case SCALAR_STYLE.SINGLE_QUOTED:
      return renderSingleQuoted(layout)
    case SCALAR_STYLE.LITERAL_BLOCK:
      return renderLiteralBlock(layout)
    case SCALAR_STYLE.FOLDED_BLOCK:
      return renderFoldedBlock(layout)
    case SCALAR_STYLE.DOUBLE_QUOTED:
      return renderDoubleQuoted(layout)
  }
}

function renderPlain (layout: ScalarLayout): string {
  return encodeFlowBreaks(layout.node.value, layout.shiftOfContent)
}

function renderSingleQuoted (layout: ScalarLayout): string {
  const value = encodeFlowBreaks(layout.node.value, layout.shiftOfContent)
  return `'${value.replace(/'/g, "''")}'`
}

function renderLiteralBlock (layout: ScalarLayout): string {
  const value = layout.node.value

  return '|' + blockHeader(value, layout.shiftOfParent, layout.shiftOfContent) +
    dropEndingNewline(indentString(value, layout.shiftOfContent))
}

function renderFoldedBlock (layout: ScalarLayout): string {
  const value = layout.node.value
  const w = layout.presenterOptions.lineWidth
  let availableWidth = Infinity

  if (w !== -1) {
    availableWidth = Math.max(
      Math.min(w, MIN_SCALAR_CONTENT_WIDTH),
      w - layout.shiftOfContent
    )
  }

  return '>' + blockHeader(value, layout.shiftOfParent, layout.shiftOfContent) +
    dropEndingNewline(indentString(
      foldBlockScalar(value, availableWidth),
      layout.shiftOfContent
    ))
}

function renderDoubleQuoted (layout: ScalarLayout): string {
  return `"${escapeString(layout.node.value)}"`
}

// Flow scalars fold line breaks: a run of k source line breaks reparses to k-1
// literal LF characters. Encode each run of p literal LF characters as p+1
// breaks and indent the following content line.
function encodeFlowBreaks (string: string, shiftOfContent: number): string {
  let nextLF = string.indexOf('\n')
  if (nextLF === -1) return string

  const pad = ' '.repeat(shiftOfContent)
  let result = string.slice(0, nextLF)

  const lineRe = /(\n+)([^\n]*)/g
  lineRe.lastIndex = nextLF
  let match

  while ((match = lineRe.exec(string))) {
    const breaks = match[1].length
    const line = match[2]
    result += '\n'.repeat(breaks + 1) + pad + line
  }

  return result
}

// Indents every line in a string. Empty lines (\n only) are not indented.
function indentString (string: string, spaces: number): string {
  const indent = ' '.repeat(spaces)
  let position = 0
  let result = ''
  const length = string.length

  while (position < length) {
    let line
    const next = string.indexOf('\n', position)

    if (next === -1) {
      line = string.slice(position)
      position = length
    } else {
      line = string.slice(position, next + 1)
      position = next + 1
    }

    if (line.length && line !== '\n') result += indent

    result += line
  }

  return result
}

function needIndentIndicator (string: string): boolean {
  return /^\n* /.test(string)
}

function blockHeader (string: string, shiftOfParent: number, shiftOfContent: number): string {
  const indentIndicator = needIndentIndicator(string)
    ? String(shiftOfContent - shiftOfParent)
    : ''

  // The string '\n' counts as a trailing empty line.
  const clip = string[string.length - 1] === '\n'
  const keep = clip && (string[string.length - 2] === '\n' || string === '\n')
  const chomp = keep ? '+' : (clip ? '' : '-')

  return `${indentIndicator}${chomp}\n`
}

// The presenter adds its own trailing newline.
function dropEndingNewline (string: string): string {
  return string[string.length - 1] === '\n' ? string.slice(0, -1) : string
}

function isMoreIndented (char: string): boolean {
  return char === ' ' || char === '\t'
}

function foldLine (line: string, width: number): string {
  if (line === '' || isMoreIndented(line[0])) return line

  const breakRe = / [^ \t]/g
  let match
  let start = 0
  let end
  let curr = 0
  let next = 0
  let result = ''

  while ((match = breakRe.exec(line))) {
    next = match.index

    if (next - start > width) {
      end = (curr > start) ? curr : next
      result += `\n${line.slice(start, end)}`
      start = end + 1
    }

    curr = next
  }

  result += '\n'

  if (line.length - start > width && curr > start) {
    result += `${line.slice(start, curr)}\n${line.slice(curr + 1)}`
  } else {
    result += line.slice(start)
  }

  return result.slice(1)
}

function foldBlockScalar (string: string, width: number): string {
  const lineRe = /(\n+)([^\n]*)/g

  let nextLF = string.indexOf('\n')
  if (nextLF === -1) nextLF = string.length
  lineRe.lastIndex = nextLF

  let result = foldLine(string.slice(0, nextLF), width)
  let prevMoreIndented = string[0] === '\n' || isMoreIndented(string[0])
  let moreIndented
  let match

  while ((match = lineRe.exec(string))) {
    const prefix = match[1]
    const line = match[2]

    moreIndented = line !== '' && isMoreIndented(line[0])
    result += prefix +
      ((!prevMoreIndented && !moreIndented && line !== '') ? '\n' : '') +
      foldLine(line, width)
    prevMoreIndented = moreIndented
  }

  return result
}

// Characters escaped in Double-Quoted Style:
//
// - the inverse of YAML 1.2.2 [1] c-printable;
// - TAB, LF and CR, which c-printable includes;
// - NEL, NBSP, LS, PS and BOM, which are escaped to make invisible content
//   visible;
// - double quote and backslash, which must be escaped because they have
//   syntactic meaning.
//
// In Unicode mode, the surrogate range matches unpaired surrogates but does not
// match either code unit of a valid surrogate pair.
// https://yaml.org/spec/1.2.2/#rule-c-printable
const CHARACTERS_TO_ESCAPE =
  /["\\\x00-\x1F\x7F-\xA0\u2028\u2029\uD800-\uDFFF\uFEFF\uFFFE\uFFFF]/gu

function escapeCharacter (character: string): string {
  switch (character) {
    case '\x00': return '\\0'
    case '\x07': return '\\a'
    case '\x08': return '\\b'
    case '\x09': return '\\t'
    case '\x0A': return '\\n'
    case '\x0B': return '\\v'
    case '\x0C': return '\\f'
    case '\x0D': return '\\r'
    case '\x1B': return '\\e'
    case '"': return '\\"'
    case '\\': return '\\\\'
    case '\x85': return '\\N'
    case '\xA0': return '\\_'
    case '\u2028': return '\\L'
    case '\u2029': return '\\P'
  }

  const code = character.charCodeAt(0)
  const hex = code.toString(16).toUpperCase()

  if (code <= 0xFF) return `\\x${'0'.repeat(2 - hex.length)}${hex}`

  return `\\u${'0'.repeat(4 - hex.length)}${hex}`
}

function escapeString (string: string): string {
  return string.replace(CHARACTERS_TO_ESCAPE, escapeCharacter)
}

export {
  detectAllowedStyles,
  renderScalar,
  type ScalarLayout,
  type ScalarStyleRule
}
