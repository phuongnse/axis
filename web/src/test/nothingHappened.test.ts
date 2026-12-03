import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNothingHappened } from './nothingHappened'

afterEach(() => {
  vi.useRealTimers()
})

describe('expectNothingHappened', () => {
  it('catches an action that a promise starts 10 seconds later, under fake timers', async () => {
    vi.useFakeTimers()
    const action = vi.fn()
    setTimeout(() => {
      void Promise.resolve().then(() => setTimeout(action, 5_000))
    }, 10_000)

    await expect(expectNothingHappened(() => expect(action).not.toHaveBeenCalled())).rejects.toThrow()
  })

  it('passes under fake timers when no action comes', async () => {
    vi.useFakeTimers()
    const other = vi.fn()
    setTimeout(other, 10_000)

    await expectNothingHappened(() => expect(vi.fn()).not.toHaveBeenCalled())
    expect(other).toHaveBeenCalledOnce()
  })

  it('fails under real timers for an action that runs before the signal', async () => {
    const action = vi.fn()
    let ran = false
    setTimeout(() => {
      action()
      ran = true
    }, 30)

    await expect(
      expectNothingHappened(
        () => expect(action).not.toHaveBeenCalled(),
        () => expect(ran).toBe(true),
      ),
    ).rejects.toThrow()
  })

  it('passes under real timers when the step ran and did nothing', async () => {
    const action = vi.fn()
    let ran = false
    setTimeout(() => {
      ran = true
    }, 30)

    await expectNothingHappened(
      () => expect(action).not.toHaveBeenCalled(),
      () => expect(ran).toBe(true),
    )
  })

  it('throws under real timers with no signal', async () => {
    await expect(expectNothingHappened(() => undefined)).rejects.toThrow(
      'expectNothingHappened needs fake timers or the signal that the watched step has run.',
    )
  })
})
