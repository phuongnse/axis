import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { identityFrameTexts, identityLegal, identitySignInContext } from '../designSystem/fixtures'
import { ThemeModeProvider } from '../platform/theme'
import { IdentityFrame } from './IdentityFrame'

const english = identitySignInContext.locales.find((locale) => locale.tag === 'en')!.label
const vietnamese = identitySignInContext.locales.find((locale) => locale.tag === 'vi')!.label

function renderFrame(frame = identitySignInContext) {
  return render(
    <IdentityFrame title={identitySignInContext.title} frame={frame}>
      <p>Body</p>
    </IdentityFrame>,
    { wrapper: ThemeModeProvider },
  )
}

describe('IdentityFrame', () => {
  it("lists each language in its own language and System, Light and Dark under the 'Language and theme' gear", async () => {
    renderFrame()

    await userEvent.click(screen.getByRole('button', { name: identityFrameTexts.languageAndTheme }))

    for (const name of [
      english,
      vietnamese,
      identityFrameTexts.system,
      identityFrameTexts.light,
      identityFrameTexts.dark,
    ]) {
      expect(await screen.findByRole('menuitemradio', { name })).toBeInTheDocument()
    }
    expect(screen.getByRole('menuitemradio', { name: english })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('link', { name: english })).toBeNull()
    expect(screen.queryByRole('link', { name: vietnamese })).toBeNull()
  })

  it('opens the page in the picked language', async () => {
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign })
    renderFrame()

    await userEvent.click(screen.getByRole('button', { name: identityFrameTexts.languageAndTheme }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: vietnamese }))

    expect(assign).toHaveBeenCalledWith('#vi')
  })

  it('switches the theme at once without leaving the page', async () => {
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign })
    renderFrame()

    await userEvent.click(screen.getByRole('button', { name: identityFrameTexts.languageAndTheme }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: identityFrameTexts.dark }))
    await userEvent.click(screen.getByRole('button', { name: identityFrameTexts.languageAndTheme }))

    expect(await screen.findByRole('menuitemradio', { name: identityFrameTexts.dark })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(assign).not.toHaveBeenCalled()
  })

  it("draws the legal line after the card with the links of the page's context", () => {
    renderFrame()

    const legal = screen.getByRole('navigation', { name: identityLegal.texts.legal })
    const links = within(legal).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      identityLegal.texts.privacy,
      identityLegal.texts.terms,
      identityLegal.texts.licences,
    ])
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#privacy', '#terms', '#licences'])
    expect(screen.getByText(`© ${new Date().getFullYear()} Axis`)).toBeInTheDocument()
    const title = screen.getByRole('heading', { name: identitySignInContext.title })
    expect(title.compareDocumentPosition(legal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the copyright alone when the context has no addresses', () => {
    renderFrame({ ...identitySignInContext, legal: { texts: identityLegal.texts } })

    expect(screen.getByText(`© ${new Date().getFullYear()} Axis`)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: identityLegal.texts.legal })).toBeNull()
  })
})
