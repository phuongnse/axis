import { render, screen } from '@testing-library/react'
import { DatePicker } from 'antd'
import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'
import { designTokensFor } from './designTokens'
import { datePickerChevrons } from './datePickerChevrons'
import { ThemeModeProvider } from './theme'
import type { ThemeMode } from './themeMode'

// The picker's popup opens in the document, not in the render's container.
function renderIn(mode: ThemeMode) {
  return render(
    <ThemeModeProvider initialMode={mode}>
      <DatePicker open defaultValue={dayjs('2026-03-04')} {...datePickerChevrons} />
    </ThemeModeProvider>,
  )
}

describe.each(['light', 'dark'] as const)('an open date picker in %s mode', (mode) => {
  it.each([
    ['previous month', 'Previous month'],
    ['next month', 'Next month'],
  ])('draws the %s arrow as the chevron at 12 px in the muted text colour', (_, name) => {
    renderIn(mode)
    const icons = screen.getByRole('button', { name }).querySelectorAll('.anticon-down')

    expect(icons).toHaveLength(1)
    expect(icons[0]).toHaveStyle({ fontSize: '12px', color: designTokensFor(mode).colour.textMuted })
  })

  it("keeps Ant Design's double arrows, which jump a year", () => {
    renderIn(mode)

    expect(screen.getByRole('button', { name: 'Last year' }).querySelector('.anticon-down')).toBeNull()
    expect(screen.getByRole('button', { name: 'Next year' }).querySelector('.anticon-down')).toBeNull()
  })
})
