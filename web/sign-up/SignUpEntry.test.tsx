import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { designTokensFor } from '../src/platform/designTokens'
import { alertType, buttonColor, buttonVariant, formItem, isRequiredLabel } from '../src/test/antd'
import { withAntdStyles } from '../src/test/antdStyles'
import { SignUpEntry } from './SignUpEntry'
import { signUpTexts } from './texts'

// Web Crypto is unreliable under jsdom, so the solver answers at once. The end-to-end sign-up journey runs the real one.
const solveChallenge = vi.hoisted(() =>
  vi.fn((_challenge: string, _salt: string, _algorithm?: string, _max?: number) => ({
    promise: Promise.resolve({ number: 42, took: 1 }),
    controller: new AbortController(),
  })),
)
vi.mock('altcha-lib/v1', () => ({ solveChallenge }))

const applications = {
  applications: [
    {
      id: 'approvals',
      titles: { en: 'Approvals', vi: 'Phê duyệt' },
      descriptions: { en: 'Requests that move through approvers.', vi: 'Yêu cầu đi qua người phê duyệt.' },
    },
  ],
}

const documents = {
  terms: {
    version: '2026-11-01',
    urls: { en: 'https://axis.example.com/terms', vi: 'https://axis.example.com/vi/dieu-khoan' },
  },
  dpa: {
    version: '2026-11-01',
    urls: { en: 'https://axis.example.com/dpa', vi: 'https://axis.example.com/vi/xu-ly-du-lieu' },
  },
  privacy: {
    version: '2026-11-01',
    urls: { en: 'https://axis.example.com/privacy', vi: 'https://axis.example.com/vi/quyen-rieng-tu' },
  },
  licencesUrl: 'https://axis.example.com/licences',
}

const region = { tenantDomain: 'vn.example.com' }

function answer(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** A challenge for the n-th fetch, so a second fetch is told apart from the first. */
function challengeOf(n: number) {
  return {
    algorithm: 'SHA-256',
    challenge: `challenge-${n}`,
    maxnumber: 100000,
    salt: `salt-${n}?expires=4102444800`,
    signature: `signature-${n}`,
  }
}

function stubServer(
  subdomain: (name: string) => Response = () => answer({ free: true, reason: null }),
  signUp: () => Response = () => answer({ resend: 'token-1' }, 202),
  {
    applicationsAnswer = () => answer(applications),
    documentsAnswer = () => answer(documents),
    regionAnswer = () => answer(region),
    resendAnswer = () => new Response(null, { status: 202 }),
  }: {
    applicationsAnswer?: () => Response
    documentsAnswer?: () => Response
    regionAnswer?: () => Response
    resendAnswer?: () => Response
  } = {},
) {
  let challenges = 0
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/sign-up/challenge') {
      challenges += 1
      return answer(challengeOf(challenges))
    }
    if (input === '/api/sign-up/applications') {
      return applicationsAnswer()
    }
    if (input === '/api/sign-up/documents') {
      return documentsAnswer()
    }
    if (input === '/api/sign-up/region') {
      return regionAnswer()
    }
    if (input === '/api/sign-up' && init?.method === 'POST') {
      return signUp()
    }
    if (input === '/api/sign-up/resend' && init?.method === 'POST') {
      return resendAnswer()
    }
    return subdomain(decodeURIComponent(input.replace('/api/sign-up/subdomains/', '')))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function challengeFetches(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([input]) => input === '/api/sign-up/challenge')
}

/** The solved challenge that a sign-up call carries as altcha. */
function altchaOf(call: ReturnType<typeof signUpCalls>[number]) {
  return JSON.parse(atob((JSON.parse(String(call[1]?.body)) as { altcha: string }).altcha)) as unknown
}

function signUpCalls(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([input, init]) => input === '/api/sign-up' && init?.method === 'POST')
}

function resendCalls(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([input, init]) => input === '/api/sign-up/resend' && init?.method === 'POST')
}

function subdomainStatus(name = 'Subdomain') {
  return within(formItem(screen.getByRole('textbox', { name }))).getByRole('status')
}

const fieldNames = {
  en: {
    fullName: 'Full name',
    email: 'Work email',
    businessName: 'Business name',
    subdomain: 'Subdomain',
    free: 'This subdomain is free.',
  },
  vi: {
    fullName: 'Họ và tên',
    email: 'Email công việc',
    businessName: 'Tên doanh nghiệp',
    subdomain: 'Tên miền phụ',
    free: 'Tên miền phụ này còn trống.',
  },
}

