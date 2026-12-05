import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { identityFrameTexts, identityLegal } from '../designSystem/fixtures'
import { designTokensFor } from '../platform/designTokens'
import { defaultOrganizationName } from '../platform/OrganizationHeading'
import { ThemeModeProvider } from '../platform/theme'
import { buttonColor, buttonVariant, cards, formItem, formMessages } from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { SignInPage } from './SignInPage'
import type { SignInContext } from './signInContext'

const context: SignInContext = {
  page: 'signIn',
  title: 'Sign in',
  realmName: 'Contoso',
  providers: [{ alias: 'contoso', label: 'Contoso ID', loginUrl: '/broker/contoso' }],
  accounts: true,
  username: 'alex.morgan@contoso.example',
  loginAction: '/realms/contoso/login-actions/authenticate',
  rememberMe: true,
  forgotPasswordUrl: '/realms/contoso/reset-credentials',
  locale: 'en',
  locales: [
    { tag: 'en', label: 'English', url: '/en' },
    { tag: 'vi', label: 'Tiếng Việt', url: '/vi' },
  ],
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: {
    continueWith: 'Continue with {provider}',
    providerOnly: 'Your organization signs in only with {provider}.',
    or: 'or',
    username: 'Email or username',
    password: 'Password',
    usernameRequired: 'Enter your email or username.',
    passwordRequired: 'Enter your password.',
    forgotPassword: 'Forgot password?',
    keepSignedIn: 'Keep me signed in',
    signIn: 'Sign in',
  },
}

const twoProviders: SignInContext = {
  ...context,
  providers: [
    { alias: 'contoso', label: 'Contoso ID', loginUrl: '/broker/contoso' },
    { alias: 'fabrikam', label: 'Fabrikam ID', loginUrl: '/broker/fabrikam' },
  ],
}

function card(container: HTMLElement) {
  return cards(container)[0]
}

function form(container: HTMLElement) {
  return container.querySelector('form') as HTMLFormElement
}

