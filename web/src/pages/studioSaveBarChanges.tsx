import type { ReactNode } from 'react'
import { NotSet } from '../platform/EmptyValue'
import { fillText } from '../platform/fillText'
import { booleanText } from '../platform/formatValue'
import { getAt, pointerSegments, type JsonPatchOperation } from '../platform/jsonPatch'
import type { SaveBarChange } from '../platform/SaveBar'
import type { StudioNames } from '../platform/studio'
import { textsOf } from '../platform/studioNames'
import { authoredText } from '../platform/texts'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIndex(segment: string): boolean {
  return /^(0|[1-9]\d*)$/.test(segment)
}

function humanizeSegment(segment: string): string {
  const words = segment
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[_-]+/g, ' ')
    .trim()
  return words === '' ? segment : words[0].toUpperCase() + words.slice(1).toLowerCase()
}

function resolveTextValue(
  value: unknown,
  labelTexts: Record<string, Record<string, string>>,
  names: StudioNames | undefined,
  locale: string,
): string | undefined {
  if (typeof value === 'string') {
    return value === '' ? undefined : value
  }
  if (isObject(value) && typeof value.textKey === 'string' && value.textKey !== '') {
    const held = labelTexts[value.textKey]?.[locale]
    if (held !== undefined && held !== '') {
      return held
    }
    if (names) {
      const stored = textsOf(names, value.textKey)[locale]
      if (stored !== undefined && stored !== '') {
        return stored
      }
    }
    return value.textKey
  }
  return undefined
}

function itemQualifier(
  item: unknown,
  labelTexts: Record<string, Record<string, string>>,
  names: StudioNames | undefined,
  locale: string,
): string | undefined {
  if (!isObject(item)) {
    return undefined
  }
  for (const key of ['label', 'title', 'name', 'id', 'path', 'event', 'role', 'entity']) {
    const resolved = resolveTextValue(item[key], labelTexts, names, locale)
    if (resolved !== undefined) {
      return resolved
    }
  }
  return undefined
}

function findTextKeyPointers(value: unknown, prefix = '', map = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findTextKeyPointers(item, `${prefix}/${index}`, map))
  } else if (isObject(value)) {
    if (typeof value.textKey === 'string' && value.textKey !== '' && !map.has(value.textKey)) {
      map.set(value.textKey, prefix)
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'textKey') {
        findTextKeyPointers(child, `${prefix}/${key}`, map)
      }
    }
  }
  return map
}

function formatStudioValue(
  raw: unknown,
  labelTexts: Record<string, Record<string, string>>,
  names: StudioNames | undefined,
  locale: string,
  t: (key: string) => string,
): ReactNode {
  if (raw === undefined || raw === null || raw === '') {
    return <NotSet />
  }
  if (typeof raw === 'boolean') {
    return booleanText(raw, t)
  }
  if (typeof raw === 'number') {
    return String(raw)
  }
  if (typeof raw === 'string') {
    return raw
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return <NotSet />
    }
    return raw.length === 1 ? t('shell.value.item') : fillText(t('shell.value.items'), { count: raw.length })
  }
  if (isObject(raw)) {
    if (typeof raw.textKey === 'string') {
      const resolved = resolveTextValue(raw, labelTexts, names, locale)
      return resolved ?? <NotSet />
    }
    const qualifier = itemQualifier(raw, labelTexts, names, locale)
    if (qualifier !== undefined) {
      return typeof raw.type === 'string' ? `${qualifier} (${raw.type})` : qualifier
    }
    const count = Object.keys(raw).length
    return count === 1 ? t('shell.value.field') : fillText(t('shell.value.fields'), { count })
  }
  return String(raw)
}

