import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, type RefObject } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { identityFrameTexts, identityLegal } from '../designSystem/fixtures'
import { cards } from '../test/antd'
import { CardPage } from './CardPage'
import { designTokensFor } from './designTokens'
import { ThemeModeProvider } from './theme'
import { TextContext } from './texts'
import { text } from '../test/texts'

const texts = new Map<string, string>([
  ['shell.preferences.label', identityFrameTexts.languageAndTheme],
  ['shell.locale.label', identityFrameTexts.language],
  ['shell.locale.en', text('shell.locale.en')],
  ['shell.locale.vi', text('shell.locale.vi')],
  ['shell.theme.label', identityFrameTexts.theme],
  ['shell.theme.system', identityFrameTexts.system],
  ['shell.theme.light', identityFrameTexts.light],
  ['shell.theme.dark', identityFrameTexts.dark],
])

function renderPage({
  organization,
  titleRef,
  onLocaleChange = vi.fn(),
}: { organization?: string; titleRef?: RefObject<HTMLElement | null>; onLocaleChange?: () => void } = {}) {
  return render(
    <TextContext.Provider value={(key) => texts.get(key) ?? key}>
      <CardPage
        organization={organization}
        title="Welcome back"
        titleRef={titleRef}
        preferences={{ locales: ['en', 'vi'], locale: 'en', onLocaleChange }}
        legal={identityLegal}
      >
        <p>Card body</p>
      </CardPage>
    </TextContext.Provider>,
    { wrapper: ThemeModeProvider },
  )
}

describe('CardPage', () => {
  it("draws the organization's heading, and Axis when no name is given", () => {
    const { unmount } = renderPage({ organization: 'Contoso' })
    expect(screen.getByTestId('organization-heading')).toHaveTextContent('Contoso')
    unmount()

    renderPage()
    expect(screen.getByTestId('organization-heading')).toHaveTextContent(text('shell.title'))
  })

  it('moves the focus to the title through titleRef', () => {
    const titleRef = createRef<HTMLElement>()
    renderPage({ titleRef })

    titleRef.current?.focus()

    expect(screen.getByRole('heading', { name: 'Welcome back' })).toHaveFocus()
  })

  it('draws the title above the children in the card', () => {
    const { container } = renderPage()

    const card = cards(container)[0]
    expect(card).toContainElement(screen.getByRole('heading', { name: 'Welcome back' }))
    expect(card).toContainElement(screen.getByText('Card body'))
  })

  it("draws the 'Language and theme' button and tells which language is picked", async () => {
    const onLocaleChange = vi.fn()
    renderPage({ onLocaleChange })

    await userEvent.click(screen.getByRole('button', { name: identityFrameTexts.languageAndTheme }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: text('shell.locale.vi') }))

    expect(onLocaleChange).toHaveBeenCalledWith('vi')
  })

  it('makes the card and the legal line as wide as the small dialog size token', () => {
    const { container } = renderPage()
    const width = `${designTokensFor('light').size.dialog.small}px`

    expect(cards(container)[0]).toHaveStyle({ maxWidth: width })
    expect(screen.getByTestId('card-page-legal')).toHaveStyle({ maxWidth: width })
  })

  it("draws no 'Language and theme' button and no legal line when the frame has its own", () => {
    render(
      <TextContext.Provider value={(key) => texts.get(key) ?? key}>
        <CardPage title="Welcome back">
          <p>Card body</p>
        </CardPage>
      </TextContext.Provider>,
      { wrapper: ThemeModeProvider },
    )

    expect(screen.queryByRole('button', { name: identityFrameTexts.languageAndTheme })).not.toBeInTheDocument()
    expect(screen.queryByTestId('card-page-legal')).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: identityLegal.texts.legal })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.getByText('Card body')).toBeInTheDocument()
  })

  it('draws the legal line after the card, with the copyright and the links', () => {
    const { container } = renderPage()

    const card = cards(container)[0]
    const legal = screen.getByRole('navigation', { name: identityLegal.texts.legal })
    expect(card.compareDocumentPosition(legal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText(`© ${new Date().getFullYear()} Axis`)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: identityLegal.texts.privacy })).toHaveAttribute('href', '#privacy')
    expect(screen.getByRole('link', { name: identityLegal.texts.terms })).toHaveAttribute('href', '#terms')
    expect(screen.getByRole('link', { name: identityLegal.texts.licences })).toHaveAttribute('href', '#licences')
  })
})
