import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { PlatformContext, type Platform } from './context'
import type { ChangeHandler } from './SchemaForm'
import { LabelTextsContext, useHeldTexts, useLabelWords, type LabelTextsValue } from './labelTextsContext'
import { useItemEditing } from './useItemEditing'

type Item = Record<string, unknown>
type TextsChange = LabelTextsValue['onTextsChange']

const items: Item[] = [{ name: 'a', title: 'A' }]

// The list's hooks as `SchemaForm` connects them: the editing hook puts and drops through the held texts.
function renderList(onChange: ChangeHandler, onTextsChange: TextsChange) {
  const labels: LabelTextsValue = {
    application: 'Shop',
    file: 'application.json',
    name: null,
    saved: {},
    texts: {},
    onTextsChange,
  }
  return renderHook(() => {
    const held = useHeldTexts(labels)
    const editing = useItemEditing<Item>({
      items,
      newItem: () => ({ name: '', title: '' }),
      problems: (copy) => (['name'] as const).filter((name) => copy[name] === ''),
      put: (index, copy) =>
        onChange(index === null ? '/items' : `/items/${index}`, index === null ? [...items, copy] : copy),
      onPut: held.put,
      onDrop: held.drop,
    })
    return { held, editing }
  })
}

describe('useItemEditing', () => {
  it('drops a new item and its held texts on cancel, writing neither', () => {
    const onChange = vi.fn<ChangeHandler>()
    const onTextsChange = vi.fn<TextsChange>()
    const { result } = renderList(onChange, onTextsChange)

    act(() => result.current.editing.openAdd())
    act(() => result.current.held.context!.onTextsChange('/items/1/title', 'shop.title', { en: 'Shop' }))
    expect(result.current.held.context!.texts['shop.title']).toEqual({ en: 'Shop' })
    act(() => result.current.editing.cancel())

    expect(result.current.editing.editing).toBeNull()
    expect(result.current.held.context!.texts['shop.title']).toBeUndefined()
    expect(onChange).not.toHaveBeenCalled()
    expect(onTextsChange).not.toHaveBeenCalled()
  })

  it('stages a new item that starts as the item it is given, which has not been edited', () => {
    const { result } = renderList(vi.fn<ChangeHandler>(), vi.fn<TextsChange>())

    act(() => result.current.editing.openAdd({ name: '', title: 'Started' }))

    expect(result.current.editing.editing).toMatchObject({ index: null, copy: { title: 'Started' }, changed: false })
    act(() => result.current.editing.cancel())
    act(() => result.current.editing.openAdd())
    expect(result.current.editing.editing?.copy).toEqual({ name: '', title: '' })
  })

  it('holds the edits of an open item and puts the whole item at its pointer on done', () => {
    const onChange = vi.fn<ChangeHandler>()
    const { result } = renderList(onChange, vi.fn<TextsChange>())

    act(() => result.current.editing.openEdit(0))
    act(() => result.current.editing.change('/title', 'B'))
    expect(result.current.editing.editing?.copy).toEqual({ name: 'a', title: 'B' })
    expect(onChange).not.toHaveBeenCalled()
    expect(items[0]).toEqual({ name: 'a', title: 'A' })

    let put = false
    act(() => {
      put = result.current.editing.done()
    })

    expect(put).toBe(true)
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith('/items/0', { name: 'a', title: 'B' })
    expect(result.current.editing.editing).toBeNull()
  })

  it('keeps the item open on done with a required value empty, lists the problem and counts the failed click', () => {
    const onChange = vi.fn<ChangeHandler>()
    const onTextsChange = vi.fn<TextsChange>()
    const { result } = renderList(onChange, onTextsChange)

    act(() => result.current.editing.openAdd())
    expect(result.current.editing.shownProblems).toEqual([])
    let put = true
    act(() => {
      put = result.current.editing.done()
    })

    expect(put).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(onTextsChange).not.toHaveBeenCalled()
    expect(result.current.editing.editing).not.toBeNull()
    expect(result.current.editing.shownProblems).toEqual(['name'])
    expect(result.current.editing.failedDone).toBe(1)

    act(() => {
      result.current.editing.done()
    })
    expect(result.current.editing.failedDone).toBe(2)

    act(() => result.current.editing.change('/name', 'b'))
    act(() => {
      result.current.editing.done()
    })
    expect(onChange).toHaveBeenCalledWith('/items', [...items, { name: 'b', title: '' }])
    expect(result.current.editing.failedDone).toBe(0)
  })

  it('follows an open item to the row it moved to, and leaves an item being added alone', () => {
    const { result } = renderList(vi.fn<ChangeHandler>(), vi.fn<TextsChange>())

    act(() => result.current.editing.openEdit(0))
    act(() => result.current.editing.moveTo(3))
    expect(result.current.editing.editing?.index).toBe(3)

    act(() => result.current.editing.openAdd())
    act(() => result.current.editing.moveTo(3))
    expect(result.current.editing.editing?.index).toBeNull()
  })

  it('writes each held label text once, right after the item, on done', () => {
    const calls: string[] = []
    const onChange = vi.fn<ChangeHandler>(() => calls.push('item'))
    const onTextsChange = vi.fn<TextsChange>((_pointer, key) => calls.push(key))
    const { result } = renderList(onChange, onTextsChange)

    act(() => result.current.editing.openEdit(0))
    act(() => {
      // Held and put in one event, as a Done that follows a typed text does.
      result.current.held.context!.onTextsChange('/items/0/title', 'shop.title', { en: 'Shop' })
      result.current.held.context!.onTextsChange('/items/0/help', 'shop.help', { en: 'Help' })
      result.current.editing.done()
    })

    expect(calls).toEqual(['item', 'shop.title', 'shop.help'])
    expect(onTextsChange).toHaveBeenCalledWith('/items/0/title', 'shop.title', { en: 'Shop' })

    act(() => result.current.held.put())
    expect(onTextsChange).toHaveBeenCalledTimes(2)
  })
})

