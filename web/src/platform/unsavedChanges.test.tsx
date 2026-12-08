import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { followLink, renderGuarded } from '../test/leaveGuard'
import { leaveWithoutAsking, onlyEditorViewChanged, useUnsavedChanges, withoutEditorView } from './unsavedChanges'
import { text } from '../test/texts'

function Editor({ counted = false }: { counted?: boolean }) {
  const [unsaved, setUnsaved] = useState(counted)
  useUnsavedChanges(unsaved)
  return <button onClick={() => setUnsaved((current) => !current)}>{unsaved ? 'Keep' : 'Edit'}</button>
}

function beforeUnload() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event
}

/** Moves to an address, so there is a history entry to go Back to. */
async function startStudio(router: ReturnType<typeof renderGuarded>) {
  await act(() => router.navigate('/studio?app=A'))
  expect(router.state.location.search).toBe('?app=A')
}

describe('useUnsavedChanges', () => {
  it('lets a move that only changes a table view through, and still asks for any other address change', async () => {
    const router = renderGuarded(<Editor />)
    await startStudio(router)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))

    await act(() => router.navigate('/studio?app=A&search=pa&sort=-name&page=2&pageSize=50'))
    expect(router.state.location.search).toBe('?app=A&search=pa&sort=-name&page=2&pageSize=50')
    await act(() => router.navigate(-1))
    await waitFor(() => expect(router.state.location.search).toBe('?app=A'))
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()

    void router.navigate('/studio?app=B&search=pa')
    expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
    expect(router.state.location.search).toBe('?app=A')
  })

  it('asks "Leave without saving?" before a link while an editor is counted in, and Stay keeps the address', async () => {
    const router = renderGuarded(<Editor counted />)

    await followLink()

    expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.leave.stay') }))
    expect(router.state.location.pathname).toBe('/studio')
  })

  it('moves on when the person picks Leave', async () => {
    const router = renderGuarded(<Editor counted />)

    await followLink()
    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.leave.leave') }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/elsewhere'))
  })

  it('asks before a move that the app makes, and before Back', async () => {
    const router = renderGuarded(<Editor counted />)

    act(() => {
      void router.navigate('/studio?app=A')
    })
    expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.leave.stay') }))
    expect(router.state.location.search).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await startStudio(router)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    act(() => {
      void router.navigate(-1)
    })

    expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.leave.stay') }))
    expect(router.state.location.search).toBe('?app=A')
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    act(() => {
      void router.navigate(-1)
    })
    await waitFor(() => expect(router.state.location.search).toBe(''))
  })

  it('does not ask while no editor is counted in, or after the changes are saved', async () => {
    const router = renderGuarded(<Editor />)
    await startStudio(router)
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await followLink()

    expect(router.state.location.pathname).toBe('/elsewhere')
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()
  })

  it('lets a change of the open field through, and still asks for a move to another resource', async () => {
    const router = renderGuarded(<Editor />)
    await act(() => router.navigate('/studio?app=A&resource=r1'))
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))

    await act(() => router.navigate('/studio?app=A&resource=r1&field=code', { replace: true }))
    expect(router.state.location.search).toBe('?app=A&resource=r1&field=code')
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()

    void router.navigate('/studio?app=A&resource=r2&field=code')
    expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
    expect(router.state.location.search).toBe('?app=A&resource=r1&field=code')
  })

  it('does not ask about a move that keeps the address', async () => {
    const router = renderGuarded(<Editor counted />)

    await act(() => router.navigate('/studio#top'))

    expect(router.state.location.hash).toBe('#top')
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()
  })

  it('lets a move through that carries leaveWithoutAsking', async () => {
    const router = renderGuarded(<Editor counted />)

    await act(() => router.navigate('/studio?app=A', { state: leaveWithoutAsking }))

    expect(router.state.location.search).toBe('?app=A')
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()
  })

  it('asks when Back returns to an entry that carries leaveWithoutAsking', async () => {
    const router = renderGuarded(<Editor />)
    await act(() => router.navigate('/studio?app=A', { state: leaveWithoutAsking }))
    await act(() => router.navigate('/studio?app=B'))
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))

    act(() => {
      void router.navigate(-1)
    })

    expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.leave.stay') }))
    expect(router.state.location.search).toBe('?app=B')
  })

  it('cancels the reload and the close of the tab only while changes are unsaved', async () => {
    renderGuarded(<Editor />)
    expect(beforeUnload().defaultPrevented).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(beforeUnload().defaultPrevented).toBe(true)

    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(beforeUnload().defaultPrevented).toBe(false)
  })

  it('does nothing where no guard is mounted', () => {
    render(<Editor counted />)

    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument()
    expect(beforeUnload().defaultPrevented).toBe(false)
  })
})

