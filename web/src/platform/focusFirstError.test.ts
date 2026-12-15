import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusElement, focusFirstBox, focusFirstError, useFocusFirstError } from './focusFirstError'

/** A root of inputs, each marked `aria-invalid` when `invalid` is set, and disabled when `disabled` is set. */
function boxes(...inputs: { id: string; invalid?: boolean; disabled?: boolean }[]) {
  const root = document.createElement('div')
  for (const input of inputs) {
    const box = document.createElement('input')
    box.id = input.id
    if (input.invalid === true) box.setAttribute('aria-invalid', 'true')
    box.disabled = input.disabled === true
    root.append(box)
  }
  document.body.append(root)
  return root
}

afterEach(() => document.body.replaceChildren())

describe('focusFirstError', () => {
  it('focuses the first box marked aria-invalid in its root and says it did', () => {
    const root = boxes({ id: 'plain' }, { id: 'first', invalid: true }, { id: 'second', invalid: true })

    expect(focusFirstError(root)).toBe(true)
    expect(document.activeElement).toBe(root.querySelector('#first'))
  })

  it('skips a disabled box that is marked, as it cannot take the focus', () => {
    const root = boxes({ id: 'off', invalid: true, disabled: true }, { id: 'on', invalid: true })

    expect(focusFirstError(root)).toBe(true)
    expect(document.activeElement).toBe(root.querySelector('#on'))
  })

  it('leaves the focus where it was and says so when no box is marked', () => {
    const root = boxes({ id: 'kept' }, { id: 'clear', invalid: false })
    const kept = root.querySelector<HTMLElement>('#kept')!
    kept.focus()

    expect(focusFirstError(root)).toBe(false)
    expect(document.activeElement).toBe(kept)
  })

  it('looks only in its root, and finds nothing without one', () => {
    const outside = boxes({ id: 'outside', invalid: true })
    const root = boxes({ id: 'inside' })
    const before = document.activeElement

    expect(focusFirstError(root)).toBe(false)
    expect(focusFirstError(null)).toBe(false)
    expect(document.activeElement).toBe(before)
    expect(outside.querySelector('#outside')).not.toBeNull()
  })
})

describe('focusFirstBox', () => {
  it('focuses the first box that is neither disabled nor read-only and says it did', () => {
    const root = boxes({ id: 'off', disabled: true }, { id: 'on' })
    root.querySelector<HTMLInputElement>('#on')!.readOnly = true
    const next = document.createElement('input')
    next.id = 'next'
    root.append(next)

    expect(focusFirstBox(root)).toBe(true)
    expect(document.activeElement).toBe(next)
  })

  it('says it did not and leaves the focus when no box can take it, and finds nothing without a root', () => {
    const root = boxes({ id: 'off', disabled: true })
    const before = document.activeElement

    expect(focusFirstBox(root)).toBe(false)
    expect(focusFirstBox(null)).toBe(false)
    expect(document.activeElement).toBe(before)
  })
})

describe('useFocusFirstError', () => {
  it('focuses the first box in error at once when a request finds one', () => {
    const root = boxes({ id: 'plain' }, { id: 'bad', invalid: true })
    const { result } = renderHook(() => useFocusFirstError({ current: root }))

    act(() => result.current())

    expect(document.activeElement).toBe(root.querySelector('#bad'))
  })

  it('waits for a box marked in error that is drawn later, and asks again on the next request', async () => {
    const root = boxes({ id: 'plain' })
    const { result } = renderHook(() => useFocusFirstError({ current: root }))

    act(() => result.current())
    expect(document.activeElement).not.toBe(root.querySelector('#plain'))
    root.querySelector('#plain')!.setAttribute('aria-invalid', 'true')
    await act(async () => {
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(root.querySelector('#plain'))

    root.querySelector<HTMLElement>('#plain')!.blur()
    act(() => result.current())

    expect(document.activeElement).toBe(root.querySelector('#plain'))
  })
})

describe('focusElement', () => {
  it('scrolls an alert-like div into view, centred, gives it a tabindex and focuses it', () => {
    const root = boxes()
    const alert = document.createElement('div')
    alert.textContent = 'Someone else changed this file.'
    alert.scrollIntoView = vi.fn()
    root.append(alert)

    expect(focusElement(alert)).toBe(true)

    expect(alert).toHaveAttribute('tabindex', '-1')
    expect(alert.scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(alert)
  })

  it('keeps the tabindex an element has and gives none to a button that can take the focus', () => {
    const root = boxes()
    const kept = document.createElement('div')
    kept.setAttribute('tabindex', '0')
    const button = document.createElement('button')
    root.append(kept, button)

    expect(focusElement(kept)).toBe(true)
    expect(kept).toHaveAttribute('tabindex', '0')
    expect(focusElement(button)).toBe(true)
    expect(button).not.toHaveAttribute('tabindex')
    expect(document.activeElement).toBe(button)
  })

  it('does nothing and says so for no element', () => {
    expect(focusElement(null)).toBe(false)
    expect(focusElement(undefined)).toBe(false)
  })
})
