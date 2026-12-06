import { useCallback, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router'

/**
 * Proposed: The named spans that `TimeRangePicker` offers, see #5407. A screen passes only the presets that match its
 * data's granularity and retention, such as `7d`, `30d`, `3m` and `12m` for daily usage kept for 13 months, or `1d`
 * and `3d` where hourly data exists.
 */
export type TimeRangePreset = '1d' | '3d' | '7d' | '30d' | '3m' | '12m'

/** Proposed: A chosen time range: either one of the screen's presets or an explicit inclusive calendar-day span. */
export type TimeRangeValue = { kind: 'preset'; preset: TimeRangePreset } | { kind: 'custom'; from: string; to: string }

/** Inclusive UTC calendar days (`YYYY-MM-DD`). */
export interface TimeRangeBounds {
  from: string
  to: string
}

const isoDay = /^\d{4}-\d{2}-\d{2}$/

/** Today's UTC calendar day as `YYYY-MM-DD`. */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10)
}

/** Whether `text` is a real calendar date in `YYYY-MM-DD` form. */
export function isIsoDay(text: string): boolean {
  if (!isoDay.test(text)) {
    return false
  }
  const [year, month, day] = text.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** Shifts a `YYYY-MM-DD` date by `delta` calendar days in UTC. */
export function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date + delta)).toISOString().slice(0, 10)
}

/**
 * Calendar date `months` earlier than `day` in UTC, clamping the day of month when the target month has fewer days
 * (for example, `2026-03-31` minus 1 month is `2026-02-28`).
 */
export function monthsAgo(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const targetFirst = new Date(Date.UTC(year, month - 1 - months, 1))
  const lastOfMonth = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth(), Math.min(date, lastOfMonth)))
    .toISOString()
    .slice(0, 10)
}

/** Clamps `bounds` to `[minDate, maxDate]` when given, keeping `from <= to`. */
export function clampBounds(bounds: TimeRangeBounds, minDate?: string, maxDate?: string): TimeRangeBounds {
  let { from, to } = bounds
  if (minDate && from < minDate) {
    from = minDate
  }
  if (maxDate && to > maxDate) {
    to = maxDate
  }
  if (minDate && to < minDate) {
    to = minDate
  }
  if (maxDate && from > maxDate) {
    from = maxDate
  }
  if (from > to) {
    from = to
  }
  return { from, to }
}

/**
 * Proposed: Inclusive `[from, to]` calendar days for a preset anchored at `anchor` (UTC today by default).
 * Day-based presets include `anchor` itself (`30d` is today and the 29 days before it, matching `GET /api/tenant/usage`).
 */
export function presetBounds(preset: TimeRangePreset, anchor: string = utcToday()): TimeRangeBounds {
  switch (preset) {
    case '1d':
      return { from: anchor, to: anchor }
    case '3d':
      return { from: addDays(anchor, -2), to: anchor }
    case '7d':
      return { from: addDays(anchor, -6), to: anchor }
    case '30d':
      return { from: addDays(anchor, -29), to: anchor }
    case '3m':
      return { from: monthsAgo(anchor, 3), to: anchor }
    case '12m':
      return { from: monthsAgo(anchor, 12), to: anchor }
  }
}

/** Resolves a preset or custom value into inclusive `[from, to]` bounds, clamped to `[minDate, maxDate]`. */
export function resolveTimeRange(
  value: TimeRangeValue,
  anchor: string = utcToday(),
  minDate?: string,
  maxDate?: string,
): TimeRangeBounds {
  const raw = value.kind === 'preset' ? presetBounds(value.preset, anchor) : { from: value.from, to: value.to }
  return clampBounds(raw, minDate, maxDate)
}

/**
 * Proposed: Reads a time range from the URL query (`${prefix}range`, or `${prefix}from` and `${prefix}to`), falling back
 * to `defaultPreset` when missing or invalid, see #5407.
 */
