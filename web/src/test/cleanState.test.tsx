import { act, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '../platform/api'
import { setApiGuard } from '../platform/apiGuard'
import { sizeTokens } from '../platform/designTokens'
import { useSidePanelWidth } from '../platform/sidePanelWidth'
import { setHostSite, siteAddress } from '../platform/siteLinks'
import { focusFollowsTab } from '../platform/tabFocus'

// The address the file starts at. The second test expects the setup to put it back, see docs/testing.md#rules-for-tests.
const startHref = window.location.href

// Each test in this file is ordered: the second finds what the first one changed back at its start.
describe('state that the setup puts back after each test', () => {
  // Storage spies are this file's own, so each test restores them itself.
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('changes focus tracking, the host site, the API guard, the side panel width and the address', () => {
    setHostSite('s')
    setApiGuard(() => new Response('guarded'))
    // fireEvent, not userEvent.tab(): userEvent's keyup would clear the flag.
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(focusFollowsTab()).toBe(true)
    window.history.pushState(null, '', '/elsewhere?x=1')
    expect(window.location.pathname).toBe('/elsewhere')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('private')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private')
    })
    const { result } = renderHook(useSidePanelWidth)
    act(() => result.current.set(480))
    expect(result.current.width).toBe(480)
  })

  it('finds each one back at its start value', async () => {
    expect(siteAddress('s')).toBe('/s')
    expect(focusFollowsTab()).toBe(false)
    const fetchMock = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    await apiFetch('/api/apps/a/b')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(window.location.href).toBe(startHref)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('private')
    })
    const { result } = renderHook(useSidePanelWidth)
    expect(result.current.width).toBe(sizeTokens.sidePanel)
  })
})