describe('onlyEditorViewChanged', () => {
  const filter = encodeURIComponent(JSON.stringify({ all: [{ field: 'kind', op: 'eq', value: 'form' }] }))

  it('treats a change of only the filter as a change of the table view', () => {
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A' },
        { pathname: '/studio', search: `?app=A&filter=${filter}` },
      ),
    ).toBe(true)
  })

  it('treats a change of only a prefixed table view parameter as a change of the table view', () => {
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A' },
        { pathname: '/studio', search: `?app=A&fields.filter=${filter}` },
      ),
    ).toBe(true)
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&records.page=2' },
        { pathname: '/studio', search: `?app=A&records.pageSize=50&fields.sort=name` },
      ),
    ).toBe(true)
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A' },
        { pathname: '/studio', search: `?app=B&fields.filter=${filter}` },
      ),
    ).toBe(false)
  })

  it('does not treat a change of another parameter as a change of the table view', () => {
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A' },
        { pathname: '/studio', search: `?app=B&filter=${filter}` },
      ),
    ).toBe(false)
  })

  it('treats a change of only the open field, validation or index as a change of the editor view', () => {
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1&validation=positive' },
        { pathname: '/studio', search: '?app=A&resource=r1&index=byCode' },
      ),
    ).toBe(true)
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1' },
        { pathname: '/studio', search: '?app=A&resource=r1&index=byStage' },
      ),
    ).toBe(true)
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1' },
        { pathname: '/studio', search: '?app=A&resource=r2&index=byStage' },
      ),
    ).toBe(false)
  })

  it('treats a change of only the open list item as a change of the editor view', () => {
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1' },
        { pathname: '/studio', search: '?app=A&resource=r1&item=/modules/0' },
      ),
    ).toBe(true)
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1&item=/modules/0' },
        { pathname: '/studio', search: '?app=A&resource=r1' },
      ),
    ).toBe(true)
  })

  it('treats a change of only the open field as a change of the editor view, on the same resource only', () => {
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1' },
        { pathname: '/studio', search: '?app=A&resource=r1&field=code' },
      ),
    ).toBe(true)
    expect(
      onlyEditorViewChanged(
        { pathname: '/studio', search: '?app=A&resource=r1' },
        { pathname: '/studio', search: '?app=A&resource=r2&field=code' },
      ),
    ).toBe(false)
  })
})

describe('withoutEditorView', () => {
  it('drops the view of the table and of every prefixed table, the open field, and keeps the other parameters and the columns', () => {
    const params = new URLSearchParams(
      'app=A&resource=r1&search=x&filter=f&sort=name&page=2&pageSize=50&columns=name&fields.search=code&fields.filter=f&text.page=3&field=code&validation=positive&index=byCode&x.field=y',
    )

    expect(withoutEditorView(params).toString()).toBe('app=A&resource=r1&columns=name&x.field=y')
    expect(params.get('search')).toBe('x')
  })

  it('returns the address as it is when it holds no editor view', () => {
    expect(withoutEditorView(new URLSearchParams('app=A&resource=r1')).toString()).toBe('app=A&resource=r1')
  })
})
