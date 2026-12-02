import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { identityResetPasswordContext } from '../designSystem/fixtures'
import { ThemeModeProvider } from '../platform/theme'
import { ResetPasswordPage } from './ResetPasswordPage'
import type { ResetPasswordContext } from './signInContext'

const context: ResetPasswordContext = {
  ...identityResetPasswordContext,
  realmName: 'Contoso',
  loginAction: '/reset?code=1',
  loginUrl: '/sign-in?client=axis',
}

describe('ResetPasswordPage', () => {
  it('asks for the email or username under the title and the organization', () => {
    render(<ResetPasswordPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.getByText('Reset your password')).toBeInTheDocument()
    expect(screen.getByText('Contoso')).toBeInTheDocument()
    expect(screen.getByLabelText('Email or username')).toHaveValue(context.username)
    expect(screen.getByRole('button', { name: 'Send link' })).toBeInTheDocument()
  })

  it('posts username to the login action as a real form', () => {
    const { container } = render(<ResetPasswordPage context={context} />, { wrapper: ThemeModeProvider })
    const form = container.querySelector('form') as HTMLFormElement

    expect(form).toHaveAttribute('method', 'post')
    expect(form).toHaveAttribute('action', '/reset?code=1')
    expect(form.querySelector('input[name="username"]')).toHaveValue(context.username)
  })

  it('links "Back to sign in" to the login address', () => {
    render(<ResetPasswordPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/sign-in?client=axis')
  })

  it('asks for the username before it posts', async () => {
    render(<ResetPasswordPage context={{ ...context, username: undefined }} />, { wrapper: ThemeModeProvider })

    await userEvent.click(screen.getByRole('button', { name: 'Send link' }))

    await waitFor(() => expect(screen.getByText(context.texts.usernameRequired)).toBeInTheDocument())
  })

  it('shows an error first in the form, before the intro text', () => {
    render(<ResetPasswordPage context={{ ...context, error: 'Invalid username.' }} />, { wrapper: ThemeModeProvider })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Invalid username.')
    expect(alert.closest('form')).not.toBeNull()
    expect(
      alert.compareDocumentPosition(screen.getByText(context.texts.message)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(alert.closest('form')).toBe(screen.getByText(context.texts.message).closest('form'))
  })

  it('shows no alert without an error', () => {
    render(<ResetPasswordPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
