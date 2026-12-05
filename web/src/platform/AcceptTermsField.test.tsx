import { Button, Form } from 'antd'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AcceptTermsField, DocumentLink, PrivacyNotice } from './AcceptTermsField'
import { designTokensFor } from './designTokens'
import { ThemeModeProvider } from './theme'
import { choiceBox, formMessages, hasFieldError, typographyOf } from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'

function renderField(documents: Parameters<typeof AcceptTermsField>[0]['documents'], finish = vi.fn()) {
  const { container } = render(
    <Form onFinish={finish}>
      <AcceptTermsField
        name="accept"
        text="I accept the {terms} and the {privacy}."
        documents={documents}
        requiredMessage="Accept the terms to continue."
      />
      <Button htmlType="submit">Submit</Button>
    </Form>,
    { wrapper: ThemeModeProvider },
  )
  return { container, finish }
}

const both = {
  terms: { label: 'Conditions', href: 'https://contoso.test/terms' },
  privacy: { label: 'Privacy notice', href: 'https://contoso.test/privacy' },
}

describe('AcceptTermsField', () => {
  it('starts unticked and names each document as a link that opens in a new tab', () => {
    renderField(both)

    expect(screen.getByRole('checkbox')).not.toBeChecked()
    const terms = screen.getByRole('link', { name: 'Conditions' })
    expect(terms).toHaveAttribute('href', 'https://contoso.test/terms')
    expect(terms).toHaveAttribute('target', '_blank')
    expect(terms).toHaveAttribute('rel', 'noopener noreferrer')
    const privacy = screen.getByRole('link', { name: 'Privacy notice' })
    expect(privacy).toHaveAttribute('href', 'https://contoso.test/privacy')
    expect(privacy).toHaveAttribute('target', '_blank')
    expect(privacy).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('marks itself with its message and does not finish the form when it is unticked', async () => {
    const { finish } = renderField(both)

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(screen.getByText('Accept the terms to continue.')).toBeInTheDocument())
    expect(hasFieldError(screen.getByRole('checkbox'))).toBe(true)
    expect(finish).not.toHaveBeenCalled()
  })

  it('draws the unticked box in dangerText after a refused submit, level with the first line', async () => {
    renderField(both)
    const box = choiceBox(screen.getByRole('checkbox'))
    expect(box.style.borderColor).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(box).toHaveStyle({ borderColor: designTokensFor('light').colour.dangerText }))
    expect(box).toHaveStyle({ alignSelf: 'flex-start' })

    await userEvent.click(screen.getByRole('checkbox'))

    await waitFor(() => expect(box.style.borderColor).toBe(''))
  })

  it('finishes the form once ticked', async () => {
    const { finish } = renderField(both)

    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1))
    expect(finish.mock.calls[0][0]).toEqual({ accept: true })
    expect(screen.queryByText('Accept the terms to continue.')).not.toBeInTheDocument()
  })

  it('draws each document link exactly as DocumentLink alone draws it', () => {
    const { unmount } = render(<DocumentLink {...both.terms} />, { wrapper: ThemeModeProvider })
    const alone = markupOf(screen.getByRole('link', { name: 'Conditions' }))
    unmount()

    renderField(both)

    expect(markupOf(screen.getByRole('link', { name: 'Conditions' }))).toEqual(alone)
  })

  it('shows a document with no address as plain text', () => {
    renderField({ ...both, privacy: { label: 'Privacy notice' } })

    expect(screen.getByRole('link', { name: 'Conditions' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Privacy notice' })).not.toBeInTheDocument()
    expect(screen.getByText(/I accept the/)).toHaveTextContent('I accept the Conditions and the Privacy notice.')
  })
})

/**
 * A link's tag, attributes and text. React numbers the generated CSS variable class by the link's place in the tree, so
 * that number is left out.
 */
function markupOf(link: HTMLElement) {
  return {
    tag: link.tagName,
    text: link.textContent,
    attributes: Array.from(link.attributes, ({ name, value }) => [
      name,
      name === 'class' ? value.replace(/css-var-[\w-]+/g, '') : value,
    ]),
  }
}

describe('DocumentLink', () => {
  it('draws a link in primaryText that opens its address in a new tab', () => {
    render(<DocumentLink label="Privacy notice" href="https://contoso.test/privacy" />, { wrapper: ThemeModeProvider })

    const link = screen.getByRole('link', { name: 'Privacy notice' })
    expect(link).toHaveAttribute('href', 'https://contoso.test/privacy')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveStyle({ color: designTokensFor('light').colour.primaryText })
  })

  it('draws the plain name, and no link, without an address', () => {
    render(<DocumentLink label="Privacy notice" />, { wrapper: ThemeModeProvider })

    expect(screen.getByText('Privacy notice')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('PrivacyNotice', () => {
  const privacy = { label: 'Privacy notice', href: 'https://contoso.test/privacy' }

  it('draws the sentence as a muted paragraph with the Privacy notice as a link', () => {
    render(<PrivacyNotice text="Your name is used, as the {privacy} says." privacy={privacy} />, {
      wrapper: ThemeModeProvider,
    })

    // The sentence's own text sits in the paragraph, so the text finds the typography box that holds it.
    const paragraph = typographyOf(screen.getByText(/Your name is used/))
    expect(paragraph).toHaveStyle({ color: designTokensFor('light').colour.textMuted, margin: '0px' })
    expect(paragraph).toHaveTextContent('Your name is used, as the Privacy notice says.')
    expect(screen.getByRole('link', { name: 'Privacy notice' })).toHaveAttribute('target', '_blank')
  })

  it('draws the Privacy notice exactly as DocumentLink alone draws it', () => {
    const { unmount } = render(<DocumentLink {...privacy} />, { wrapper: ThemeModeProvider })
    const alone = markupOf(screen.getByRole('link', { name: 'Privacy notice' }))
    unmount()

    render(<PrivacyNotice text="Your name is used, as the {privacy} says." privacy={privacy} />, {
      wrapper: ThemeModeProvider,
    })

    expect(markupOf(screen.getByRole('link', { name: 'Privacy notice' }))).toEqual(alone)
  })

  it('shows the plain name when the Privacy notice has no address', () => {
    render(<PrivacyNotice text="Your name is used, as the {privacy} says." privacy={{ label: 'Privacy notice' }} />, {
      wrapper: ThemeModeProvider,
    })

    expect(screen.getByText(/Your name is used/)).toHaveTextContent('Your name is used, as the Privacy notice says.')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('AcceptTermsField message look', () => {
  withAntdStyles()

  it('draws its required message 4px under the box, in a 14px font on a 20px line', async () => {
    renderField(both)

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await screen.findByText('Accept the terms to continue.')
    expect(formMessages(screen.getByRole('checkbox'))).toHaveStyle({
      marginTop: '4px',
      fontSize: '14px',
      lineHeight: '20px',
    })
  })
})
