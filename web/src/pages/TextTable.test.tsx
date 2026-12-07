import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { useThemeMode } from '../platform/themeMode'
import { chooseOption, hasErrorStatus, isSortableHeader, optionTexts } from '../test/antd'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { text } from '../test/texts'
import type { DesignerLayer } from './LayerMarkViews'
import { TextTable, type TextColumn } from './TextTable'

const columns: TextColumn[] = [
  { id: 'en-id', locale: 'en', texts: { greeting: 'Hello', farewell: 'Goodbye' }, editable: true },
  { id: 'vi-id', locale: 'vi', texts: { greeting: 'Xin chào', farewell: 'Tạm biệt' }, editable: false },
]

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

type Add = (key: string, texts: Record<string, string>) => Promise<'added' | 'invalid' | 'failed'>

/** The address of the page, which holds the table's search and page. */
function LocationProbe() {
  return <output data-testid="location">{useLocation().search}</output>
}

function renderTable(
  data: TextColumn[] = columns,
  onChange = vi.fn(),
  onAdd = vi.fn<Add>(async () => 'added'),
  address = '/',
  layer?: DesignerLayer,
) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <ThemeModeProvider>
        <ThemeRoot>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <TextTable tableKey="test.texts" columns={data} onChange={onChange} onAdd={onAdd} layer={layer} />
          </TextProvider>
        </ThemeRoot>
      </ThemeModeProvider>
      <LocationProbe />
    </MemoryRouter>,
  )
  return { onChange, onAdd }
}

function shownKeys() {
  return screen.queryAllByTestId('studio-text-row').map((row) => row.getAttribute('data-key'))
}

afterEach(() => localStorage.clear())

describe.each(['light', 'dark'])('TextTable in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('renders inside the theme root with its headers and cells', () => {
    renderTable()

    const table = screen.getByTestId('studio-text-table')
    expect(table.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    expect(table).toBeVisible()
    for (const name of [text('shell.studio.texts.key'), 'en', 'vi']) {
      expect(within(table).getByRole('columnheader', { name })).toBeVisible()
    }
    expect(shownKeys()).toEqual(['farewell', 'greeting'])
    const greeting = screen.getAllByTestId('studio-text-row')[1]
    expect(within(greeting).getByRole('textbox', { name: 'en' })).toHaveValue('Hello')
    expect(within(greeting).getByText('Xin chào')).toBeVisible()
  })
})

