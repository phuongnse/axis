import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ShellAsideContext } from '../platform/shellAsideContext'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { platformCatalog, text } from '../test/texts'
import { StudioAskAi } from './StudioAskAi'

let aside: HTMLDivElement | undefined

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const mcp = 'https://contoso.example.com/mcp'

/**
 * Stubs `fetch` with the AI status (`connected`, or a failed read when it is `'failed'`), the application's settings and
 * the send route, which answers `sendStatus`.
 */
function stubServer(autoAccept: boolean, sendStatus = 202, connected: boolean | 'failed' = true) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit): Promise<Response> => {
    if (input === '/api/studio/ai') {
      return connected === 'failed' ? json({ title: 'No.' }, 500) : json({ connected, mcp })
    }
    if (input === '/api/studio/apps/PurchaseRequests/settings') {
      return json({ autoAccept })
    }
    if (input === '/api/studio/apps/PurchaseRequests/authoring-requests' && init?.method === 'POST') {
      return sendStatus === 202
        ? json({ id: 'r1', state: 'planning', text: 'x', autoAccept: false }, 202)
        : json({ title: 'No.' }, sendStatus)
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function Location() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderPanel() {
  aside = document.createElement('div')
  document.body.append(aside)
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <ShellAsideContext.Provider value={{ target: aside, claim: () => () => {} }}>
          <MemoryRouter initialEntries={['/studio?app=PurchaseRequests']}>
            <StudioAskAi application="PurchaseRequests" onClose={vi.fn()} />
            <Location />
          </MemoryRouter>
        </ShellAsideContext.Provider>
      </TextProvider>
    </ThemeModeProvider>,
  )
}

/** The body of the POST to the send route, parsed, or undefined when nothing was posted. */
function posted(fetchMock: ReturnType<typeof stubServer>) {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
  return call === undefined ? undefined : JSON.parse(call[1]!.body as string)
}

afterEach(() => {
  vi.unstubAllGlobals()
  aside?.remove()
  aside = undefined
})

describe('StudioAskAi', () => {
  it('posts the text and the ticked check box, opens the request and empties the field', async () => {
    const fetchMock = stubServer(true)
    renderPanel()

    const field = await screen.findByRole('textbox', { name: text('shell.studio.askAi.text') })
    await userEvent.type(field, '  Add a due date field  ')
    await userEvent.click(await screen.findByRole('checkbox', { name: /Accept when checks and review pass/ }))
    await userEvent.click(screen.getByTestId('studio-ask-ai-send'))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/studio?app=PurchaseRequests&view=requests&request=r1'),
    )
    expect(posted(fetchMock)).toEqual({ text: 'Add a due date field', autoAccept: true })
    expect(screen.getByRole('textbox', { name: text('shell.studio.askAi.text') })).toHaveValue('')
    expect(screen.getByTestId('studio-ask-ai-panel')).toBeInTheDocument()
  })

  it('shows no check box when auto-accept is off, and posts autoAccept false', async () => {
    const fetchMock = stubServer(false)
    renderPanel()

    await userEvent.type(await screen.findByRole('textbox', { name: text('shell.studio.askAi.text') }), 'Add a field')
    await userEvent.click(screen.getByTestId('studio-ask-ai-send'))

    await waitFor(() => expect(posted(fetchMock)).toEqual({ text: 'Add a field', autoAccept: false }))
    expect(fetchMock).toHaveBeenCalledWith('/api/studio/apps/PurchaseRequests/settings', expect.anything())
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('refuses an empty request on click and posts nothing', async () => {
    const fetchMock = stubServer(false)
    renderPanel()

    await userEvent.type(await screen.findByRole('textbox', { name: text('shell.studio.askAi.text') }), '   ')
    await userEvent.click(screen.getByTestId('studio-ask-ai-send'))

    expect(await screen.findByText(text('shell.studio.askAi.text.required'))).toBeInTheDocument()
    expect(posted(fetchMock)).toBeUndefined()
    expect(screen.getByTestId('location')).toHaveTextContent('/studio?app=PurchaseRequests')
  })

  it('shows one error message when the send fails, and stays on the page', async () => {
    stubServer(false, 409)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderPanel()

    await userEvent.type(await screen.findByRole('textbox', { name: text('shell.studio.askAi.text') }), 'Add a field')
    await userEvent.click(screen.getByTestId('studio-ask-ai-send'))

    expect(await screen.findByTestId('studio-ask-ai-error')).toHaveTextContent(text('shell.studio.askAi.sendFailed'))
    expect(screen.getByTestId('location')).toHaveTextContent('/studio?app=PurchaseRequests')
  })

  it('shows the request form and then the server-built MCP address with a copy button when connected', async () => {
    stubServer(false)
    renderPanel()

    const form = await screen.findByTestId('studio-ask-ai-form')
    const ownApp = screen.getByTestId('studio-ask-ai-own-app')
    expect(within(form).getByTestId('studio-ask-ai-send')).toBeInTheDocument()
    expect(form.compareDocumentPosition(ownApp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(ownApp).getByText(text('shell.studio.askAi.ownApp'))).toBeInTheDocument()
    expect(screen.getByTestId('studio-mcp-address')).toHaveTextContent(mcp)
    expect(within(ownApp).getByRole('button', { name: /copy/i })).toBeInTheDocument()
    expect(screen.queryByTestId('studio-ask-ai-connection')).not.toBeInTheDocument()
  })

  it('shows AI connection and External AI app, and no request form, when not connected', async () => {
    stubServer(false, 202, false)
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderPanel()

    const connection = await screen.findByTestId('studio-ask-ai-connection')
    expect(within(connection).getByText(text('shell.studio.askAi.connection'))).toBeInTheDocument()
    expect(within(connection).getByRole('link', { name: text('shell.studio.askAi.setUp') })).toHaveAttribute(
      'href',
      '/account?tab=ai',
    )
    const ownApp = screen.getByTestId('studio-ask-ai-own-app')
    expect(screen.getByTestId('studio-mcp-address')).toHaveTextContent(mcp)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByTestId('studio-ask-ai-send')).not.toBeInTheDocument()

    await userEvent.click(within(ownApp).getByRole('button', { name: /copy/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(mcp))
  })

  it('opens the AI tab of Account from Set up AI…', async () => {
    stubServer(false, 202, false)
    renderPanel()

    await userEvent.click(await screen.findByTestId('studio-ask-ai-set-up'))

    expect(screen.getByTestId('location')).toHaveTextContent('/account?tab=ai')
  })

  it('shows the request form and no MCP address when the AI status cannot be read', async () => {
    stubServer(false, 202, 'failed')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderPanel()

    expect(await screen.findByTestId('studio-ask-ai-send')).toBeInTheDocument()
    expect(screen.getByTestId('studio-ask-ai-own-app')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-mcp-address')).not.toBeInTheDocument()
    expect(screen.queryByTestId('studio-ask-ai-connection')).not.toBeInTheDocument()
  })

  it('shows neither the form nor the setup parts while the AI status loads', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    )
    renderPanel()

    expect(screen.getByTestId('studio-ask-ai-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-ask-ai-send')).not.toBeInTheDocument()
    expect(screen.queryByTestId('studio-ask-ai-connection')).not.toBeInTheDocument()
  })
})
