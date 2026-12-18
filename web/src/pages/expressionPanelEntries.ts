/** Proposed (#5032): rename `'field'` to `'data'` so the first column covers fields, parameters and event payload without implying entity fields alone. */
export type EntryKind = 'data' | 'operator' | 'function'

/** One thing the panel lists: what a click inserts, and the words and example that say what it is. */
export interface PanelEntry {
  kind: EntryKind
  name: string
  insert: string
  cursorInside: boolean
  description: string
  example?: string
  /** Proposed (#5032): expression type or function return type, call signature for tooltips, and Data item origin. */
  valueType?: string | null
  signature?: string
  group?: string
  source?: string
}

const concreteTypes = new Set([
  'text',
  'integer',
  'decimal',
  'boolean',
  'date',
  'date-time',
  'enum',
  'reference',
  'file',
  'list',
])

/** Whether `type` is one of the expression language's concrete types (including `'null'` when `includeNull` is true). */
export function isConcreteType(type: string | null | undefined, includeNull = false): boolean {
  return type != null && (concreteTypes.has(type) || (includeNull && type === 'null'))
}

/**
 * Normalizes a function result or field type for display: keeps concrete Axis types, maps generic numeric `'n'` to
 * `'number'`, and hides type-variable placeholders (`'a'`, `'then'`, `'item'`) that would look cryptic on a row.
 * Proposed (#5032): show clean type names (`decimal`, `integer`, `number`, etc.) without cryptic generic placeholders.
 */
export function displayType(type: string | null | undefined): string | null {
  if (!type) {
    return null
  }
  if (concreteTypes.has(type)) {
    return type
  }
  return type === 'n' ? 'number' : null
}

/** Formats a call signature with its displayed return type when concrete: `round(decimal, integer) → decimal`. */
export function formatTypedSignature(signature: string, returnType: string | null | undefined): string {
  const displayed = displayType(returnType)
  return displayed ? `${signature} → ${displayed}` : signature
}

/** A call's signature as the panel and completion show it: the name and its parameter names in brackets. */
export function signatureOf(name: string, parameters: readonly string[]): string {
  return `${name}(${parameters.join(', ')})`
}

/** A rule's parameter list as completion and panel tooltips format it. */
export function ruleSignatureOf(label: string, parameters?: readonly { name: string }[]): string {
  return signatureOf(
    label.replace(/\(\)$/, ''),
    (parameters ?? []).map((parameter) => parameter.name),
  )
}

/** A name without its brackets and quotes, in lower case: `date('…')` is `date` and `toDate()` is `todate`. */
function bareName(name: string): string {
  return name
    .replace(/\(.*\)/, '')
    .replaceAll("'", '')
    .trim()
    .toLowerCase()
}

/**
 * The entries that match the words, best first, see [the expression editor](docs/reference/studio.md#expression-editor):
 * a name that is the words, then one that starts with them, then one that holds them, then one whose description does.
 * Entries of the same rank keep the order they came in. Case and the spaces around the words do not matter.
 */
export function rankEntries(entries: readonly PanelEntry[], words: string): PanelEntry[] {
  const needle = words.trim().toLowerCase()
  const ranked: { entry: PanelEntry; rank: number; index: number }[] = []
  entries.forEach((entry, index) => {
    const name = bareName(entry.name)
    let rank: number
    if (name === needle) {
      rank = 0
    } else if (name.startsWith(needle)) {
      rank = 1
    } else if (name.includes(needle)) {
      rank = 2
    } else if (entry.description.toLowerCase().includes(needle)) {
      rank = 3
    } else {
      return
    }
    ranked.push({ entry, rank, index })
  })
  return ranked.sort((a, b) => a.rank - b.rank || a.index - b.index).map(({ entry }) => entry)
}
