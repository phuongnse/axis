import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { identityUpdatePasswordContext } from '../designSystem/fixtures'
import { ThemeModeProvider } from '../platform/theme'
import type { UpdatePasswordContext } from './signInContext'
import { UpdatePasswordPage } from './UpdatePasswordPage'

const context: UpdatePasswordContext = {
  ...identityUpdatePasswordContext,
  realmName: 'Contoso',
  loginAction: '/set-password?code=1',
}

describe('UpdatePasswordPage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('asks for the new password twice under the title and the organization', () => {
    render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.getByText('Set your password')).toBeInTheDocument()
    expect(screen.getByText('Contoso')).toBeInTheDocument()
    expect(screen.getByLabelText('New password')).toBeInTheDocument()
    expect(screen.getByLabelText('Confirm password')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set password' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Back to sign in' })).not.toBeInTheDocument()
  })

  it('posts password-new, password-confirm and logout-sessions to the login action as a real form', () => {
    const { container } = render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })
    const form = container.querySelector('form') as HTMLFormElement

    expect(form).toHaveAttribute('method', 'post')
    expect(form).toHaveAttribute('action', '/set-password?code=1')
    expect(form.querySelector('input[name="password-new"]')).toHaveAttribute('type', 'password')
    expect(form.querySelector('input[name="password-confirm"]')).toHaveAttribute('type', 'password')
    expect(form.querySelector('input[name="logout-sessions"]')).toHaveValue('on')
  })

  it('posts when both passwords are filled and the same', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
    render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })

    await userEvent.type(screen.getByLabelText('New password'), 'S3cret!pass')
    await userEvent.type(screen.getByLabelText('Confirm password'), 'S3cret!pass')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  })

  it('shows that the passwords differ and does not post', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
    render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })

    await userEvent.type(screen.getByLabelText('New password'), 'S3cret!pass')
    await userEvent.type(screen.getByLabelText('Confirm password'), 'Other!pass')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))

    await waitFor(() => expect(screen.getByText(context.texts.passwordsDiffer)).toBeInTheDocument())
    expect(submit).not.toHaveBeenCalled()
  })

  it('asks for the new password before it posts', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
    render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })

    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))

    await waitFor(() => expect(screen.getByText(context.texts.newPasswordRequired)).toBeInTheDocument())
    expect(submit).not.toHaveBeenCalled()
  })

  it('posts cancel-aia=true from its own form, only for an application-initiated action', () => {
    const started = render(<UpdatePasswordPage context={{ ...context, appInitiated: true }} />, {
      wrapper: ThemeModeProvider,
    })
    const forms = started.container.querySelectorAll('form')
    expect(forms).toHaveLength(2)
    expect(forms[1]).toHaveAttribute('method', 'post')
    expect(forms[1]).toHaveAttribute('action', '/set-password?code=1')
    expect(forms[1].querySelector('input[name="cancel-aia"]')).toHaveValue('true')
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('name', 'cancel-aia')
    started.unmount()

    const invited = render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })
    expect(invited.container.querySelectorAll('form')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('skips the checks when it cancels', () => {
    const { container } = render(<UpdatePasswordPage context={{ ...context, appInitiated: true }} />, {
      wrapper: ThemeModeProvider,
    })
    const cancel = container.querySelectorAll('form')[1]

    expect(cancel.querySelector('input[name="password-new"]')).toBeNull()
    fireEvent.submit(cancel)

    expect(screen.queryByText(context.texts.newPasswordRequired)).not.toBeInTheDocument()
    expect(screen.queryByText(context.texts.passwordsDiffer)).not.toBeInTheDocument()
  })

  it('shows an error first in the form, before the intro text', () => {
    render(<UpdatePasswordPage context={{ ...context, error: 'Invalid password: minimum length 8.' }} />, {
      wrapper: ThemeModeProvider,
    })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Invalid password: minimum length 8.')
    expect(alert.closest('form')).not.toBeNull()
    expect(
      alert.compareDocumentPosition(screen.getByText(context.texts.message)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(alert.closest('form')).toBe(screen.getByText(context.texts.message).closest('form'))
  })

  it('shows no alert without an error', () => {
    render(<UpdatePasswordPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