describe('TextTable', () => {
  it('puts the layer mark in the Key cell, and the Columns dialog lists only the named columns', async () => {
    const layer: DesignerLayer = {
      elements: [{ list: '/texts', key: 'farewell', mark: 'added' }],
      disabled: false,
      onReset: vi.fn(),
    }
    renderTable(
      columns,
      vi.fn(),
      vi.fn<Add>(async () => 'added'),
      '/',
      layer,
    )

    const row = screen.getAllByTestId('studio-text-row').find((candidate) => candidate.dataset.key === 'farewell')!
    const [keyCell] = within(row).getAllByRole('cell')
    expect(within(keyCell).getByTestId(/^studio-layer-mark-\/texts\//)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
    const labels = within(dialog())
      .getAllByRole('checkbox')
      .map((box) => box.closest('label')?.textContent?.trim())
    expect(labels).toEqual([text('shell.studio.texts.key'), 'en', 'vi'])
  })

  it('searches the text of any locale on Enter and keeps the search in the address', async () => {
    renderTable()
    const search = screen.getByRole('searchbox', { name: text('shell.table.search') })

    await userEvent.type(search, 'XIN{Enter}')
    expect(screen.getByTestId('location')).toHaveTextContent('search=XIN')
    expect(shownKeys()).toEqual(['greeting'])

    await userEvent.clear(search)
    await userEvent.type(search, 'goodBYE{Enter}')
    expect(shownKeys()).toEqual(['farewell'])
  })

  it('searches part of a key in another letter case and shows only that key row', async () => {
    renderTable()

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'FARE{Enter}')

    expect(shownKeys()).toEqual(['farewell'])
  })

  it('filters the text of a locale through Filter and keeps the filter in the address', async () => {
    renderTable()

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') }))
    expect(optionTexts()).toEqual([text('shell.studio.texts.key'), 'en', 'vi'])
    await chooseOption('vi')
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.contains'))
    await userEvent.type(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') }), 'chào')
    await clickInDialog(text('shell.table.filterApply'))

    expect(shownKeys()).toEqual(['greeting'])
    expect(screen.getByTestId('location')).toHaveTextContent('filter=')
  })

  it('keeps the keys that a locale lacks when the filter on that locale is empty', async () => {
    renderTable([
      { id: 'en-id', locale: 'en', texts: { greeting: 'Hello', farewell: 'Goodbye' }, editable: true },
      { id: 'vi-id', locale: 'vi', texts: { greeting: 'Xin chào' }, editable: false },
    ])

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterColumn'), 0, 'vi')
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.empty'))
    await clickInDialog(text('shell.table.filterApply'))

    expect(shownKeys()).toEqual(['farewell'])
    expect(screen.getByTestId('location')).toHaveTextContent('filter=')
  })

  it('opens the same rows from a link with a filter on the key', () => {
    const filter = JSON.stringify({ all: [{ field: 'key', op: 'contains', value: 'fare' }] })
    renderTable(
      columns,
      vi.fn(),
      vi.fn<Add>(async () => 'added'),
      `/?${new URLSearchParams({ filter })}`,
    )

    expect(shownKeys()).toEqual(['farewell'])
  })

  it('sorts the keys by the Key header, descending on the second click, and the locale headers do not sort', async () => {
    renderTable([
      { id: 'en-id', locale: 'en', texts: { 'b.two': 'Two', 'a.one': 'One', 'c.three': 'Three' }, editable: true },
    ])
    const keyHeader = () =>
      within(screen.getByTestId('studio-text-table')).getByRole('columnheader', {
        name: text('shell.studio.texts.key'),
      })

    expect(shownKeys()).toEqual(['a.one', 'b.two', 'c.three'])
    expect(isSortableHeader(keyHeader())).toBe(true)
    await userEvent.click(keyHeader())
    expect(shownKeys()).toEqual(['a.one', 'b.two', 'c.three'])
    await userEvent.click(keyHeader())
    expect(shownKeys()).toEqual(['c.three', 'b.two', 'a.one'])
    expect(screen.getByTestId('location')).toHaveTextContent('sort=')

    const localeHeader = within(screen.getByTestId('studio-text-table')).getByRole('columnheader', { name: 'en' })
    expect(isSortableHeader(localeHeader)).toBe(false)
    await userEvent.click(localeHeader)
    expect(shownKeys()).toEqual(['c.three', 'b.two', 'a.one'])
  })

  it('shows 20 rows on the first page of a table with 21 keys', () => {
    const texts = Object.fromEntries(
      Array.from({ length: 21 }, (_, index) => [`key${String(index).padStart(2, '0')}`, 'Text']),
    )
    renderTable([{ id: 'en-id', locale: 'en', texts, editable: true }])

    expect(shownKeys()).toHaveLength(20)
    expect(shownKeys()).not.toContain('key20')
  })

  it('edits the open column and sets an empty string when a cell is cleared', async () => {
    const { onChange } = renderTable()
    const row = screen.getAllByTestId('studio-text-row')[1]
    const cell = within(row).getByRole('textbox', { name: 'en' })

    await userEvent.type(cell, '!')
    expect(onChange).toHaveBeenLastCalledWith('/texts/greeting', 'Hello!')
    await userEvent.clear(cell)
    expect(onChange).toHaveBeenLastCalledWith('/texts/greeting', '')
    expect(within(row).queryByRole('textbox', { name: 'vi' })).not.toBeInTheDocument()
  })

  it('marks a key that a column lacks as missing, and an editable cell adds it when typed in', async () => {
    const { onChange } = renderTable([
      { id: 'en-id', locale: 'en', texts: { greeting: 'Hello' }, editable: true },
      { id: 'vi-id', locale: 'vi', texts: { greeting: 'Xin chào', 'a/b~c': 'x' }, editable: false },
    ])
    const row = screen.getAllByTestId('studio-text-row')[0]

    expect(within(row).getByText(text('shell.studio.texts.missing'))).toBeVisible()
    await userEvent.type(within(row).getByRole('textbox', { name: 'en' }), 'y')
    expect(onChange).toHaveBeenLastCalledWith('/texts/a~1b~0c', 'y')
  })

  it('adds a key with a text for every locale and clears the inputs', async () => {
    const { onAdd } = renderTable()
    const add = screen.getByTestId('studio-text-add')

    await userEvent.type(within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') }), ' hi ')
    await userEvent.type(within(add).getByRole('textbox', { name: 'en' }), 'Hi')
    await userEvent.click(within(add).getByRole('button', { name: text('shell.studio.texts.addKey') }))

    expect(onAdd).toHaveBeenCalledWith('hi', { en: 'Hi', vi: '' })
    expect(within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') })).toHaveValue('')
    expect(within(add).getByRole('textbox', { name: 'en' })).toHaveValue('')
  })

  it('refuses a key that exists, an empty key and a key with a slash, and calls nothing', async () => {
    const { onAdd } = renderTable()
    const add = screen.getByTestId('studio-text-add')
    const key = within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') })
    const button = within(add).getByRole('button', { name: text('shell.studio.texts.addKey') })

    await userEvent.type(key, 'greeting')
    await userEvent.click(button)
    expect(within(add).getByText(text('shell.studio.texts.keyExists'))).toBeVisible()

    await userEvent.clear(key)
    await userEvent.click(button)
    expect(within(add).getByText(text('shell.studio.texts.keyInvalid'))).toBeVisible()

    await userEvent.type(key, 'a/b')
    await userEvent.click(button)
    expect(within(add).getByText(text('shell.studio.texts.keyInvalid'))).toBeVisible()
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('marks New key in error on a refused Add key and clears the mark once the key is right', async () => {
    const { onAdd } = renderTable()
    const add = screen.getByTestId('studio-text-add')
    const key = within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') })

    await userEvent.type(key, 'greeting')
    await userEvent.click(within(add).getByRole('button', { name: text('shell.studio.texts.addKey') }))

    expect(key).toHaveAttribute('aria-invalid', 'true')
    expect(hasErrorStatus(key)).toBe(true)
    expect(key).toHaveFocus()
    expect(key).toHaveAccessibleDescription(text('shell.studio.texts.keyExists'))
    expect(within(add).getByRole('textbox', { name: 'en' })).not.toHaveAttribute('aria-invalid')
    expect(within(add).getByRole('textbox', { name: 'vi' })).not.toHaveAttribute('aria-invalid')

    await userEvent.type(key, 's')

    expect(key).not.toHaveAttribute('aria-invalid')
    expect(hasErrorStatus(key)).toBe(false)
    expect(key).not.toHaveAccessibleDescription(text('shell.studio.texts.keyExists'))
    expect(within(add).queryByTestId('studio-text-add-problem')).toBeNull()
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('keeps the inputs and shows a failure when the key could not be added', async () => {
    const { onAdd } = renderTable(
      columns,
      vi.fn(),
      vi.fn<Add>(async () => 'failed'),
    )
    const add = screen.getByTestId('studio-text-add')

    await userEvent.type(within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') }), 'hi')
    await userEvent.click(within(add).getByRole('button', { name: text('shell.studio.texts.addKey') }))

    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(await within(add).findByText(text('shell.studio.texts.addFailed'))).toBeVisible()
    expect(within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') })).toHaveValue('hi')
  })

  it('shares the add row width equally between the key and each locale, with Add key under them', () => {
    renderTable()
    const add = screen.getByTestId('studio-text-add')
    const boxes = within(add).getAllByRole('textbox')
    const wrappers = boxes.map((box) => box.parentElement as HTMLElement)

    // Each box fills its wrapper, and none keeps a fixed width of its own.
    for (const box of boxes) {
      expect(box).toHaveStyle({ width: '100%' })
      expect(box.style.width).toBe('100%')
    }
    expect(wrappers[0].style.flex).not.toBe('')
    for (const wrapper of wrappers) {
      expect(wrapper.style.flex).toBe(wrappers[0].style.flex)
    }
    const button = within(add).getByRole('button', { name: text('shell.studio.texts.addKey') })
    expect(wrappers.filter((wrapper) => wrapper.parentElement?.contains(button))).toEqual([])
  })
})
