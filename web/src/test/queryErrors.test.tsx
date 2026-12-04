import { configure, getConfig, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

function messageOf(action: () => unknown): string {
  try {
    action()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('The query did not fail.')
}

describe('a failed query', () => {
  it('names the focused element and the open dialog after a long page', () => {
    render(
      <>
        {Array.from({ length: 3000 }, (_, index) => (
          <p key={index}>Row {index}</p>
        ))}
        <input aria-label="Name" />
        <div role="dialog" aria-label="Delete record">
          <button>Cancel</button>
          <button>Delete</button>
        </div>
      </>,
    )
    screen.getByRole('textbox', { name: 'Name' }).focus()

    const message = messageOf(() => screen.getByText('Missing', { exact: true }))

    expect(message).toContain('Unable to find an element with the text: Missing')
    expect(message).toContain('Focused element: textbox "Name"')
    expect(message).toContain('dialog "Delete record"')
    expect(message).toContain('    button "Cancel"')
    expect(message).toContain('    button "Delete"')
    expect(message).not.toContain('Ignored nodes')
    expect(message).not.toContain('Row 0')
  })

  it('does not list a hidden dialog', () => {
    render(
      <>
        <div role="dialog" hidden aria-label="Closed">
          <button>Never</button>
        </div>
        <div role="dialog" aria-hidden="true" aria-label="Covered" />
        <div role="dialog" style={{ display: 'none' }} aria-label="Gone" />
      </>,
    )

    const message = messageOf(() => screen.getByText('Missing', { exact: true }))

    expect(message).toContain('Focused element: none')
    expect(message).toContain('Open dialogs, menus and lists: none')
    expect(message).not.toContain('Closed')
    expect(message).not.toContain('Covered')
    expect(message).not.toContain('Gone')
  })

  it('lists a menu and a list, and an overlay once when it sits inside another', () => {
    render(
      <>
        <div role="menu" aria-label="Actions">
          <div role="menuitem">Edit</div>
        </div>
        <div role="dialog" aria-label="Pick">
          <ul role="listbox" aria-label="Choices">
            <li role="option">One</li>
          </ul>
        </div>
      </>,
    )

    const message = messageOf(() => screen.getByText('Missing', { exact: true }))

    expect(message).toContain('menu "Actions"')
    expect(message).toContain('menuitem "Edit"')
    expect(message).toContain('dialog "Pick"')
    expect(message).toContain('listbox "Choices"')
    expect(message).toContain('option "One"')
    expect(message.match(/listbox "Choices"/g)).toHaveLength(1)
  })

  it('cuts a long tree and says how many lines it left out', () => {
    render(
      <ul role="listbox" aria-label="Many">
        {Array.from({ length: 100 }, (_, index) => (
          <li key={index} role="option">
            Item {index}
          </li>
        ))}
      </ul>,
    )

    const message = messageOf(() => screen.getByText('Missing', { exact: true }))

    expect(message).toContain('option "Item 59"')
    expect(message).not.toContain('option "Item 60"')
    expect(message).toContain('… 40 more')
  })
})

describe('a waitFor that times out', () => {
  // The wait uses the shared time-out. These tests shorten it for their own run and put it back.
  let sharedTimeout: number
  beforeEach(() => {
    sharedTimeout = getConfig().asyncUtilTimeout
    configure({ asyncUtilTimeout: 60 })
  })
  afterEach(() => configure({ asyncUtilTimeout: sharedTimeout }))

  it('shows the focused element, once, when the check was a query', async () => {
    render(<input aria-label="Name" />)
    screen.getByRole('textbox', { name: 'Name' }).focus()

    const error = await waitFor(() => screen.getByText('Missing', { exact: true })).catch((caught: Error) => caught)

    const message = (error as Error).message
    expect(message).toContain('Focused element: textbox "Name"')
    expect(message.match(/Focused element:/g)).toHaveLength(1)
  })

  it('shows the focused element when the check was an assertion', async () => {
    render(<input aria-label="Name" />)
    screen.getByRole('textbox', { name: 'Name' }).focus()

    const error = await waitFor(() => expect(1).toBe(2)).catch((caught: Error) => caught)

    expect((error as Error).message).toContain('Focused element: textbox "Name"')
  })
})