/** Fills every field but the application, and waits until the subdomain check says the name is free. */
async function fillForm(user: ReturnType<typeof userEvent.setup>, names = fieldNames.en) {
  await user.type(screen.getByRole('textbox', { name: names.fullName }), 'Ana Nguyen')
  await user.type(screen.getByRole('textbox', { name: names.email }), 'ana@example.com')
  await user.type(screen.getByRole('textbox', { name: names.businessName }), 'Acme')
  await user.click(screen.getByRole('checkbox'))
  await waitFor(() => expect(subdomainStatus(names.subdomain)).toHaveTextContent(names.free), {
    timeout: 5000,
  })
}

describe('SignUpEntry', () => {
  beforeEach(() => {
    document.documentElement.lang = 'en'
  })

  afterEach(() => {
    solveChallenge.mockClear()
  })

  it('starts in Vietnamese for a Vietnamese browser and switches to English', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('vi')
    stubServer()
    const user = userEvent.setup()
    render(<SignUpEntry />)

    expect(screen.getByRole('heading', { name: 'Đăng ký' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('vi')

    await user.click(screen.getByRole('button', { name: 'Ngôn ngữ và giao diện' }))
    await user.click(await screen.findByRole('menuitemradio', { name: signUpTexts.en['shell.locale.en'] }))

    expect(await screen.findByRole('heading', { name: 'Sign up' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('en')
  })

  it('starts in English for any other browser language', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR')
    stubServer()
    render(<SignUpEntry />)

    expect(screen.getByRole('heading', { name: 'Sign up' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeInTheDocument()
  })

  it('shows the privacy notice first, then the fields in the documented order, then the terms box and the button', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer()
    render(<SignUpEntry />)
    await screen.findByRole('radio', { name: /Approvals/ })

    const inOrder = [
      screen.getByText(/Your name and email are used/),
      screen.getByRole('textbox', { name: 'Full name' }),
      screen.getByRole('textbox', { name: 'Work email' }),
      screen.getByRole('textbox', { name: 'Business name' }),
      screen.getByRole('textbox', { name: 'Subdomain' }),
      screen.getByRole('combobox', { name: signUpTexts.en['signUp.language'] }),
      screen.getByRole('radiogroup', { name: signUpTexts.en['signUp.startFrom'] }),
      screen.getByRole('checkbox'),
      screen.getByRole('button', { name: 'Sign up' }),
    ]
    for (let index = 1; index < inOrder.length; index++) {
      expect(inOrder[index - 1].compareDocumentPosition(inOrder[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  describe('the form layout', () => {
    withAntdStyles()

    it('stacks the privacy notice, the fields, the terms box and the button spacing-lg apart in one stack', async () => {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
      stubServer()
      render(<SignUpEntry />)
      await screen.findByRole('radio', { name: /Approvals/ })

      const stack = screen.getByRole('button', { name: 'Sign up' }).closest('form')?.firstElementChild as HTMLElement
      const elements = [
        screen.getByText(/Your name and email are used/),
        formItem(screen.getByRole('textbox', { name: 'Full name' })),
        formItem(screen.getByRole('textbox', { name: 'Work email' })),
        formItem(screen.getByRole('textbox', { name: 'Business name' })),
        formItem(screen.getByRole('textbox', { name: 'Subdomain' })),
        formItem(screen.getByRole('combobox', { name: signUpTexts.en['signUp.language'] })),
        formItem(screen.getByRole('radiogroup', { name: signUpTexts.en['signUp.startFrom'] })),
        formItem(screen.getByRole('checkbox')),
        screen.getByRole('button', { name: 'Sign up' }),
      ]

      // Each part is one child of the stack, which is what spaces it: the item that holds it, or the part itself.
      const parts = elements.map((element) => [...stack.children].find((child) => child.contains(element)))
      expect(parts).not.toContain(undefined)
      expect(new Set(parts).size).toBe(elements.length)
      expect(stack).toHaveStyle({ gap: `${designTokensFor('light').spacing.lg}px` })
    })

    it("draws a failed sign-up alert as the form's message, spacing-md above the stack of the privacy notice and the fields, and takes the focus to it", async () => {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
      stubServer(undefined, () => new Response(null, { status: 500 }))
      const user = userEvent.setup()
      render(<SignUpEntry />)
      await fillForm(user)

      await user.click(screen.getByRole('button', { name: 'Sign up' }))

      const wrapper = (await screen.findByRole('alert')).parentElement as HTMLElement
      const form = wrapper.closest('form') as HTMLElement
      const fullName = formItem(screen.getByRole('textbox', { name: 'Full name' }))
      const { spacing } = designTokensFor('light')
      const notice = screen.getByText(/Your name and email are used/)
      const stack = fullName.parentElement as HTMLElement
      expect(wrapper).toHaveFocus()
      // The message block is the form's first child, apart from the stack that holds the notice and the fields.
      expect(wrapper.parentElement).toBe(form.firstElementChild)
      expect(wrapper.parentElement).toHaveStyle({ marginBottom: `${spacing.md}px` })
      expect(wrapper.parentElement).not.toBe(stack)
      expect(stack).toHaveStyle({ gap: `${spacing.lg}px` })
      expect(wrapper.parentElement?.nextElementSibling).toBe(stack)
      expect(wrapper.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(notice.compareDocumentPosition(fullName) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(stack).toContainElement(notice)
    })
  })

  it('marks the required fields and gives each field its help', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer()
    render(<SignUpEntry />)

    const fields = [
      ['Full name', 'The name on the account you sign in with.'],
      ['Work email', 'The link to confirm the sign-up goes to this email, and you sign in with it.'],
      ['Business name', 'The name shown for the business. The subdomain is suggested from it.'],
      ['Subdomain', 'The first part of the address you sign in at. It cannot be changed later.'],
      [signUpTexts.en['signUp.language'], 'The language of the screens and of every email.'],
    ]
    for (const [label, help] of fields) {
      expect(isRequiredLabel(screen.getByText(label))).toBe(true)
      expect(screen.getByText(help)).toBeInTheDocument()
    }
    expect(isRequiredLabel(screen.getByText(signUpTexts.en['signUp.startFrom']))).toBe(false)
    expect(
      screen.getByText('The application that is there when you first sign in. Blank starts empty, to build in Studio.'),
    ).toBeInTheDocument()
  })

  it('suggests a subdomain from the business name and checks it', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer()
    const user = userEvent.setup()
    render(<SignUpEntry />)

    await user.type(screen.getByRole('textbox', { name: 'Business name' }), 'Công ty Đông Á')

    expect(screen.getByRole('textbox', { name: 'Subdomain' })).toHaveValue('cong-ty-dong-a')
    expect(await screen.findByText(/This subdomain is free\./, {}, { timeout: 5000 })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sign-up/subdomains/cong-ty-dong-a',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('stops suggesting once the person edits the subdomain, and says why a name is refused', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer((name) =>
      name === 'acme' ? answer({ free: false, reason: 'taken' }) : answer({ free: true, reason: null }),
    )
    const user = userEvent.setup()
    render(<SignUpEntry />)

    const subdomain = screen.getByRole('textbox', { name: 'Subdomain' })
    await user.type(subdomain, 'acme')
    expect(await screen.findByText(/This subdomain is taken\./, {}, { timeout: 5000 })).toBeInTheDocument()

    await user.type(screen.getByRole('textbox', { name: 'Business name' }), 'Other name')

    expect(subdomain).toHaveValue('acme')
  })

  it('says the subdomain could not be checked when the route answers 503', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(() => new Response(null, { status: 503 }))
    const user = userEvent.setup()
    render(<SignUpEntry />)

    await user.type(screen.getByRole('textbox', { name: 'Subdomain' }), 'acme')

    expect(await screen.findByText(/The subdomain could not be checked\./, {}, { timeout: 5000 })).toBeInTheDocument()
  })

  it('offers the region applications by their title and description in the page language', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('vi')
    stubServer()
    render(<SignUpEntry />)

    expect(await screen.findByRole('radio', { name: /Phê duyệt/ })).toBeInTheDocument()
    expect(screen.getByText('Yêu cầu đi qua người phê duyệt.')).toBeInTheDocument()
  })

  it('starts from Blank and sends the application the person picks', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer()
    const user = userEvent.setup()
    render(<SignUpEntry />)

    expect(await screen.findByRole('radio', { name: signUpTexts.en['signUp.startFrom.blank'] })).toBeChecked()
    await user.click(screen.getByRole('radio', { name: /Approvals/ }))
    expect(screen.getByRole('radio', { name: /Approvals/ })).toBeChecked()
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument()
    expect(JSON.parse(String(signUpCalls(fetchMock)[0][1]?.body)).application).toBe('approvals')
  })

  it('warns that the applications did not load and keeps Blank as the only choice', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(undefined, undefined, { applicationsAnswer: () => new Response(null, { status: 500 }) })
    render(<SignUpEntry />)

    expect(
      await screen.findByText('The applications could not be loaded. You can still start from a blank one.'),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(1)
    expect(screen.getByRole('radio', { name: signUpTexts.en['signUp.startFrom.blank'] })).toBeChecked()
  })

  it('names the terms and the data processing agreement as links that open in a new tab', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer()
    render(<SignUpEntry />)

    const terms = await screen.findByRole('link', { name: signUpTexts.en['signUp.terms.termsOfService'] })
    expect(terms).toHaveAttribute('href', 'https://axis.example.com/terms')
    expect(terms).toHaveAttribute('target', '_blank')
    const dpa = screen.getByRole('link', { name: signUpTexts.en['signUp.terms.dpa'] })
    expect(dpa).toHaveAttribute('href', 'https://axis.example.com/dpa')
    expect(dpa).toHaveAttribute('target', '_blank')
  })

  it('tells the privacy notice under the title, before the first field, with the privacy policy as a link', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer()
    render(<SignUpEntry />)

    const privacy = await screen.findByRole('link', { name: signUpTexts.en['signUp.privacyNotice.privacyPolicy'] })
    const fullName = screen.getByRole('textbox', { name: 'Full name' })
    expect(privacy.compareDocumentPosition(fullName) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(privacy).toHaveAttribute('href', 'https://axis.example.com/privacy')
    expect(privacy).toHaveAttribute('target', '_blank')
    expect(screen.getByText(/Your name and email are used/)).toHaveTextContent(
      'Your name and email are used to set up and run your account, as the Privacy policy says.',
    )
    expect(screen.getAllByRole('link', { name: signUpTexts.en['signUp.privacyNotice.privacyPolicy'] })).toHaveLength(1)

    // Nothing between the terms box and the Sign up button tells the Privacy policy again.
    const box = screen.getByRole('checkbox')
    const button = screen.getByRole('button', { name: 'Sign up' })
    expect(box.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(box.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    const between = [...document.querySelectorAll('*')].filter(
      (element) =>
        box.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING &&
        button.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING,
    )
    expect(between.filter((element) => /Privacy policy/.test(element.textContent ?? ''))).toEqual([])
  })

  it('links the legal line to the documents in a navigation named Legal', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer()
    render(<SignUpEntry />)

    const legal = await screen.findByRole('navigation', { name: signUpTexts.en['shell.legal.label'] })
    expect(within(legal).getByRole('link', { name: signUpTexts.en['shell.legal.privacy'] })).toHaveAttribute(
      'href',
      'https://axis.example.com/privacy',
    )
    expect(within(legal).getByRole('link', { name: signUpTexts.en['shell.legal.terms'] })).toHaveAttribute(
      'href',
      'https://axis.example.com/terms',
    )
    expect(within(legal).getByRole('link', { name: signUpTexts.en['shell.legal.licences'] })).toHaveAttribute(
      'href',
      'https://axis.example.com/licences',
    )
  })

  it('names the documents as plain text and shows no legal links when the documents do not load', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(undefined, undefined, { documentsAnswer: () => new Response(null, { status: 500 }) })
    render(<SignUpEntry />)
    await screen.findByText('.vn.example.com')

    expect(screen.getByRole('checkbox').closest('label')).toHaveTextContent(
      'On behalf of my business, I accept the Terms of service and the Data processing agreement.',
    )
    expect(screen.queryByRole('link', { name: signUpTexts.en['signUp.terms.termsOfService'] })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: signUpTexts.en['signUp.terms.dpa'] })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: signUpTexts.en['signUp.privacyNotice.privacyPolicy'] }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: signUpTexts.en['shell.legal.label'] })).not.toBeInTheDocument()
  })

  it('ends the subdomain field in the tenant domain', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer()
    render(<SignUpEntry />)

    expect(await screen.findByText('.vn.example.com')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Subdomain' })).toBeInTheDocument()
  })

  it('shows the plain subdomain when the region route answers 503', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(undefined, undefined, { regionAnswer: () => new Response(null, { status: 503 }) })
    render(<SignUpEntry />)
    await screen.findByRole('radio', { name: /Approvals/ })

    expect(screen.queryByText(/vn\.example\.com/)).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Subdomain' })).toBeEnabled()
  })

  it('sends nothing for an empty form and focuses its first field', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer()
    const user = userEvent.setup()
    render(<SignUpEntry />)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(await screen.findByText('Enter your full name.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveFocus()
    expect(signUpCalls(fetchMock)).toHaveLength(0)
  })

  it('sends nothing for a malformed email and focuses the email', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer()
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await user.type(screen.getByRole('textbox', { name: 'Full name' }), 'Ana Nguyen')
    await user.type(screen.getByRole('textbox', { name: 'Work email' }), 'ana@')
    await user.type(screen.getByRole('textbox', { name: 'Business name' }), 'Acme')
    await user.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(subdomainStatus()).toHaveTextContent('This subdomain is free.'), {
      timeout: 5000,
    })

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(await screen.findByText('Enter an email address, such as name@example.com.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Work email' })).toHaveFocus()
    expect(signUpCalls(fetchMock)).toHaveLength(0)
  })

  it('sends nothing while the subdomain is refused and focuses the subdomain', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer(() => answer({ free: false, reason: 'taken' }))
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await user.type(screen.getByRole('textbox', { name: 'Full name' }), 'Ana Nguyen')
    await user.type(screen.getByRole('textbox', { name: 'Work email' }), 'ana@example.com')
    await user.type(screen.getByRole('textbox', { name: 'Business name' }), 'Acme')
    await user.click(screen.getByRole('checkbox'))
    expect(
      await screen.findByText('This subdomain is taken. Choose another.', {}, { timeout: 5000 }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Subdomain' })).toHaveFocus())
    expect(signUpCalls(fetchMock)).toHaveLength(0)
  })

  it('shows Check your inbox with the address after a 202, and Change email brings the form back with its values', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer()
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toHaveFocus()
    expect(screen.getByText('The confirmation email was sent to ana@example.com.')).toBeInTheDocument()
    expect(signUpCalls(fetchMock)).toHaveLength(1)
    expect(JSON.parse(String(signUpCalls(fetchMock)[0][1]?.body))).toEqual({
      fullName: 'Ana Nguyen',
      email: 'ana@example.com',
      businessName: 'Acme',
      subdomain: 'acme',
      language: 'en',
      application: '',
      termsVersion: documents.terms.version,
      dpaVersion: documents.dpa.version,
      privacyVersion: documents.privacy.version,
      altcha: btoa(
        JSON.stringify({
          algorithm: 'SHA-256',
          challenge: 'challenge-1',
          number: 42,
          salt: 'salt-1?expires=4102444800',
          signature: 'signature-1',
          took: 1,
        }),
      ),
    })

    await user.click(screen.getByRole('button', { name: 'Change email' }))

    expect(await screen.findByRole('heading', { name: 'Sign up' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Ana Nguyen')
    expect(screen.getByRole('textbox', { name: 'Work email' })).toHaveValue('ana@example.com')
    expect(screen.getByRole('textbox', { name: 'Work email' })).toHaveFocus()
  })

  it('offers Send again on Check your inbox, and shows an info alert for a sent resend and an error alert for a failed one', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    let resends = 0
    const fetchMock = stubServer(undefined, undefined, {
      resendAnswer: () => {
        resends += 1
        if (resends === 2) {
          return answer({}, 500)
        }
        if (resends === 3) {
          throw new TypeError('Failed to fetch')
        }
        return new Response(null, { status: 202 })
      },
    })
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Sign up' }))
    await screen.findByRole('heading', { name: 'Check your inbox' })

    expect(
      screen.getByText('If it is not there, look in the spam folder, wait a minute or send it again.'),
    ).toBeInTheDocument()
    const sendAgain = screen.getByRole('button', { name: signUpTexts.en['signUp.inbox.sendAgain'] })
    expect(buttonColor(sendAgain)).toBe('default')
    expect(buttonVariant(sendAgain)).toBe('outlined')
    expect(buttonVariant(screen.getByRole('button', { name: 'Change email' }))).toBe('text')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(sendAgain)

    const sent = await screen.findByRole('alert')
    expect(sent).toHaveTextContent('The email was sent again.')
    expect(alertType(sent)).toBe('info')
    expect(within(sent).getByRole('img', { name: 'info-circle', hidden: true })).toBeInTheDocument()
    expect(resendCalls(fetchMock)).toHaveLength(1)
    expect(JSON.parse(String(resendCalls(fetchMock)[0][1]?.body))).toEqual({ resend: 'token-1' })

    await user.click(screen.getByRole('button', { name: /Send again/ }))

    const refused = await screen.findByText('The email could not be sent again. Try again.')
    const refusedAlert = refused.closest<HTMLElement>('[role="alert"]')!
    expect(alertType(refusedAlert)).toBe('error')
    expect(within(refusedAlert).getByRole('img', { name: 'close-circle', hidden: true })).toBeInTheDocument()
    expect(screen.queryByText('The email was sent again.')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Send again/ }))
    await waitFor(() => expect(resendCalls(fetchMock)).toHaveLength(3))

    const thrown = await screen.findByText('The email could not be sent again. Try again.')
    expect(alertType(thrown.closest<HTMLElement>('[role="alert"]')!)).toBe('error')
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Change email' }))
    await screen.findByRole('heading', { name: 'Sign up' })
    expect(screen.queryByText('The email could not be sent again. Try again.')).not.toBeInTheDocument()
  })

  it('sends the solved challenge as altcha and solves a new one after a refusal', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    let refusals = 1
    const fetchMock = stubServer(undefined, () =>
      refusals-- > 0
        ? answer({ errors: { '/email': ['signUp.email.invalid'] } }, 400)
        : new Response(null, { status: 202 }),
    )
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)
    expect(challengeFetches(fetchMock)).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    await waitFor(() => expect(challengeFetches(fetchMock)).toHaveLength(2))
    expect(solveChallenge).toHaveBeenCalledWith('challenge-1', 'salt-1?expires=4102444800', 'SHA-256', 100000)
    expect(altchaOf(signUpCalls(fetchMock)[0])).toEqual({
      algorithm: 'SHA-256',
      challenge: 'challenge-1',
      number: 42,
      salt: 'salt-1?expires=4102444800',
      signature: 'signature-1',
      took: 1,
    })

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    await screen.findByRole('heading', { name: 'Check your inbox' })
    expect(solveChallenge).toHaveBeenCalledWith('challenge-2', 'salt-2?expires=4102444800', 'SHA-256', 100000)
    expect(altchaOf(signUpCalls(fetchMock)[1])).toMatchObject({ challenge: 'challenge-2', signature: 'signature-2' })
  })

  it('shows a refused solution in the error alert and solves a new challenge for the next click', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    let refusals = 1
    const fetchMock = stubServer(undefined, () =>
      refusals-- > 0
        ? answer({ errors: { '/altcha': ['signUp.altcha.refused'] } }, 400)
        : new Response(null, { status: 202 }),
    )
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The sign-up could not be checked. Try again.')
    expect(alert.parentElement).toHaveFocus()
    await waitFor(() => expect(challengeFetches(fetchMock)).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    await screen.findByRole('heading', { name: 'Check your inbox' })
    expect(altchaOf(signUpCalls(fetchMock)[1])).toMatchObject({ challenge: 'challenge-2', signature: 'signature-2' })
  })

  it('sends the form without altcha when the control plane has no challenge', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer()
    const server = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) =>
      input === '/api/sign-up/challenge' ? answer({}, 503) : server(input, init),
    )
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument()
    expect(JSON.parse(String(signUpCalls(fetchMock)[0][1]?.body))).not.toHaveProperty('altcha')
  })

  it('shows a refusal of the subdomain inside the subdomain field', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(undefined, () => answer({ errors: { '/subdomain': ['signUp.subdomain.taken'] } }, 400))
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    const subdomain = screen.getByRole('textbox', { name: 'Subdomain' })
    expect(await within(formItem(subdomain)).findByText('This subdomain is taken. Choose another.')).toBeInTheDocument()
    expect(subdomain).toHaveFocus()
  })

  it('sends the three document versions that the documents route answered', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const fetchMock = stubServer(undefined, undefined, {
      documentsAnswer: () =>
        answer({
          ...documents,
          terms: { ...documents.terms, version: '2026-01' },
          dpa: { ...documents.dpa, version: '2026-02' },
          privacy: { ...documents.privacy, version: '2026-03' },
        }),
    })
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)
    expect(await screen.findByRole('link', { name: signUpTexts.en['signUp.terms.termsOfService'] })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    await screen.findByRole('heading', { name: 'Check your inbox' })
    expect(JSON.parse(String(signUpCalls(fetchMock)[0][1]?.body))).toMatchObject({
      termsVersion: '2026-01',
      dpaVersion: '2026-02',
      privacyVersion: '2026-03',
    })
  })

  it('unticks the terms box on a refused version, loads the documents again and sends the new version next', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    const renewed = {
      ...documents,
      terms: {
        ...documents.terms,
        version: '2026-12-01',
        urls: { ...documents.terms.urls, en: 'https://axis.example.com/terms-2' },
      },
    }
    let refusals = 1
    let reloaded = false
    const fetchMock = stubServer(
      undefined,
      () =>
        refusals-- > 0
          ? answer({ errors: { '/termsVersion': ['signUp.terms.required'] } }, 400)
          : new Response(null, { status: 202 }),
      { documentsAnswer: () => answer(reloaded ? renewed : documents) },
    )
    const documentFetches = () => fetchMock.mock.calls.filter(([input]) => input === '/api/sign-up/documents').length
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)
    expect(await screen.findByRole('link', { name: signUpTexts.en['signUp.terms.termsOfService'] })).toHaveAttribute(
      'href',
      'https://axis.example.com/terms',
    )
    const before = documentFetches()
    reloaded = true

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(JSON.parse(String(signUpCalls(fetchMock)[0][1]?.body))).toMatchObject({ termsVersion: '2026-11-01' })
    const box = screen.getByRole('checkbox')
    expect(await within(formItem(box)).findByText('Accept the terms to sign up.')).toBeInTheDocument()
    expect(box).not.toBeChecked()
    expect(box).toHaveFocus()
    await waitFor(() => expect(documentFetches()).toBeGreaterThan(before))
    await waitFor(() =>
      expect(screen.getByRole('link', { name: signUpTexts.en['signUp.terms.termsOfService'] })).toHaveAttribute(
        'href',
        'https://axis.example.com/terms-2',
      ),
    )

    await user.click(box)
    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    await screen.findByRole('heading', { name: 'Check your inbox' })
    expect(JSON.parse(String(signUpCalls(fetchMock)[1][1]?.body))).toMatchObject({ termsVersion: '2026-12-01' })
  })

  it.each([
    ['en-US', fieldNames.en, 'Sign up', 'This email is from a disposable mailbox service. Enter your work email.'],
    ['vi-VN', fieldNames.vi, 'Đăng ký', 'Không thể đăng ký bằng hộp thư dùng tạm. Nhập email công việc.'],
  ])('shows a refusal of a disposable email inside the email field in %s', async (language, names, submit, text) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
    stubServer(undefined, () => answer({ errors: { '/email': ['signUp.email.disposable'] } }, 400))
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user, names)

    await user.click(screen.getByRole('button', { name: submit }))

    const email = screen.getByRole('textbox', { name: names.email })
    expect(await within(formItem(email)).findByText(text)).toBeInTheDocument()
    expect(email).toHaveFocus()
  })

  it('shows a failed sign-up in an error alert above the form', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(undefined, () => new Response(null, { status: 500 }))
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The sign-up could not be sent. Try again.')
    expect(alert.parentElement).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeEnabled()
  })

  it.each([
    ['address', { 'Retry-After': '600' }, 'Try again in 10 minutes.'],
    ['domain', {}, 'Try again tomorrow.'],
  ])('shows the %s limit of a 429 answer in the error alert', async (limit, headers, message) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(
      undefined,
      () =>
        new Response(JSON.stringify({ status: 429, limit }), {
          status: 429,
          headers: { 'Content-Type': 'application/problem+json', ...headers },
        }),
    )
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(alert.parentElement).toHaveFocus()
  })

  it('shows the failed text for a 429 answer without a wait', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    stubServer(
      undefined,
      () =>
        new Response(JSON.stringify({ status: 429, limit: 'address' }), {
          status: 429,
          headers: { 'Content-Type': 'application/problem+json' },
        }),
    )
    const user = userEvent.setup()
    render(<SignUpEntry />)
    await fillForm(user)

    await user.click(screen.getByRole('button', { name: 'Sign up' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The sign-up could not be sent. Try again.')
  })
})
