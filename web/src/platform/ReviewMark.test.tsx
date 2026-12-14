import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text, type TextKey } from '../test/texts'
import { colourTokens } from './designTokens'
import { ReviewMark, type ReviewMarkKind } from './ReviewMark'
import type { StatusTone } from './StatusTag'
import { toneIconColours } from './statusTones'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

const catalogs = [{ texts: platformEnglish, fallbackTexts: platformEnglish }]

/** Each kind, the key of its word and its tone, which gives the icon colour, as docs/reference/ai-authoring-in-studio.md says. */
const kinds: [ReviewMarkKind, TextKey, StatusTone][] = [
  ['blocking', 'shell.studio.aiRequest.finding.blocking', 'danger'],
  ['suggestion', 'shell.studio.aiRequest.finding.suggestion', 'attention'],
  ['met', 'shell.studio.aiRequest.outcome.met', 'success'],
  ['notMet', 'shell.studio.aiRequest.outcome.notMet', 'danger'],
  ['skipped', 'shell.studio.aiRequest.outcome.skipped', 'muted'],
]

function renderMark(kind: ReviewMarkKind) {
  render(
    <ThemeModeProvider initialMode="light">
      <TextProvider catalogs={catalogs} development={false}>
        <ReviewMark kind={kind} data-testid="review-mark" />
      </TextProvider>
    </ThemeModeProvider>,
  )
  return screen.getByTestId('review-mark')
}

describe('ReviewMark', () => {
  it.each(kinds)('leads a %s item with its word and a colon', (kind, key) => {
    const mark = renderMark(kind)

    expect(mark).toHaveAttribute('data-kind', kind)
    expect(mark.textContent).toBe(`${text(key)}:`)
  })

  it.each(kinds.map(([kind, , tone]) => [kind, tone] as const))(
    'draws the icon of a %s item hidden from assistive technology, in its tone',
    (kind, tone) => {
      const mark = renderMark(kind)
      const icon = mark.querySelector('[aria-hidden="true"]')

      expect(icon).toBeInTheDocument()
      expect(icon?.querySelector('.anticon')).toBeInTheDocument()
      expect(icon).toHaveStyle({ color: colourTokens[toneIconColours[tone]].light })
    },
  )

  it.each(kinds)('gives the word of a %s item no colour of its own', (kind) => {
    const mark = renderMark(kind)

    expect(mark.style.color).toBe('')
  })
})
