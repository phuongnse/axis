import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { designTokensFor } from '../platform/designTokens'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { buttonVariant, dialogBox } from '../test/antd'
import { text } from '../test/texts'
import { EntityMigrationQuestions } from './EntityMigrationQuestions'

describe('the rename question', () => {
  it('draws Cancel and Drop data as text buttons beside a solid Keep data', () => {
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          <EntityMigrationQuestions
            questions={[{ type: 'rename', from: 'a', to: 'b' }]}
            onDone={vi.fn()}
            onCancel={vi.fn()}
          />
        </TextProvider>
      </ThemeModeProvider>,
    )

    const buttons = ['Cancel', 'Drop data', 'Keep data'].map((name) => screen.getByRole('button', { name }))
    const [cancel, drop, keep] = buttons
    expect(buttonVariant(keep)).toBe('solid')
    expect(buttonVariant(cancel)).toBe('text')
    expect(buttonVariant(drop)).toBe('text')
    expect(drop).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
  })
})

describe('the removal question', () => {
  it('draws Drop data as a text button beside a solid Keep field, with no Cancel', () => {
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          <EntityMigrationQuestions
            questions={[{ type: 'remove', field: 'a', loadedIndex: 0 }]}
            onDone={vi.fn()}
            onCancel={vi.fn()}
          />
        </TextProvider>
      </ThemeModeProvider>,
    )

    expect(screen.queryByRole('button', { name: text('shell.studio.cancel') })).not.toBeInTheDocument()
    const [drop, keep] = ['Drop data', 'Keep field'].map((name) => screen.getByRole('button', { name }))
    expect(buttonVariant(keep)).toBe('solid')
    expect(buttonVariant(drop)).toBe('text')
    expect(drop).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
  })
})

describe('the dialog width', () => {
  function renderQuestion(question: Parameters<typeof EntityMigrationQuestions>[0]['questions'][number]) {
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          <EntityMigrationQuestions questions={[question]} onDone={vi.fn()} onCancel={vi.fn()} />
        </TextProvider>
      </ThemeModeProvider>,
    )
  }

  it('opens a convert question, which asks for an expression, at the medium width', () => {
    renderQuestion({ type: 'convert', origin: 'code', field: 'code', reason: 'type' })

    expect(dialogBox(screen.getByRole('dialog'))).toHaveStyle({
      width: `${designTokensFor('light').size.dialog.medium}px`,
    })
  })

  it('opens a rename question, which has no field, at the small width', () => {
    renderQuestion({ type: 'rename', from: 'a', to: 'b' })

    expect(dialogBox(screen.getByRole('dialog'))).toHaveStyle({
      width: `${designTokensFor('light').size.dialog.small}px`,
    })
  })
})
