import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { designTokensFor } from './designTokens'
import { ProblemsButton } from './ProblemsButton'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { text } from '../test/texts'

function renderButton(count: number, onClick = vi.fn()) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <ProblemsButton count={count} onClick={onClick} data-testid="problems" />
      </TextProvider>
    </ThemeModeProvider>,
  )
  return onClick
}

describe('ProblemsButton', () => {
  it('reads "1 problem" for one problem', () => {
    renderButton(1)

    expect(screen.getByRole('button', { name: text('shell.studio.jsonView.problem') })).toBeInTheDocument()
  })

  it('reads the number for several problems', () => {
    renderButton(3)

    expect(
      screen.getByRole('button', { name: text('shell.studio.jsonView.problems', { count: 3 }) }),
    ).toHaveTextContent('3 problems')
  })

  it('is drawn in the danger tone', () => {
    renderButton(1)

    expect(screen.getByTestId('problems')).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
  })

  it('draws nothing at zero', () => {
    renderButton(0)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('calls onClick on a click', async () => {
    const onClick = renderButton(2)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.jsonView.problems', { count: 2 }) }))

    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