describe('useLabelWords', () => {
  const names = {
    locales: ['en', 'vi'],
    texts: [
      { key: 'shop.title', texts: { en: 'Shop', vi: 'Cửa hàng' }, usedBy: 1 },
      { key: 'shop.only', texts: { en: 'Only English' }, usedBy: 1 },
    ],
  } as unknown as StudioNames

  function wordsIn(locale: string, drafted: LabelTextsValue['texts'] = {}, withNames = true) {
    const labels: LabelTextsValue = {
      application: 'Shop',
      file: 'application.json',
      name: null,
      saved: {},
      texts: drafted,
      onTextsChange: vi.fn<TextsChange>(),
    }
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PlatformContext.Provider value={{ current: { locale, texts: {} } } as Platform}>
        <StudioNamesContext.Provider value={withNames ? names : undefined}>
          <LabelTextsContext.Provider value={labels}>{children}</LabelTextsContext.Provider>
        </StudioNamesContext.Provider>
      </PlatformContext.Provider>
    )
    return renderHook(() => useLabelWords(), { wrapper }).result.current
  }

  it('reads a drafted text over the names, in the author language', () => {
    const label = wordsIn('vi', { 'shop.title': { en: 'Drafted', vi: 'Bản nháp' } })

    expect(label('shop.title')).toBe('Bản nháp')
  })

  it('reads the names when nothing is drafted, and falls back to English', () => {
    const label = wordsIn('vi')

    expect(label('shop.title')).toBe('Cửa hàng')
    expect(label('shop.only')).toBe('Only English')
    expect(label('shop.unknown')).toBe('')
  })

  it('reads an empty text while the names load', () => {
    expect(wordsIn('en', {}, false)('shop.title')).toBe('')
  })

  it('tells the problems check which item it checks', () => {
    const problems = vi.fn(() => [] as string[])
    const { result } = renderHook(() => useItemEditing<Item>({ items, newItem: () => ({}), problems, put: () => {} }))

    act(() => result.current.openEdit(0))
    act(() => void result.current.done())

    expect(problems).toHaveBeenCalledWith(items[0], 0)
  })
})
