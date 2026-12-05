import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from 'antd'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { ThemeModeProvider } from '../platform/theme'
import { reducedMotionQuery } from '../platform/useReducedMotion'
import { stubMatchMedia } from './matchMedia'
import { stubWindowWidth } from './windowWidth'

// Every Vitest test runs under reduced motion, see docs/testing.md#rules-for-tests and docs/reference/frontend.md#reduced-motion.

function PickDialog() {
  const [open, setOpen] = useState(false)
  return (
    <ThemeModeProvider>
      <button onClick={() => setOpen(true)}>Show the dialog</button>
      <Modal open={open} title="Pick" cancelText="Dismiss" onCancel={() => setOpen(false)}>
        x
      </Modal>
    </ThemeModeProvider>
  )
}

async function openAndCancel() {
  render(<PickDialog />)
  await userEvent.click(screen.getByRole('button', { name: 'Show the dialog' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dismiss' }))
}

describe('reduced motion in Vitest', () => {
  it('closes a modal at once by default', async () => {
    await openAndCancel()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps a closing modal in the page when a test asks for motion', async () => {
    stubMatchMedia(() => false, { reducedMotion: false })

    await openAndCancel()

    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('keeps reduced motion on when a test stubs the window width', () => {
    stubWindowWidth(500)

    expect(window.matchMedia(reducedMotionQuery).matches).toBe(true)
    expect(window.matchMedia('(max-width: 991.98px)').matches).toBe(true)
  })
})