export function parseTimeRange(
  params: URLSearchParams,
  presets: readonly TimeRangePreset[],
  defaultPreset: TimeRangePreset,
  options: { prefix?: string; minDate?: string; maxDate?: string } = {},
): TimeRangeValue {
  const prefix = options.prefix ?? ''
  const from = params.get(`${prefix}from`)
  const to = params.get(`${prefix}to`)
  if (from && to && isIsoDay(from) && isIsoDay(to) && from <= to) {
    const clamped = clampBounds({ from, to }, options.minDate, options.maxDate)
    return { kind: 'custom', from: clamped.from, to: clamped.to }
  }
  const range = params.get(`${prefix}range`)
  if (range && (presets as readonly string[]).includes(range)) {
    return { kind: 'preset', preset: range as TimeRangePreset }
  }
  return { kind: 'preset', preset: defaultPreset }
}

/**
 * Proposed: Writes a time range into a copy of `params`, leaving the query clean when the default preset is active, and
 * keeping every other query parameter untouched.
 */
export function writeTimeRange(
  params: URLSearchParams,
  value: TimeRangeValue,
  defaultPreset: TimeRangePreset,
  prefix = '',
): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete(`${prefix}range`)
  next.delete(`${prefix}from`)
  next.delete(`${prefix}to`)
  if (value.kind === 'custom') {
    next.set(`${prefix}from`, value.from)
    next.set(`${prefix}to`, value.to)
  } else if (value.preset !== defaultPreset) {
    next.set(`${prefix}range`, value.preset)
  }
  return next
}

function ownRangeEntries(params: URLSearchParams, prefix: string): string {
  const names = [`${prefix}range`, `${prefix}from`, `${prefix}to`]
  const own = new URLSearchParams()
  for (const name of names) {
    for (const value of params.getAll(name)) {
      own.append(name, value)
    }
  }
  return own.toString()
}

/**
 * Proposed: Keeps a screen's chosen time range in the URL address, like `useTableView` keeps a table's view, so a reload
 * or a shared link opens the same span. Invalid or out-of-bounds values canonicalise without a history entry, and a user
 * change keeps the scroll position, see #5407.
 */
export function useTimeRange(
  presets: readonly TimeRangePreset[],
  defaultPreset: TimeRangePreset,
  options: { prefix?: string; minDate?: string; maxDate?: string; anchor?: string } = {},
): {
  value: TimeRangeValue
  bounds: TimeRangeBounds
  setValue: (next: TimeRangeValue) => void
} {
  const prefix = options.prefix ?? ''
  const { minDate, maxDate } = options
  const anchor = options.anchor ?? maxDate ?? utcToday()
  const [searchParams, setSearchParams] = useSearchParams()

  const value = useMemo(
    () => parseTimeRange(searchParams, presets, defaultPreset, { prefix, minDate, maxDate }),
    [searchParams, presets, defaultPreset, prefix, minDate, maxDate],
  )

  useEffect(() => {
    const canonical = writeTimeRange(searchParams, value, defaultPreset, prefix)
    if (ownRangeEntries(canonical, prefix) !== ownRangeEntries(searchParams, prefix)) {
      setSearchParams(canonical, { replace: true, preventScrollReset: true })
    }
  }, [searchParams, value, defaultPreset, prefix, setSearchParams])

  const setValue = useCallback(
    (next: TimeRangeValue) => {
      const clamped: TimeRangeValue =
        next.kind === 'custom' ? { kind: 'custom', ...clampBounds(next, minDate, maxDate) } : next
      setSearchParams(writeTimeRange(searchParams, clamped, defaultPreset, prefix), { preventScrollReset: true })
    },
    [searchParams, defaultPreset, prefix, minDate, maxDate, setSearchParams],
  )

  const bounds = useMemo(() => resolveTimeRange(value, anchor, minDate, maxDate), [value, anchor, minDate, maxDate])

  return { value, bounds, setValue }
}
