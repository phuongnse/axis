import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LegalLine } from './LegalLine'
import type { LegalTexts } from './LegalLine'
import { ThemeModeProvider } from './theme'
import { text } from '../test/texts'

const texts: LegalTexts = {
  legal: text('shell.legal.label'),
  privacy: text('shell.legal.privacy'),
  terms: text('shell.legal.terms'),
  licences: text('shell.legal.licences'),
}

function renderLine(links: Parameters<typeof LegalLine>[0]['links']) {
  return render(<LegalLine copyright="© 2026 Axis" links={links} />, { wrapper: ThemeModeProvider })
}

describe('LegalLine', () => {
  it('shows the copyright first, then Privacy, Terms and Licences in the Legal landmark', () => {
    renderLine({ privacyUrl: '/privacy', termsUrl: '/terms', licencesUrl: '/licences', texts })

    const legal = screen.getByRole('navigation', { name: text('shell.legal.label') })
    const links = within(legal).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      text('shell.legal.privacy'),
      text('shell.legal.terms'),
      text('shell.legal.licences'),
    ])
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/privacy', '/terms', '/licences'])
    expect(
      screen.getByText('© 2026 Axis').compareDocumentPosition(legal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('leaves out Privacy and Terms when their addresses are not set', () => {
    renderLine({ licencesUrl: '/licences', texts })

    expect(screen.getByRole('link', { name: text('shell.legal.licences') })).toHaveAttribute('href', '/licences')
    expect(screen.queryByRole('link', { name: text('shell.legal.privacy') })).toBeNull()
    expect(screen.queryByRole('link', { name: text('shell.legal.terms') })).toBeNull()
  })

  it('shows the copyright alone when no address is set', () => {
    renderLine({ texts })

    expect(screen.getByText('© 2026 Axis')).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).toBeNull()
  })
})
