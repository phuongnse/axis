import { ConfigProvider, theme } from 'antd'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { antThemeFor } from './antTheme'
import { AxisAlert, type AlertKind } from './AxisAlert'
import { designTokensFor } from './designTokens'
import { withAntdStyles } from '../test/antdStyles'

const icons: Record<AlertKind, string> = {
  info: 'info-circle',
  success: 'check-circle',
  warning: 'exclamation-circle',
  error: 'close-circle',
}

describe.each(Object.entries(icons) as [AlertKind, string][])('the %s message', (kind, icon) => {
  it('is the alert role, holds its message and shows the kind icon', () => {
    render(<AxisAlert kind={kind} message="Kept" />)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Kept')
    expect(within(alert).getByRole('img', { name: icon, hidden: true })).toBeInTheDocument()
  })
})

describe('a message of three lines', () => {
  it('aligns the icon with the first line, in a box one line high', () => {
    const config = antThemeFor('light')
    const { fontSize, lineHeight } = theme.getDesignToken(config)
    render(
      <ConfigProvider theme={config}>
        <AxisAlert
          kind="info"
          message={
            <>
              First line.
              <br />
              Second line.
              <br />
              Third line.
            </>
          }
        />
      </ConfigProvider>,
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveStyle({ alignItems: 'flex-start' })
    const icon = within(alert).getByRole('img', { name: icons.info, hidden: true }).parentElement
    expect(icon).toHaveStyle({ height: `${fontSize * lineHeight}px`, display: 'flex', alignItems: 'center' })
  })
})

describe.each(['light', 'dark'] as const)('the icon colour in %s mode', (mode) => {
  withAntdStyles()

  it('draws the icon of each kind in that kind text colour', () => {
    const { colour } = designTokensFor(mode)
    const textColour: Record<AlertKind, string> = {
      info: colour.infoText,
      success: colour.successText,
      warning: colour.warningText,
      error: colour.dangerText,
    }
    for (const kind of Object.keys(icons) as AlertKind[]) {
      const { unmount } = render(
        <ConfigProvider theme={antThemeFor(mode)}>
          <AxisAlert kind={kind} message="Kept" />
        </ConfigProvider>,
      )
      const alert = screen.getByRole('alert')
      const icon = within(alert).getByRole('img', { name: icons[kind], hidden: true }).parentElement
      expect(icon).toHaveStyle({ color: textColour[kind] })
      unmount()
    }
  })
})

describe('AxisAlert focusRef', () => {
  it('holds the alert element, so a caller can focus it', () => {
    const focusRef = { current: null as HTMLElement | null }
    render(<AxisAlert kind="error" message="Kept" focusRef={focusRef} />)

    expect(focusRef.current).toBe(screen.getByRole('alert'))
  })
})
