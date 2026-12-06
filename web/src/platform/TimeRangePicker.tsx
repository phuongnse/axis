import { DatePicker, Flex, Segmented } from 'antd'
import dayjs from 'dayjs'
import { datePickerChevrons } from './datePickerChevrons'
import { datePattern } from './formatValue'
import { useText } from './texts'
import { clampBounds, presetBounds, utcToday, type TimeRangePreset, type TimeRangeValue } from './timeRange'

export interface TimeRangePickerProps {
  /** Presets the screen's data can draw, in order, followed automatically by Custom. */
  presets: readonly TimeRangePreset[]
  value: TimeRangeValue
  onChange: (next: TimeRangeValue) => void
  /** The UI locale, used to format dates in the Custom range picker. */
  locale: string
  /** Earliest selectable calendar day (`YYYY-MM-DD`) in Custom. */
  minDate?: string
  /** Latest selectable calendar day (`YYYY-MM-DD`) in Custom, and anchor when switching from a preset to Custom. */
  maxDate?: string
  /** Accessible name for the picker group. Defaults to `shell.timeRange.label`. */
  ariaLabel?: string
  testId?: string
}

/**
 * Proposed: Shared time range picker for charts over time, see #5407. Shows the screen's presets followed by Custom
 * in one `Segmented` control, and shows Ant Design's `DatePicker.RangePicker` (with `datePickerChevrons` and the
 * locale's date format) beside it while Custom is chosen. Keeps no outer margin, see docs/reference/shared-widgets.md#the-rule.
 */
export function TimeRangePicker({
  presets,
  value,
  onChange,
  locale,
  minDate,
  maxDate,
  ariaLabel,
  testId = 'time-range-picker',
}: TimeRangePickerProps) {
  const t = useText()
  const label = ariaLabel ?? t('shell.timeRange.label')
  const anchor = maxDate ?? utcToday()
  const activeOption: TimeRangePreset | 'custom' = value.kind === 'custom' ? 'custom' : value.preset

  const options = [
    ...presets.map((preset) => ({
      value: preset as TimeRangePreset | 'custom',
      label: t(`shell.timeRange.preset.${preset}`),
    })),
    { value: 'custom' as const, label: t('shell.timeRange.custom') },
  ]

  const handleSegmentChange = (next: TimeRangePreset | 'custom') => {
    if (next === 'custom') {
      const initial =
        value.kind === 'custom'
          ? { from: value.from, to: value.to }
          : clampBounds(presetBounds(value.preset, anchor), minDate, maxDate)
      onChange({ kind: 'custom', ...initial })
      return
    }
    onChange({ kind: 'preset', preset: next })
  }

  return (
    <Flex wrap align="center" gap="small" role="group" aria-label={label} data-testid={testId}>
      <Segmented<TimeRangePreset | 'custom'>
        aria-label={label}
        value={activeOption}
        options={options}
        onChange={handleSegmentChange}
      />
      {value.kind === 'custom' && (
        <DatePicker.RangePicker
          {...datePickerChevrons}
          data-testid={`${testId}-custom`}
          allowClear={false}
          format={datePattern(locale, false)}
          placeholder={[t('shell.timeRange.from'), t('shell.timeRange.to')]}
          minDate={minDate ? dayjs(minDate) : undefined}
          maxDate={maxDate ? dayjs(maxDate) : undefined}
          value={[dayjs(value.from), dayjs(value.to)]}
          onChange={(dates) => {
            if (dates?.[0] && dates?.[1]) {
              onChange({
                kind: 'custom',
                from: dates[0].format('YYYY-MM-DD'),
                to: dates[1].format('YYYY-MM-DD'),
              })
            }
          }}
        />
      )}
    </Flex>
  )
}