describe('SignInPage', () => {
  it("draws the organization's name beside a 32 px mark above the card", () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    const heading = screen.getByTestId('organization-heading')
    expect(within(heading).getByText('Contoso', { exact: true })).toBeVisible()
    const mark = heading.querySelector('[aria-hidden="true"]')
    expect(mark).toHaveStyle({ width: '32px', height: '32px' })
  })

  it('draws Axis in the heading when the realm has no display name', () => {
    const { realmName: _realmName, ...unnamed } = context
    render(<SignInPage context={unnamed} />, { wrapper: ThemeModeProvider })

    expect(
      within(screen.getByTestId('organization-heading')).getByText(defaultOrganizationName, { exact: true }),
    ).toBeVisible()
  })

  it('shows the title "Sign in" without the organization\'s name under it', () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.getByRole('heading', { name: context.title })).toBeInTheDocument()
    const names = screen.queryAllByText('Contoso', { exact: true })
    expect(names).toHaveLength(1)
    expect(screen.getByTestId('organization-heading')).toContainElement(names[0])
  })

  it('draws the field labels at weight 500 in the muted colour', () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    const style = { fontWeight: '500', color: designTokensFor('light').colour.textMuted }
    expect(screen.getByText('Email or username')).toHaveStyle(style)
    expect(screen.getByText(context.texts.password, { exact: true })).toHaveStyle(style)
  })

  it('spaces the username, the password and the Sign in button 24px apart, the password label with its input', () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    const username = formItem(screen.getByRole('textbox', { name: 'Email or username' }))
    const password = formItem(screen.getByLabelText(context.texts.password, { exact: true }))
    const stack = username.parentElement
    expect(password.parentElement?.parentElement).toBe(stack)
    expect(screen.getByRole('button', { name: context.texts.signIn }).parentElement).toBe(stack)
    expect(stack).toHaveStyle({ gap: `${designTokensFor('light').spacing.lg}px` })
  })

  it('puts "Forgot password?" on the row of the password label, outside the label', () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    const label = screen.getByText(context.texts.password, { exact: true })
    const link = screen.getByRole('link', { name: 'Forgot password?' })
    expect(label.parentElement).toContainElement(link)
    expect(label).not.toContainElement(link)
    expect(screen.getByLabelText(context.texts.password, { exact: true })).toHaveAttribute('name', 'password')
  })

  it('draws every provider button as a secondary button, the lone one too', () => {
    const { rerender } = render(<SignInPage context={twoProviders} />, { wrapper: ThemeModeProvider })

    for (const button of screen.getAllByRole('button', { name: /^Continue with / })) {
      expect(buttonColor(button)).toBe('default')
      expect(buttonVariant(button)).toBe('outlined')
    }
    rerender(<SignInPage context={{ ...context, accounts: false }} />)
    const lone = screen.getByRole('button', { name: 'Continue with Contoso ID' })
    expect(buttonColor(lone)).toBe('default')
    expect(buttonVariant(lone)).toBe('outlined')
  })

  it('draws the Sign in button as the finish button, a solid primary fill', () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    const signIn = screen.getByRole('button', { name: context.texts.signIn })
    expect(buttonColor(signIn)).toBe('primary')
    expect(buttonVariant(signIn)).toBe('solid')
  })

  it('lists the provider, then "or" and a form that posts to the login address', () => {
    const { container } = render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.getByRole('button', { name: 'Continue with Contoso ID' })).toBeInTheDocument()
    expect(screen.getByText(context.texts.or)).toBeInTheDocument()
    const element = form(container)
    expect(element.getAttribute('method')).toBe('post')
    expect(element.getAttribute('action')).toBe(context.loginAction)
    expect(element.querySelector('input[name=username]')).not.toBeNull()
    expect(element.querySelector('input[name=password]')).not.toBeNull()
    expect(element.querySelector('input[name=rememberMe]')).not.toBeNull()
    expect(element.querySelector('input[name=credentialId][type=hidden]')).toHaveValue('')
  })

  it("shows the error as the account form's message, before its fields, and keeps the username", () => {
    const { container } = render(
      <SignInPage context={{ ...context, error: 'Invalid email, username or password.' }} />,
      { wrapper: ThemeModeProvider },
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Invalid email, username or password.')
    expect(alert.closest('form')).toBe(form(container))
    expect(
      alert.compareDocumentPosition(form(container).querySelector('input[name=username]') as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(form(container).querySelector('input[name=username]')).toHaveValue('alex.morgan@contoso.example')
  })

  it('shows only the provider button under a line that names it with one provider and no accounts', () => {
    const { container } = render(<SignInPage context={{ ...context, accounts: false }} />, {
      wrapper: ThemeModeProvider,
    })

    expect(screen.getByText('Your organization signs in only with Contoso ID.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Contoso ID' })).toBeInTheDocument()
    expect(screen.queryByText(context.texts.or)).not.toBeInTheDocument()
    expect(container.querySelector('form')).toBeNull()
    expect(within(card(container)).getAllByRole('button')).toHaveLength(1)
  })

  it('lists only the providers that the site allows', () => {
    render(<SignInPage context={{ ...twoProviders, site: { providers: ['fabrikam'], accounts: true } }} />, {
      wrapper: ThemeModeProvider,
    })

    expect(screen.getByRole('button', { name: 'Continue with Fabrikam ID' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continue with Contoso ID' })).not.toBeInTheDocument()
  })

  it('shows every provider and the form for a client that belongs to no site', () => {
    const { container } = render(<SignInPage context={twoProviders} />, { wrapper: ThemeModeProvider })

    expect(screen.getByRole('button', { name: 'Continue with Contoso ID' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Fabrikam ID' })).toBeInTheDocument()
    expect(container.querySelector('form')).not.toBeNull()
  })

  it('shows no form and no "or" when the site allows no accounts, though the realm does', () => {
    const { container } = render(
      <SignInPage context={{ ...twoProviders, site: { providers: ['fabrikam'], accounts: false } }} />,
      { wrapper: ThemeModeProvider },
    )

    expect(container.querySelector('form')).toBeNull()
    expect(screen.queryByText(context.texts.or)).not.toBeInTheDocument()
    expect(screen.getByText('Your organization signs in only with Fabrikam ID.')).toBeInTheDocument()
    expect(within(card(container)).getAllByRole('button')).toHaveLength(1)
  })

  it("shows Keycloak's notice in an info alert above the form", () => {
    const notice =
      'If the email or username matches an account, a link to set a new password has been sent to its email.'
    const { container } = render(<SignInPage context={{ ...context, notice }} />, { wrapper: ThemeModeProvider })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(notice)
    expect(within(alert).getByRole('img', { name: 'info-circle', hidden: true })).toBeInTheDocument()
    expect(alert.compareDocumentPosition(form(container)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no alert without a notice or an error', () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('leaves out the remember-me checkbox and the forgot-password link when the realm has none', () => {
    render(<SignInPage context={{ ...context, rememberMe: false, forgotPasswordUrl: undefined }} />, {
      wrapper: ThemeModeProvider,
    })

    expect(screen.queryByText('Keep me signed in')).not.toBeInTheDocument()
    expect(screen.queryByText('Forgot password?')).not.toBeInTheDocument()
  })

  it('submits the form natively once both fields are filled', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    await userEvent.type(screen.getByLabelText(context.texts.password), 'secret')
    await userEvent.click(screen.getByRole('button', { name: context.texts.signIn }))

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  })

  it('does not submit with the password empty', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    await userEvent.click(screen.getByRole('button', { name: context.texts.signIn }))

    expect(await screen.findByText('Enter your password.')).toBeInTheDocument()
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('SignInPage message look', () => {
  withAntdStyles()

  it('draws a required message 4px under its input, in a 14px font on a 20px line', async () => {
    render(<SignInPage context={context} />, { wrapper: ThemeModeProvider })

    await userEvent.click(screen.getByRole('button', { name: context.texts.signIn }))

    await screen.findByText('Enter your password.')
    expect(formMessages(screen.getByLabelText(context.texts.password))).toHaveStyle({
      marginTop: '4px',
      fontSize: '14px',
      lineHeight: '20px',
    })
  })
})
