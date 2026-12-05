import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { withAntdStyles } from '../test/antdStyles'
import { text } from '../test/texts'
import JsonView, { type JsonViewHandle } from './JsonView'
import { jsonViewHeight, minHeight } from './jsonViewHeight'

function renderView(value: string, onChange = vi.fn()) {
  const handle = createRef<JsonViewHandle>()
  const view = (source: string) => (
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <JsonView label={text('shell.studio.json')} value={source} onChange={onChange} ref={handle} />
      </TextProvider>
    </ThemeModeProvider>
  )
  const { rerender } = render(view(value))
  return { onChange, handle, setValue: (text: string) => rerender(view(text)) }
}

function editorView(): EditorView {
  return EditorView.findFromDOM(screen.getByRole('textbox', { name: text('shell.studio.json') }))!
}

describe('JsonView', () => {
  it('names its content and shows line numbers', () => {
    renderView('{\n  "a": 1\n}')

    expect(screen.getByRole('textbox', { name: text('shell.studio.json') })).toBeInTheDocument()
    expect(document.querySelector('.cm-lineNumbers')).not.toBeNull()
  })

  describe('with antd styles', () => {
    withAntdStyles()

    it('stops the scroller at its end, so the page does not scroll', () => {
      renderView('{}')

      // jsdom's computed style drops a property it does not know, so the test reads the rules that match the scroller.
      const scroller = document.querySelector<HTMLElement>('.cm-scroller')!
      const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules))
      const styleRules = rules.filter((rule): rule is CSSStyleRule => 'selectorText' in rule)
      const matching = styleRules.filter((rule) => scroller.matches(rule.selectorText))
      expect(matching.map((rule) => rule.style.getPropertyValue('overscroll-behavior'))).toContain('contain')
    })
  })

  it('reports an edit', () => {
    const { onChange } = renderView('{}')
    const view = editorView()

    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '{ "a": 1 }' } }))

    expect(onChange).toHaveBeenCalledExactlyOnceWith('{ "a": 1 }')
  })

  it('replaces the text with a new value without reporting it', () => {
    const { onChange, setValue } = renderView('{}')

    setValue('{ "b": 2 }')

    expect(editorView().state.doc.toString()).toBe('{ "b": 2 }')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps a value that came from outside out of its own undo history', () => {
    const { setValue } = renderView('{}')
    setValue('{ "b": 2 }')

    const view = editorView()
    expect(undo(view)).toBe(false)
    expect(view.state.doc.toString()).toBe('{ "b": 2 }')
  })
})

describe('JsonView find bar', () => {
  const markup = '{\n  "a": "item",\n  "b": "item",\n  "c": "item"\n}'

  function openFind(cursor = 0) {
    const rendered = renderView(markup)
    const view = editorView()
    act(() => view.dispatch({ selection: { anchor: cursor } }))
    fireEvent.keyDown(view.contentDOM, { key: 'f', ctrlKey: true })
    return { ...rendered, view }
  }

  const field = () => screen.getByRole('textbox', { name: text('shell.studio.json.findField') })
  const count = () => screen.getByRole('status')

  function search(query: string) {
    fireEvent.input(field(), { target: { value: query } })
  }

  it('counts matches and moves between them with Enter and Shift+Enter', () => {
    openFind()

    search('item')
    expect(count()).toHaveTextContent(text('shell.studio.json.findCount', { current: 1, count: 3 }))

    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(count()).toHaveTextContent(text('shell.studio.json.findCount', { current: 2, count: 3 }))

    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true })
    expect(count()).toHaveTextContent(text('shell.studio.json.findCount', { current: 1, count: 3 }))
  })

  it('wraps from the last match to the first', () => {
    openFind()
    search('item')

    fireEvent.keyDown(field(), { key: 'Enter' })
    fireEvent.keyDown(field(), { key: 'Enter' })
    fireEvent.keyDown(field(), { key: 'Enter' })

    expect(count()).toHaveTextContent(text('shell.studio.json.findCount', { current: 1, count: 3 }))
  })

  it('selects the first match after the cursor where it opened', () => {
    const { view } = openFind(markup.indexOf('item') + 1)

    search('item')

    const second = markup.indexOf('item', markup.indexOf('item') + 1)
    expect(view.state.selection.main.from).toBe(second)
    expect(count()).toHaveTextContent(text('shell.studio.json.findCount', { current: 1, count: 3 }))
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(count()).toHaveTextContent(text('shell.studio.json.findCount', { current: 2, count: 3 }))
  })

  it('says when nothing matches and shows nothing for an empty query', () => {
    openFind()

    search('zzz')
    expect(count()).toHaveTextContent(text('shell.studio.json.findNone'))

    search('')
    expect(count()).toHaveTextContent('')
    expect(count()).not.toHaveTextContent(text('shell.studio.json.findNone'))
  })

  it('closes on Escape and puts focus back in the text', () => {
    const { view } = openFind()
    field().focus()

    fireEvent.keyDown(field(), { key: 'Escape' })

    expect(screen.queryByRole('textbox', { name: text('shell.studio.json.findField') })).not.toBeInTheDocument()
    expect(view.contentDOM.contains(document.activeElement)).toBe(true)
  })

  it('opens from the handle', () => {
    const { handle } = renderView(markup)

    act(() => handle.current!.openFind())

    expect(field()).toBeInTheDocument()
  })
})

describe('JsonView handle', () => {
  it('replaces the text as an edit that is reported once', () => {
    const { onChange, handle } = renderView('{}')

    act(() => handle.current!.replace('{\n  "a": 1\n}'))

    expect(editorView().state.doc.toString()).toBe('{\n  "a": 1\n}')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('{\n  "a": 1\n}')
  })

  it('reports nothing when the text is the same', () => {
    const { onChange, handle } = renderView('{}')

    act(() => handle.current!.replace('{}'))

    expect(onChange).not.toHaveBeenCalled()
  })

  it('lets the author undo a replacement', () => {
    const { handle } = renderView('{}')
    act(() => handle.current!.replace('{ "a": 1 }'))

    const view = editorView()
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe('{}')
  })
})

describe('jsonViewHeight', () => {
  it('is the window height minus the footer, the gap, the top and the space below', () => {
    expect(jsonViewHeight({ windowHeight: 1000, top: 200, footerHeight: 48, below: 90, gap: 16 })).toBe(646)
  })

  it('does not go under the least height in a tiny window', () => {
    expect(jsonViewHeight({ windowHeight: 300, top: 200, footerHeight: 48, below: 90, gap: 16 })).toBe(minHeight)
  })

  it('does not go under a given least height in a short window', () => {
    expect(jsonViewHeight({ windowHeight: 300, top: 200, footerHeight: 0, below: 26, gap: 0, least: 640 })).toBe(640)
  })

  it('fills the window below the top, less the space below, with no footer and no gap', () => {
    expect(jsonViewHeight({ windowHeight: 1100, top: 92, footerHeight: 0, below: 26, gap: 0, least: 640 })).toBe(982)
  })
})
