import { YAMLException } from '../common/exception.ts'
import { ReGen } from '../common/regen.ts'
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

// YAML 1.2.2 character productions.
// https://yaml.org/spec/1.2.2/#51-character-set
const C_PRINTABLE = new ReGen(
  0x09, 0x0A, 0x0D, [0x20, 0x7E], 0x85,
  [0xA0, 0xD7FF], [0xE000, 0xFFFD], [0x10000, 0x10FFFF]
)
const NB_JSON = new ReGen(0x09, [0x20, 0xD7FF], [0xE000, 0x10FFFF])
const B_CHAR = new ReGen('\n\r')
const C_BYTE_ORDER_MARK = 0xFEFF
const S_WHITE = new ReGen(' \t')

// [27] nb-char and [34] ns-char.
const NB_CHAR = C_PRINTABLE.sub(B_CHAR, C_BYTE_ORDER_MARK)
const NS_CHAR = NB_CHAR.sub(S_WHITE)

// YAML 1.2.2 indicator productions.
// https://yaml.org/spec/1.2.2/#54-indicator-characters
const C_FLOW_INDICATOR = new ReGen(',[]{}')
const C_INDICATOR = C_FLOW_INDICATOR.add('-?:#&*!|>\'"%@`')

// YAML 1.2.2 [127]-[129] ns-plain-safe(c).
// https://yaml.org/spec/1.2.2/#733-plain-style
const NS_PLAIN_SAFE_FLOW_OUT = NS_CHAR
const NS_PLAIN_SAFE_FLOW_IN = NS_CHAR.sub(C_FLOW_INDICATOR)

// A repeated group anchored at both ends can exhaust the regexp backtracking
// stack on long scalars (#824). Search for the first violation instead.

// [123]-[125], [134] Flow folding cannot preserve s-white next to a line break.
const SRC_S_WHITE = S_WHITE.anyOf().source
const SRC_INVALID_FLOW_FOLD = `${SRC_S_WHITE}\\n|\\n${SRC_S_WHITE}`

function invalidPlainPattern (safe: ReGen): RegExp {
  const safeChar = safe.anyOf().source
  // [126] ns-plain-first(c).
  const first = `${NS_CHAR.sub(C_INDICATOR).anyOf().source}|[?:-]${safeChar}`
  const whiteOrLF = S_WHITE.add('\n').anyOf().source

  return new RegExp([
    `^(?!${first})`,

    // [130] ns-plain-char(c). A colon requires a following ns-plain-safe(c).
    // A hash requires a preceding ns-char. [126] already excludes a leading hash.
    safe.add(S_WHITE, '\n').anyExcept().source,
    `:(?!${safeChar})`,
    `${whiteOrLF}#`,

    // [132]-[135] Each content line must end in a non-space character.
    // In the folded value a run of LFs separates two non-empty content lines.
    `${whiteOrLF}$`,
    SRC_INVALID_FLOW_FOLD
  ].join('|'), 'u')
}

const INVALID_PLAIN_FLOW_OUT = invalidPlainPattern(NS_PLAIN_SAFE_FLOW_OUT)
const INVALID_PLAIN_FLOW_IN = invalidPlainPattern(NS_PLAIN_SAFE_FLOW_IN)

// YAML 1.2.2 [118]-[125], projected to ScalarNode.value: doubled quotes
// are already decoded, and flow folding represents content line feeds as LF.
const INVALID_SINGLE_ONE_LINE = NB_JSON.anyExcept()
const INVALID_SINGLE_MULTI_LINE = new RegExp(`${NB_JSON.add('\n').anyExcept().source}|${SRC_INVALID_FLOW_FOLD}`, 'u')

// YAML 1.2.2 [170]-[182], projected to ScalarNode.value: source line breaks
// are normalized to LF; every other content character must be nb-char.
const INVALID_BLOCK_CHAR = NB_CHAR.add('\n').anyExcept()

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
    // [131] Plain keys are restricted to a single line.
    if (layout.isKey && str.includes('\n')) return false

    const invalidPlain = layout.flowOnly ? INVALID_PLAIN_FLOW_IN : INVALID_PLAIN_FLOW_OUT

    if (invalidPlain.test(str)) return false
    if (layout.shiftOfFirstLine === 0 && C_FORBIDDEN_FIRST_LINE.test(str)) return false

    if (layout.shiftOfContent === 0) {
      const firstLineBreak = str.indexOf('\n')

      if (firstLineBreak !== -1) {
        const content = str.slice(firstLineBreak + 1)

        if (C_FORBIDDEN_CONTENT.test(content)) return false
      }
    }
  }

  if (layout.node.tagged) return true

  // Outside the plain-syntax BNF: preserve the node tag under implicit resolution.
  const resolvedTag = layout.presenterOptions.schema.checkImplicitScalarTag(str).tagName

  if (resolvedTag !== layout.node.tag) return false

  // Outside YAML 1.2.2: preserve YAML 1.1 !!value semantics.
  // https://yaml.org/type/value.html
  if (str === '=' && resolvedTag === layout.presenterOptions.schema.defaultScalarTag.tagName) return false

  return true
}

