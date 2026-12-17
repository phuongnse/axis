import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text, type TextKey } from '../test/texts'
import { colourTokens } from './designTokens'
import type { RunState } from './inspection'
import { StateBadge } from './StateBadge'
import type { StatusTone } from './StatusTag'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

type ColourName = keyof typeof colourTokens

const catalogs = [{ texts: platformEnglish, fallbackTexts: platformEnglish }]

/** Each run state, the key of its words, its tone and the icon colour of that tone, as the process graph's rules say. */
const states: [RunState, TextKey, StatusTone, ColourName][] = [
  ['done', 'shell.inspector.runStates.done', 'success', 'successText'],
  ['running', 'shell.inspector.runStates.running', 'progress', 'infoText'],
  ['waitingForEvent', 'shell.inspector.runStates.waitingForEvent', 'progress', 'infoText'],
  ['waitingForPerson', 'shell.inspector.runStates.waitingForPerson', 'attention', 'warningText'],
  ['waiting', 'shell.inspector.runStates.waiting', 'neutral', 'infoText'],
  ['failed', 'shell.inspector.runStates.failed', 'danger', 'dangerText'],
  ['cancelled', 'shell.inspector.runStates.cancelled', 'muted', 'textMuted'],
]

function renderBadge(state: RunState | undefined) {
  return render(
    <ThemeModeProvider initialMode="light">
      <TextProvider catalogs={catalogs} development={false}>
        <StateBadge state={state} />
      </TextProvider>
    </ThemeModeProvider>,
  )
}

describe('StateBadge', () => {
  it.each(states)('draws %s in its tone, with its words as its name', (state, key, tone, iconColour) => {
    renderBadge(state)

    const badge = screen.getByRole('img', { name: text(key) })

    expect(badge).toHaveAttribute('data-tone', tone)
    expect(badge).toHaveStyle({ color: colourTokens[iconColour].light, background: colourTokens.surface.light })
  })

  it('draws an icon on the disc', () => {
    renderBadge('done')

    expect(
      screen.getByRole('img', { name: text('shell.inspector.runStates.done') }).querySelector('.anticon'),
    ).toBeInTheDocument()
  })

  it('draws nothing for a step that was not reached', () => {
    const { container } = renderBadge(undefined)

    // The theme provider's own style element is the only thing in the container.
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(container.querySelectorAll('*:not(style)')).toHaveLength(0)
  })
})
