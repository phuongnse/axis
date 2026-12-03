import { act, waitFor } from '@testing-library/react'
import { vi } from 'vitest'

/**
 * Shows that nothing happened. With fake timers it runs every pending timer and the promises they start, so a late
 * action is caught. With real timers it waits until `ran` passes, the signal that the step it watches has run. Then it
 * runs `check`. A test never sleeps for a fixed time, see docs/testing.md#rules-for-tests and D176.
 */
export async function expectNothingHappened(check: () => void, ran?: () => void): Promise<void> {
  if (ran) await waitFor(ran)
  else if (vi.isFakeTimers()) await act(() => vi.runAllTimersAsync())
  else throw new Error('expectNothingHappened needs fake timers or the signal that the watched step has run.')
  check()
}