function describePath(
  kind: string,
  path: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labelTexts: Record<string, Record<string, string>>,
  names: StudioNames | undefined,
  locale: string,
  t: (key: string) => string,
): string {
  const segments = pointerSegments(path)
  if (segments.length === 0) {
    return authoredText(t, `shell.studio.kind.${kind}`) ?? humanizeSegment(kind)
  }
  const dotParts: string[] = []
  const qualifiers: string[] = []
  let currentAfter: unknown = after
  let currentBefore: unknown = before
  for (const segment of segments) {
    if (isIndex(segment)) {
      const index = Number(segment)
      const itemAfter = Array.isArray(currentAfter) ? currentAfter[index] : undefined
      const itemBefore = Array.isArray(currentBefore) ? currentBefore[index] : undefined
      const qualifier =
        itemQualifier(itemAfter, labelTexts, names, locale) ?? itemQualifier(itemBefore, labelTexts, names, locale)
      if (qualifier !== undefined) {
        qualifiers.push(qualifier)
      }
      currentAfter = itemAfter
      currentBefore = itemBefore
    } else {
      dotParts.push(segment)
      currentAfter = isObject(currentAfter) ? currentAfter[segment] : undefined
      currentBefore = isObject(currentBefore) ? currentBefore[segment] : undefined
    }
  }
  const fieldLabel =
    authoredText(t, `shell.studio.field.${kind}.${dotParts.join('.')}`) ??
    humanizeSegment(dotParts[dotParts.length - 1] ?? segments[segments.length - 1])
  return qualifiers.length > 0 ? `${fieldLabel} (${qualifiers.join(', ')})` : fieldLabel
}

/**
 * Proposed (#4253 Step 1): turns a Studio resource's unsaved patch, label texts and JSON syntax state into human-readable
 * entries for `SaveBar`'s changes list.
 */
export function studioSaveBarChanges({
  kind,
  before,
  after,
  patch,
  changedTexts,
  knownTexts,
  labelTexts,
  names,
  locale,
  jsonInvalid,
  t,
  onGoToPath,
  onGoToJson,
}: {
  kind: string
  before: Record<string, unknown>
  after: Record<string, unknown>
  patch: readonly JsonPatchOperation[]
  changedTexts: readonly { key: string; texts: Record<string, string> }[]
  knownTexts: (key: string) => Record<string, string>
  labelTexts: Record<string, Record<string, string>>
  names: StudioNames | undefined
  locale: string
  jsonInvalid: boolean
  t: (key: string) => string
  onGoToPath: (path: string) => void
  onGoToJson: () => void
}): SaveBarChange[] {
  const result: SaveBarChange[] = []
  if (jsonInvalid) {
    result.push({
      key: '#json',
      label: t('shell.studio.saveBar.json'),
      before: t('shell.studio.saveBar.validJson'),
      after: t('shell.studio.saveBar.invalidJson'),
      onGoTo: onGoToJson,
    })
  }
  for (const operation of patch) {
    const beforeValue = getAt(before, operation.path)
    const afterValue = operation.op === 'remove' ? undefined : operation.value
    result.push({
      key: `patch:${operation.op}:${operation.path}`,
      label: describePath(kind, operation.path, before, after, labelTexts, names, locale, t),
      before: formatStudioValue(beforeValue, labelTexts, names, locale, t),
      after: formatStudioValue(afterValue, labelTexts, names, locale, t),
      onGoTo: () => onGoToPath(operation.path),
    })
  }
  if (names) {
    const keyPointers = findTextKeyPointers(after)
    for (const { key, texts } of changedTexts) {
      const known = knownTexts(key)
      const pointer = keyPointers.get(key)
      const baseLabel = pointer
        ? describePath(kind, pointer, before, after, labelTexts, names, locale, t)
        : (authoredText(t, 'shell.studio.field.role.label') ?? 'Label')
      for (const loc of names.locales) {
        const prev = known[loc] ?? ''
        const next = texts[loc] ?? ''
        if (prev === next) {
          continue
        }
        result.push({
          key: `text:${key}:${loc}`,
          label: loc === locale ? baseLabel : `${baseLabel} (${loc})`,
          before: prev === '' ? <NotSet /> : prev,
          after: next === '' ? <NotSet /> : next,
          onGoTo: () => onGoToPath(pointer ?? ''),
        })
      }
    }
  }
  return result
}
