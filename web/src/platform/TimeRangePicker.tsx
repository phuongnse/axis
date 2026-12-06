import { MinusOutlined } from '@ant-design/icons'
import { DatePicker, Flex, Select } from 'antd'
import dayjs from 'dayjs'
import { datePickerChevrons } from './datePickerChevrons'
import { datePattern } from './formatValue'
import { presetRange, type TimeRange, type TimeRangePreset } from './timeRange'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

const dayFormat = 'YYYY-MM-DD'

/**
 * The span of days that a chart over time shows: a select of `presets` and Custom, and while Custom is chosen a start
 * and an end date, see docs/reference/shared-widgets.md#which-widget. Choosing a preset gives its resolved dates, and
 * choosing Custom keeps the dates of the span chosen before. Each date is limited by the other and by `minDate` and
 * `maxDate`. The widget keeps no outer margin. `useTimeRange` keeps the span in the address.
 */
export function TimeRangePicker({
  value,
  onChange,
  presets,
  minDate,
  maxDate,
  locale,
}: {
  value: TimeRange
  onChange: (next: TimeRange) => void
  presets: readonly TimeRangePreset[]
  minDate: string
  maxDate: string
  locale: string
}) {
  const t = useText()
  const { colour } = useDesignTokens()
  const format = datePattern(locale, false)
  return (
    <Flex role="group" aria-label={t('shell.timeRange.label')} gap="small" align="center" wrap>
      <Select
        aria-label={t('shell.timeRange.label')}
        virtual={false}
        style={{ minWidth: 140 }}
        value={value.preset}
        options={[
          ...presets.map((preset) => ({ value: preset, label: t(`shell.timeRange.preset.${preset}`) })),
          { value: 'custom', label: t('shell.timeRange.custom') },
        ]}
        onChange={(choice: TimeRangePreset | 'custom') =>
          onChange(
            choice === 'custom'
              ? { preset: 'custom', from: value.from, to: value.to }
              : { preset: choice, ...presetRange(choice, minDate, maxDate) },
          )
        }
      />
      {value.preset === 'custom' && (
        <>
          <DatePicker
            {...datePickerChevrons}
            aria-label={t('shell.timeRange.from')}
            style={{ width: 136 }}
            allowClear={false}
            format={format}
            value={dayjs(value.from)}
            minDate={dayjs(minDate)}
            maxDate={dayjs(value.to)}
            onChange={(date) => date && onChange({ ...value, from: date.format(dayFormat) })}
          />
          <MinusOutlined aria-hidden style={{ color: colour.textMuted }} />
          <DatePicker
            {...datePickerChevrons}
            aria-label={t('shell.timeRange.to')}
            style={{ width: 136 }}
            allowClear={false}
            format={format}
            value={dayjs(value.to)}
            minDate={dayjs(value.from)}
            maxDate={dayjs(maxDate)}
            onChange={(date) => date && onChange({ ...value, to: date.format(dayFormat) })}
          />
        </>
      )}
    </Flex>
  )
}
