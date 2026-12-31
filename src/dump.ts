import { YAMLException } from './common/exception.ts'
import { DUMP_SCHEMA, type Schema } from './schema.ts'
import { COLLECTION_STYLE } from './parser/events.ts'
import { jsToAst } from './ast/from_js.ts'
import { visit, VISIT_SKIP } from './ast/visit.ts'
import { type Document, type Node } from './ast/nodes.ts'
import {
  DEFAULT_PRESENTER_OPTIONS,
  present,
  type PresenterOptions
} from './ast/presenter.ts'
import { pick } from './common/object.ts'

/** @category Main */
interface DumpOptions extends Omit<PresenterOptions, 'schema'> {
  /**
   * Schema to use.
   *
   * @defaultValue {@link DUMP_SCHEMA}
   */
  schema?: Schema

  /**
   * Skips invalid types instead of throwing. Invalid mapping pairs and sequence
   * items are skipped; `undefined` sequence items are serialized as `null`.
   *
   * @defaultValue `false`
   */
  skipInvalid?: boolean

  /**
   * Inlines duplicate objects instead of converting them into references.
   *
   * @defaultValue `false`
   */
  noRefs?: boolean

  /**
   * Nesting level at which collections switch from block to flow style. Set to
   * `-1` to never switch automatically.
   *
   * @defaultValue `-1`
   */
  flowLevel?: number

  /**
   * Sorts mapping keys when `true`. A function can be provided to define the
   * sort order.
   *
   * @defaultValue `false`
   * @deprecated Use {@link transform} to reorder mapping items; when
   * reordering, keep anchored nodes before their aliases.
   */
  sortKeys?: boolean | ((a: any, b: any) => number)

  /**
   * Lets you modify document contents, node styles, and document properties
   * before rendering.
   *
   * Called once with the generated AST as an array of {@link Document} objects.
   * Modify the array and its nodes in place; the return value is ignored.
   *
   * @example Compact scalar lists in a configuration file:
   *
   * Print port numbers on one line while keeping server entries in block style.
   * Both lists are at the same depth, so the style is chosen by their contents.
   *
   * ```typescript
   * import { dump, visit, COLLECTION_STYLE } from 'js-yaml'
   *
   * const config = {
   *   ports: [80, 443],
   *   servers: [
   *     { host: 'api-1', port: 8080 },
   *     { host: 'api-2', port: 8080 }
   *   ]
   * }
   *
   * console.log(dump(config, {
   *   transform: documents => visit(documents, node => {
   *     if (node.kind === 'sequence' && node.items.every(item => item.kind === 'scalar')) {
   *       node.style = COLLECTION_STYLE.FLOW
   *     }
   *   })
   * }))
   * ```
   *
   * Output:
   *
   * ```yaml
   * ports: [80, 443]
   * servers:
   *   - host: api-1
   *     port: 8080
   *   - host: api-2
   *     port: 8080
   * ```
   */
  transform?: (documents: Document[]) => void
}

const DEFAULT_DUMP_OPTIONS: Required<DumpOptions> = {
  ...DEFAULT_PRESENTER_OPTIONS,
  schema: DUMP_SCHEMA,
  skipInvalid: false,
  noRefs: false,
  flowLevel: -1,
  sortKeys: false,
  transform: () => {}
}

function defaultCompareFn (a: any, b: any) {
  const x = String(a)
  const y = String(b)

  if (x < y) return -1
  if (x > y) return 1
  return 0
}

// Sort mappings and keep anchor definitions at their first occurrence in the
// resulting tree. jsToAst generates unique anchor names within each document.
function sortMappingKeys (documents: Document[], compareFn: (a: any, b: any) => number, maxDepth: number) {
  for (const doc of documents) {
    const anchors = new Map<string, Node>()

    visit([doc], node => {
      if (node.kind !== 'alias' && node.anchor !== undefined) anchors.set(node.anchor, node)
      if (node.kind !== 'mapping') return

      node.items.sort((a, b) => compareFn(
        a.key.kind === 'scalar' ? a.key.value : '',
        b.key.kind === 'scalar' ? b.key.value : ''
      ))
    })

    if (anchors.size === 0) continue

    // Moving an anchored node to an earlier alias can make the tree deeper.
    function placeAnchors (node: Node, currentDepth: number): Node {
      if (node.anchor !== undefined) {
        const target = anchors.get(node.anchor)
        if (!target) return { kind: 'alias', anchor: node.anchor }

        // Consume before descending so recursive references remain aliases.
        anchors.delete(node.anchor)
        node = target
      }

      if (node.kind !== 'sequence' && node.kind !== 'mapping') return node

      if (currentDepth >= maxDepth) {
        throw new YAMLException(`nesting exceeded maxDepth (${maxDepth})`)
      }

      if (node.kind === 'sequence') {
        for (let i = 0; i < node.items.length; i++) {
          node.items[i] = placeAnchors(node.items[i], currentDepth + 1)
        }
      } else {
        for (const item of node.items) {
          item.key = placeAnchors(item.key, currentDepth + 1)
          item.value = placeAnchors(item.value, currentDepth + 1)
        }
      }

      return node
    }

    if (doc.contents) doc.contents = placeAnchors(doc.contents, 0)
  }
}

/**
 * Serializes JS object as a YAML document. By default it can dump every
 * supported YAML type, so it throws an exception if you try to dump regexps or
 * functions. Set the {@link DumpOptions.skipInvalid} option to `true` to skip
 * such values instead.
 *
 * > [!NOTE]
 * > When dumping untrusted data, all exceptions MUST be caught, not just
 * > {@link YAMLException}. See the [security considerations](../docs/safety.md).
 *
 * @category Main
 */
function dump (input: any, options: DumpOptions = {}) {
  const opts = { ...DEFAULT_DUMP_OPTIONS, ...options }

  const documents = jsToAst(input, opts.schema, {
    noRefs: opts.noRefs,
    skipInvalid: opts.skipInvalid,
    maxDepth: opts.maxDepth
  })

  // Before flowLevel: sorting may move anchored nodes to another depth.
  if (opts.sortKeys) {
    sortMappingKeys(documents, opts.sortKeys === true ? defaultCompareFn : opts.sortKeys, opts.maxDepth)
  }

  // flowLevel: every node at this depth switches to flow; the presenter forces
  // everything below into flow too, so the walk stops there.
  if (opts.flowLevel >= 0) {
    visit(documents, (node, ctx) => {
      if (ctx.depth < opts.flowLevel) return
      if (node.kind === 'sequence' || node.kind === 'mapping') {
        node.style = COLLECTION_STYLE.FLOW
      }
      return VISIT_SKIP
    })
  }

  opts.transform(documents)

  const PRESENTER_OPT_KEYS = Object.keys(DEFAULT_PRESENTER_OPTIONS) as
    (keyof typeof DEFAULT_PRESENTER_OPTIONS)[]

  return present(documents, { ...pick(opts, PRESENTER_OPT_KEYS), schema: opts.schema })
}

export {
  dump,

  type DumpOptions
}
