import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { ownQueryEntries } from './tableQuery'

/** The presets of a time range, the span of days that a chart over time shows. */
export type TimeRangePreset = '1d' | '3d' | '7d' | '30d' | '3m'

/** A chosen span: a preset or a custom one, with its first and last day as `YYYY-MM-DD`, both included. */
export interface TimeRange {
  preset: TimeRangePreset | 'custom'
  from: string
  to: string
}

const dayFormat = 'YYYY-MM-DD'
const names = ['range', 'from', 'to']

/** Today's date in UTC as `YYYY-MM-DD`, the browser's own clock. */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * The first and last day of `preset`, which ends on `maxDate`. `1d`, `3d`, `7d` and `30d` count back 0, 2, 6 and 29
 * days, and `3m` starts the day after the same date three months earlier. The first day is never before `minDate`. See
 * docs/reference/frontend.md#routing.
 */
export function presetRange(preset: TimeRangePreset, minDate: string, maxDate: string): { from: string; to: string } {
  const end = dayjs(maxDate)
  const start =
    preset === '3m' ? end.subtract(3, 'month').add(1, 'day') : end.subtract(Number.parseInt(preset) - 1, 'day')
  const from = start.format(dayFormat)
  return { from: from < minDate ? minDate : from, to: maxDate }
}

/** Whether `value` is a real calendar date written as `YYYY-MM-DD`. */
function isDay(value: string | null): value is string {
  return value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).format(dayFormat) === value
}

/** Writes `range` into a copy of `current`: other keys stay as they are, and the default preset writes nothing. */
function write(
  current: URLSearchParams,
  range: TimeRange,
  defaultPreset: TimeRangePreset,
  prefix: string,
): URLSearchParams {
  const next = new URLSearchParams(current)
  for (const name of names) {
    next.delete(prefix + name)
  }
  if (range.preset === 'custom') {
    next.append(`${prefix}from`, range.from)
    next.append(`${prefix}to`, range.to)
  } else if (range.preset !== defaultPreset) {
    next.append(`${prefix}range`, range.preset)
  }
  return next
}

/**
 * A chart's span of days, kept in the address as `?range=<preset>` or `?from=YYYY-MM-DD&to=YYYY-MM-DD`, see
 * docs/reference/frontend.md#routing. The query stays empty for `defaultPreset`. A preset that `presets` does not list, a
 * value that is not a date, a `from` after `to` and a date outside `minDate` and `maxDate` fall back to the default
 * and are rewritten without a history entry. `setRange` adds a history entry. Both keep the scroll position.
 * `prefix` goes before every address name. `presets` must be stable between renders.
 */
export function useTimeRange({
  presets,
  defaultPreset,
  minDate,
  maxDate,
  prefix = '',
}: {
  presets: readonly TimeRangePreset[]
  defaultPreset: TimeRangePreset
  minDate: string
  maxDate: string
  prefix?: string
}): { range: TimeRange; setRange: (next: TimeRange) => void } {
  const [searchParams, setSearchParams] = useSearchParams()
  const range = useMemo((): TimeRange => {
    const preset = searchParams.get(`${prefix}range`) as TimeRangePreset | null
    if (preset !== null && preset !== defaultPreset && presets.includes(preset)) {
      return { preset, ...presetRange(preset, minDate, maxDate) }
    }
    const from = searchParams.get(`${prefix}from`)
    const to = searchParams.get(`${prefix}to`)
    if (isDay(from) && isDay(to) && minDate <= from && from <= to && to <= maxDate) {
      return { preset: 'custom', from, to }
    }
    return { preset: defaultPreset, ...presetRange(defaultPreset, minDate, maxDate) }
  }, [searchParams, presets, defaultPreset, minDate, maxDate, prefix])

  useEffect(() => {
    const canonical = write(searchParams, range, defaultPreset, prefix)
    // Only this hook's own names are compared, so another hook on the page is never rewritten.
    if (ownQueryEntries(canonical, names, prefix) !== ownQueryEntries(searchParams, names, prefix)) {
      setSearchParams(canonical, { replace: true, preventScrollReset: true })
    }
  }, [searchParams, range, defaultPreset, prefix, setSearchParams])

  const setRange = useCallback(
    (next: TimeRange) => {
      setSearchParams(write(searchParams, next, defaultPreset, prefix), { preventScrollReset: true })
    },
    [searchParams, defaultPreset, prefix, setSearchParams],
  )

  return { range, setRange }
}
