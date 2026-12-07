import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { InPlaceLink } from './InPlaceLink'

function renderLink(onOpen: () => void) {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <InPlaceLink
            address={(current) => new URLSearchParams({ ...Object.fromEntries(current), field: 'code' })}
            onOpen={onOpen}
          >
            code
          </InPlaceLink>
        ),
      },
    ],
    { initialEntries: ['/studio?app=Shop'] },
  )
  render(<RouterProvider router={router} />)
  return router
}

describe('InPlaceLink', () => {
  it('is a real link to the address it is given', () => {
    renderLink(vi.fn())

    expect(screen.getByRole('link', { name: 'code' })).toHaveAttribute('href', '/studio?app=Shop&field=code')
  })

  it('opens in place on a plain click and leaves the address to the caller', async () => {
    const onOpen = vi.fn()
    const router = renderLink(onOpen)

    await userEvent.click(screen.getByRole('link', { name: 'code' }))

    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(router.state.location.search).toBe('?app=Shop')
  })

  it('leaves a Ctrl click to the browser', () => {
    const onOpen = vi.fn()
    renderLink(onOpen)

    fireEvent.click(screen.getByRole('link', { name: 'code' }), { ctrlKey: true })

    expect(onOpen).not.toHaveBeenCalled()
  })
})
