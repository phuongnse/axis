import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import dayjs from 'dayjs'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { antConfigFor } from './antTheme'
import { datePattern } from './formatValue'
import { TextProvider } from './TextProvider'
import { TimeRangePicker } from './TimeRangePicker'
import { presetRange, type TimeRange, type TimeRangePreset } from './timeRange'
import { chooseDay, chooseOption, isDisabledDay } from '../test/antd'
import { platformCatalog, text } from '../test/texts'

const minDate = '2026-11-20'
const maxDate = '2026-12-06'
const presets: TimeRangePreset[] = ['7d', '30d']

function Stateful({ initial, onChange }: { initial: TimeRange; onChange?: (next: TimeRange) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <TimeRangePicker
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
      presets={presets}
      minDate={minDate}
      maxDate={maxDate}
      locale="en"
    />
  )
}

function renderPicker(onChange?: (next: TimeRange) => void) {
  render(
    <ConfigProvider {...antConfigFor('light')}>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <Stateful initial={{ preset: '7d', ...presetRange('7d', minDate, maxDate) }} onChange={onChange} />
      </TextProvider>
    </ConfigProvider>,
  )
  return screen.getByRole('group', { name: text('shell.timeRange.label') })
}

const shown = (day: string) => dayjs(day).format(datePattern('en', false))

describe('TimeRangePicker', () => {
  it('shows no dates while a preset is chosen', () => {
    const group = renderPicker()

    expect(within(group).queryByRole('textbox')).toBeNull()
  })

  it('gives the resolved dates of a preset that is chosen, never before the earliest day', async () => {
    const changes: TimeRange[] = []
    const group = renderPicker((next) => changes.push(next))

    await chooseOption(text('shell.timeRange.preset.30d'), group)

    expect(changes).toEqual([{ preset: '30d', from: minDate, to: maxDate }])
  })

  it('shows Start date and End date from the previous preset’s dates when Custom is chosen', async () => {
    const group = renderPicker()

    await chooseOption(text('shell.timeRange.custom'), group)

    expect(within(group).getByRole('textbox', { name: text('shell.timeRange.from') })).toHaveValue(shown('2026-11-30'))
    expect(within(group).getByRole('textbox', { name: text('shell.timeRange.to') })).toHaveValue(shown('2026-12-06'))
  })

  it('disables the days that Start date cannot take', async () => {
    const group = renderPicker()
    await chooseOption(text('shell.timeRange.custom'), group)

    await userEvent.click(within(group).getByRole('textbox', { name: text('shell.timeRange.from') }))

    expect(isDisabledDay('2026-11-19')).toBe(true)
    expect(isDisabledDay('2026-11-20')).toBe(false)
    expect(isDisabledDay('2026-12-06')).toBe(false)
    expect(isDisabledDay('2026-12-07')).toBe(true)
  })

  it('disables the days that End date cannot take', async () => {
    const group = renderPicker()
    await chooseOption(text('shell.timeRange.custom'), group)

    await userEvent.click(within(group).getByRole('textbox', { name: text('shell.timeRange.to') }))

    expect(isDisabledDay('2026-11-29')).toBe(true)
    expect(isDisabledDay('2026-11-30')).toBe(false)
    expect(isDisabledDay('2026-12-06')).toBe(false)
    expect(isDisabledDay('2026-12-07')).toBe(true)
  })

  it('gives the new date when a person picks a day', async () => {
    const changes: TimeRange[] = []
    const group = renderPicker((next) => changes.push(next))
    await chooseOption(text('shell.timeRange.custom'), group)
    await userEvent.click(within(group).getByRole('textbox', { name: text('shell.timeRange.from') }))

    await chooseDay('2026-12-02')

    expect(changes.at(-1)).toEqual({ preset: 'custom', from: '2026-12-02', to: '2026-12-06' })
  })
})