function canUseSingleQuoted (layout: ScalarLayout): boolean {
  const str = layout.node.value
  const invalidSingle = layout.isKey ? INVALID_SINGLE_ONE_LINE : INVALID_SINGLE_MULTI_LINE

  if (invalidSingle.test(str)) return false

  // A decoded LF is rendered through flow folding. At zero continuation
  // indentation, c-forbidden would terminate the quoted scalar.
  if (!layout.isKey && layout.shiftOfContent === 0) {
    const firstLineBreak = str.indexOf('\n')

    if (firstLineBreak !== -1 &&
        C_FORBIDDEN_CONTENT.test(str.slice(firstLineBreak + 1))) return false
  }

  return true
}

function canUseBlock (layout: ScalarLayout, plainAllowed = false): boolean {
  if (layout.flowOnly) return false
  if (!plainAllowed && INVALID_BLOCK_CHAR.test(layout.node.value)) return false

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

  const plainAllowed = canUsePlain(layout)
  if (plainAllowed) mask = setBit(mask, SCALAR_STYLE.PLAIN)

  // Plain scalars also satisfy the single-quoted rules and the block character set.
  if (plainAllowed || canUseSingleQuoted(layout)) mask = setBit(mask, SCALAR_STYLE.SINGLE_QUOTED)

  if (canUseBlock(layout, plainAllowed)) {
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
  return encodeFlowBreaks(layout)
}

function renderSingleQuoted (layout: ScalarLayout): string {
  const value = encodeFlowBreaks(layout)
  return `'${value.replace(/'/g, "''")}'`
}

function renderLiteralBlock (layout: ScalarLayout): string {
  const value = layout.node.value

  return '|' + blockHeader(value, layout.shiftOfParent, layout.shiftOfContent) +
    dropEndingNewline(indentString(value, layout))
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
    dropEndingNewline(indentString(foldBlockScalar(value, availableWidth), layout))
}

function renderDoubleQuoted (layout: ScalarLayout): string {
  return `"${escapeString(layout.node.value)}"`
}

// Indentation alone can push a single scalar past the limit. Check as we
// build it, then let the presenter count the finished scalar once.
function checkOutputLength (length: number, maxOutputLength: number): void {
  if (length > maxOutputLength) {
    throw new YAMLException(`output exceeded maxOutputLength (${maxOutputLength})`)
  }
}

// Flow scalars fold line breaks: a run of k source line breaks reparses to k-1
// literal LF characters. Encode each run of p literal LF characters as p+1
// breaks and indent the following content line.
function encodeFlowBreaks (layout: ScalarLayout): string {
  const string = layout.node.value
  let nextLF = string.indexOf('\n')
  if (nextLF === -1) return string

  const { maxOutputLength } = layout.presenterOptions
  const pad = ' '.repeat(layout.shiftOfContent)
  let result = string.slice(0, nextLF)

  const lineRe = /(\n+)([^\n]*)/g
  lineRe.lastIndex = nextLF
  let match

  while ((match = lineRe.exec(string))) {
    const breaks = match[1].length
    const line = match[2]
    result += '\n'.repeat(breaks + 1) + pad + line
    checkOutputLength(result.length, maxOutputLength)
  }

  return result
}

// Indents every line in a string. Empty lines (\n only) are not indented.
function indentString (string: string, layout: ScalarLayout): string {
  const { maxOutputLength } = layout.presenterOptions
  const indent = ' '.repeat(layout.shiftOfContent)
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
    checkOutputLength(result.length, maxOutputLength)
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
  if (line.length <= width || isMoreIndented(line[0])) return line

  const breakRe = / [^ \t]/g
  let start = 0
  let curr = 0
  let result = ''

  while (breakRe.test(line)) {
    // Each match spans the space and the next UTF-16 code unit.
    const next = breakRe.lastIndex - 2

    if (next - start > width) {
      const end = (curr > start) ? curr : next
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

// nb-char already excludes LF, CR and BOM. In double quotes we also escape
// TAB, NEL, NBSP, LS and PS to make them visible, plus double quote and backslash.
const CHARACTERS_TO_ESCAPE =
  NB_CHAR.sub('\t\x85\xA0\u2028\u2029', '"\\').anyExcept('g')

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
  checkOutputLength,
  detectAllowedStyles,
  renderScalar,
  type ScalarLayout,
  type ScalarStyleRule
}
