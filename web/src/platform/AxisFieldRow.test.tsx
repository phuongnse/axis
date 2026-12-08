import { ConfigProvider, Form, Input } from 'antd'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AxisField } from './AxisField'
import { AxisFieldRow } from './AxisFieldRow'
import { requiredMark } from './requiredMark'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { stubWindowWidth } from '../test/windowWidth'

const texts = {}
const catalogs = [{ texts, fallbackTexts: texts }]

function renderRow() {
  render(
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          <Form layout="vertical" requiredMark={requiredMark}>
            <AxisFieldRow title="Characters" help="The fewest and the most characters.">
              <AxisField label="Minimum" help="At least." name="min">
                <Input />
              </AxisField>
              <AxisField label="Maximum" help="At most." name="max">
                <Input />
              </AxisField>
            </AxisFieldRow>
          </Form>
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
  const group = screen.getByRole('group', { name: 'Characters' })
  const row = screen.getByRole('textbox', { name: 'Minimum' }).closest('div[style*="flex-direction"]') as HTMLElement
  return { group, row }
}

describe('AxisFieldRow', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('puts its two fields in one row at desktop width', () => {
    stubWindowWidth(1280)

    const { group, row } = renderRow()

    expect(group).toHaveAccessibleDescription('The fewest and the most characters.')
    expect(group).toContainElement(row)
    expect(row).toContainElement(screen.getByRole('textbox', { name: 'Maximum' }))
    expect(row.style.flexDirection).toBe('row')
  })

  it('stacks its two fields below the narrow-width breakpoint', () => {
    stubWindowWidth(991)

    const { row } = renderRow()

    expect(row).toContainElement(screen.getByRole('textbox', { name: 'Maximum' }))
    expect(row.style.flexDirection).toBe('column')
  })

  it('draws fields that have no help of their own, so the pair takes one help and their boxes line up', () => {
    stubWindowWidth(1280)
    render(
      <ThemeModeProvider initialMode="light">
        <ConfigProvider theme={{ token: { motion: false } }}>
          <TextProvider catalogs={catalogs} development={false}>
            <Form layout="vertical" requiredMark={requiredMark}>
              <AxisFieldRow title="Characters" help="The fewest and the most characters.">
                <AxisField label="Minimum" help="" name="min">
                  <Input />
                </AxisField>
                <AxisField label="Maximum" help="" name="max">
                  <Input />
                </AxisField>
              </AxisFieldRow>
            </Form>
          </TextProvider>
        </ConfigProvider>
      </ThemeModeProvider>,
    )

    expect(screen.getByRole('textbox', { name: 'Minimum' })).not.toHaveAccessibleDescription()
    expect(screen.getByRole('textbox', { name: 'Maximum' })).not.toHaveAccessibleDescription()
    expect(screen.getByRole('group', { name: 'Characters' })).toHaveAccessibleDescription(
      'The fewest and the most characters.',
    )
  })

  it('requires help', () => {
    expect(
      // @ts-expect-error Every platform field group has help.
      <AxisFieldRow title="Characters">
        <Input />
      </AxisFieldRow>,
    ).toBeDefined()
  })
})
