import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { designTokensFor } from '../platform/designTokens'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { formItem } from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { StudioNewResource } from './StudioNewResource'
import { text } from '../test/texts'

function renderButton() {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <StudioNewResource application="App" resources={[]} onCreated={vi.fn()} />
      </TextProvider>
    </ThemeModeProvider>,
  )
}

describe('the New resource dialog', () => {
  withAntdStyles()

  it('spaces its kind and name fields spacing-lg apart, with no space below each field', async () => {
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.newResource.button') }))
    await screen.findByRole('dialog')

    const kind = formItem(screen.getByRole('combobox', { name: text('shell.studio.newResource.kind') }))
    const name = formItem(screen.getByRole('textbox', { name: text('shell.studio.newResource.name') }))
    const { spacing } = designTokensFor('light')

    expect(kind.parentElement).toBe(name.parentElement)
    expect(kind.parentElement).toHaveStyle({ gap: `${spacing.lg}px` })
    expect(getComputedStyle(kind).getPropertyValue('--ant-form-item-margin-bottom')).toBe('0px')
    expect(getComputedStyle(name).getPropertyValue('--ant-form-item-margin-bottom')).toBe('0px')
  })

  it('marks its kind and name fields required, and the mark is hidden from screen readers', async () => {
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.newResource.button') }))
    await screen.findByRole('dialog')

    for (const [input, label] of [
      [screen.getByRole('combobox', { name: text('shell.studio.newResource.kind') }), 'Kind'],
      [screen.getByRole('textbox', { name: text('shell.studio.newResource.name') }), 'Name'],
    ] as const) {
      const labelElement = formItem(input).querySelector('label')
      expect(labelElement?.textContent).toBe(`${label}*`)
      expect(labelElement?.querySelector('[aria-hidden="true"]')?.textContent).toBe('*')
      expect(input).toHaveAttribute('aria-required', 'true')
    }
  })
})
