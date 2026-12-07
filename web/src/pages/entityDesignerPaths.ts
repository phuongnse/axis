import { setAt } from '../platform/jsonPatch'

/**
 * Whether `path` is the name of a validation that an earlier validation also has, ignoring letter case, which is what
 * `AXC0343` reports. A validation's panel is opened by its name in the address, and that cannot tell two validations of
 * one name apart, so the JSON view shows such a path, see docs/reference/entity-designer.md#diagnostics.
 */
export function takenValidationName(value: unknown, path: string): boolean {
  const match = /^\/validations\/(\d+)\/name$/.exec(path)
  const validations = (value as { validations?: unknown } | null)?.validations
  if (match === null || !Array.isArray(validations)) {
    return false
  }
  const nameAt = (index: number) => {
    const name = (validations[index] as { name?: unknown } | null | undefined)?.name
    return typeof name === 'string' ? name.toLowerCase() : ''
  }
  const index = Number(match[1])
  const name = nameAt(index)
  return name !== '' && validations.slice(0, index).some((_, earlier) => nameAt(earlier) === name)
}

/** A text no resource holds, which marks the line of a pointer in the JSON the editor shows. */
const marker = '\u0000axis-line\u0000'

/**
 * The line, counted from 1, that the JSON view shows `pointer` at, in the draft laid out on two-space indents, as the
 * view shows it, see docs/reference/studio.md#references. It is `undefined` where the pointer's value cannot be found,
 * such as a pointer into a value that is not an object or an array.
 */
export function jsonLineOf(value: unknown, pointer: string): number | undefined {
  const marked = JSON.stringify(setAt(value, pointer, marker), null, 2)
  const line = marked.split('\n').findIndex((text) => text.includes(JSON.stringify(marker).slice(1, -1)))
  return line === -1 ? undefined : line + 1
}
