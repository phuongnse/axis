import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { platformCatalog, text } from '../test/texts'
import { AuthoringRequestStateTag } from './AuthoringRequestStateTag'
import { authoringRequestStates } from './authoringRequestStates'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import type { AuthoringRequestState } from './studio'

function renderTag(state: AuthoringRequestState) {
  return render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <AuthoringRequestStateTag state={state} testId="tag" />
      </TextProvider>
    </ThemeModeProvider>,
  )
}

describe('AuthoringRequestStateTag', () => {
  it.each(Object.keys(authoringRequestStates) as AuthoringRequestState[])(
    'draws a %s request as its word in its tone, naming the state',
    (state) => {
      renderTag(state)

      const tag = screen.getByTestId('tag')
      expect(tag.textContent).toBe(text(authoringRequestStates[state].word as Parameters<typeof text>[0]))
      expect(tag).toHaveAttribute('data-tone', authoringRequestStates[state].tone)
      expect(tag).toHaveAttribute('data-state', state)
    },
  )

  it('draws a blocked request as Blocked in the muted tone, and a fixing request as Working', () => {
    const { unmount } = renderTag('blocked')
    expect(screen.getByTestId('tag')).toHaveTextContent(text('shell.studio.aiRequest.state.blocked'))
    expect(screen.getByTestId('tag')).toHaveAttribute('data-tone', 'muted')
    unmount()

    renderTag('fixing')
    expect(screen.getByTestId('tag')).toHaveTextContent(text('shell.studio.aiRequest.state.working'))
    expect(screen.getByTestId('tag')).toHaveAttribute('data-state', 'fixing')
  })

  it('has no split state', () => {
    expect(Object.keys(authoringRequestStates)[0]).toBe('blocked')
    expect(Object.keys(authoringRequestStates)).not.toContain('split')
  })
})
