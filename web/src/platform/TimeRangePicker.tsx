import { MinusOutlined } from '@ant-design/icons'
import { DatePicker, Flex, Select } from 'antd'
import dayjs from 'dayjs'
import { datePickerChevrons } from './datePickerChevrons'
import { datePattern } from './formatValue'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { clampBounds, presetBounds, utcToday, type TimeRangePreset, type TimeRangeValue } from './timeRange'

export interface TimeRangePickerProps {
  /** Presets the screen's data can draw, in order, followed automatically by Custom. */
  presets: readonly TimeRangePreset[]
  value: TimeRangeValue
  onChange: (next: TimeRangeValue) => void
  /** The UI locale, used to format dates in the Custom date pickers. */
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
 * in one `Select`, and shows two standard Axis `DatePicker`s (spreading `datePickerChevrons`, formatted with
 * `datePattern(locale, false)`) separated by an en dash while Custom is chosen. Keeps no outer margin, see
 * docs/reference/shared-widgets.md#the-rule.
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
  const { colour } = useDesignTokens()
  const label = ariaLabel ?? t('shell.timeRange.label')
  const anchor = maxDate ?? utcToday()
  const activeOption: TimeRangePreset | 'custom' = value.kind === 'custom' ? 'custom' : value.preset
  const format = datePattern(locale, false)

  const options: { value: TimeRangePreset | 'custom'; label: string }[] = [
    ...presets.map((preset) => ({
      value: preset as TimeRangePreset | 'custom',
      label: t(`shell.timeRange.preset.${preset}`),
    })),
    { value: 'custom', label: t('shell.timeRange.custom') },
  ]

  const handleSelectChange = (next: TimeRangePreset | 'custom') => {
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
      <Select<TimeRangePreset | 'custom'>
        data-testid={`${testId}-preset`}
        aria-label={label}
        style={{ minWidth: 140 }}
        value={activeOption}
        options={options}
        onChange={handleSelectChange}
      />
      {value.kind === 'custom' && (
        <Flex align="center" gap="small" data-testid={`${testId}-custom`}>
          <DatePicker
            {...datePickerChevrons}
            data-testid={`${testId}-from`}
            aria-label={t('shell.timeRange.from')}
            placeholder={t('shell.timeRange.from')}
            allowClear={false}
            format={format}
            style={{ width: 136 }}
            minDate={minDate ? dayjs(minDate) : undefined}
            maxDate={dayjs(value.to)}
            value={dayjs(value.from)}
            onChange={(date) => {
              if (date) {
                const nextFrom = date.format('YYYY-MM-DD')
                onChange({ kind: 'custom', ...clampBounds({ from: nextFrom, to: value.to }, minDate, maxDate) })
              }
            }}
          />
          <MinusOutlined aria-hidden="true" style={{ color: colour.textMuted, fontSize: 12 }} />
          <DatePicker
            {...datePickerChevrons}
            data-testid={`${testId}-to`}
            aria-label={t('shell.timeRange.to')}
            placeholder={t('shell.timeRange.to')}
            allowClear={false}
            format={format}
            style={{ width: 136 }}
            minDate={dayjs(value.from)}
            maxDate={maxDate ? dayjs(maxDate) : undefined}
            value={dayjs(value.to)}
            onChange={(date) => {
              if (date) {
                const nextTo = date.format('YYYY-MM-DD')
                onChange({ kind: 'custom', ...clampBounds({ from: value.from, to: nextTo }, minDate, maxDate) })
              }
            }}
          />
        </Flex>
      )}
    </Flex>
  )
}
