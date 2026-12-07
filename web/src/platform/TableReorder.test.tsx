import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { fillText } from './fillText'
import { AxisTable, type AxisColumn, type AxisTableProps } from './AxisTable'
import { TextProvider } from './TextProvider'
import { text } from '../test/texts'

interface Task {
  id: string
  name: string
}

const first: Task = { id: 'a', name: 'Buy paper' }
const second: Task = { id: 'b', name: 'Sign contract' }
const third: Task = { id: 'c', name: 'Book room' }
const tasks = [first, second, third]
const nameColumn: AxisColumn<Task> = {
  key: 'name',
  title: 'Headline',
  dataIndex: 'name',
  kind: 'freeText',
  searchText: (row) => row.name,
  filter: { kind: 'text', value: (row) => row.name },
}

function renderTable(props: Partial<AxisTableProps<Task>> = {}, texts: Record<string, string> = platformEnglish) {
  return render(
    <MemoryRouter>
      <TextProvider catalogs={[{ texts, fallbackTexts: texts }]} development={false}>
        <AxisTable<Task>
          columns={[nameColumn]}
          rowKey={(row) => row.id}
          dataSource={tasks}
          pagination={false}
          reorder={{ onReorder: vi.fn(), nameOf: (row) => row.name }}
          {...props}
        />
      </TextProvider>
    </MemoryRouter>,
  )
}

/** The drag handles, once the drag code has loaded: until then the table shows its handles off. */
async function handles(name: string) {
  await waitFor(() => expect(screen.getAllByRole('button', { name })[0]).toBeEnabled())
  return screen.getAllByRole('button', { name })
}

/** jsdom has no layout, so each row stands 40 px under the one before it, which the keyboard move measures. */
function stackRows() {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = this.matches('tr[data-row-key]')
      ? [...document.querySelectorAll('tr[data-row-key]')].indexOf(this)
      : 0
    const top = this.matches('tr[data-row-key]') ? index * 40 : 0
    const height = this.matches('tr[data-row-key]') ? 40 : 0
    return { top, bottom: top + height, left: 0, right: 600, width: 600, height, x: 0, y: top, toJSON: () => ({}) }
  })
}

afterEach(() => vi.restoreAllMocks())

describe('AxisTable reorder', () => {
  it('moves a row with the keyboard and calls reorder with every row in its new order', async () => {
    stackRows()
    const onReorder = vi.fn()
    const user = userEvent.setup()
    renderTable({ reorder: { onReorder, nameOf: (row) => row.name } })
    const [handle] = await handles(text('shell.table.dragToReorder'))

    handle.focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowDown}')
    await user.keyboard(' ')

    await waitFor(() => expect(onReorder).toHaveBeenCalledWith([second, first, third]))
    expect(onReorder).toHaveBeenCalledTimes(1)
  })

  it('cancels a move on Escape and leaves the order alone', async () => {
    stackRows()
    const onReorder = vi.fn()
    const user = userEvent.setup()
    renderTable({ reorder: { onReorder, nameOf: (row) => row.name } })
    const [handle] = await handles(text('shell.table.dragToReorder'))

    handle.focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowDown}')
    await user.keyboard('{Escape}')

    expect(onReorder).not.toHaveBeenCalled()
  })

  it('turns every handle off while a search is applied, with the reason as its name and tooltip', async () => {
    const user = userEvent.setup()
    renderTable({ view: { query: { page: 1, pageSize: 20, sort: null, search: 'r' }, onChange: vi.fn() } })

    const off = await screen.findAllByRole('button', { name: text('shell.table.reorderOff') })

    expect(off).toHaveLength(tasks.length)
    off.forEach((handle) => expect(handle).toBeDisabled())
    await user.hover(off[0])
    expect(await screen.findByRole('tooltip')).toHaveTextContent(text('shell.table.reorderOff'))
    expect(screen.queryByRole('button', { name: text('shell.table.dragToReorder') })).not.toBeInTheDocument()
  })

  it('turns every handle off while a filter is applied', async () => {
    renderTable({
      view: {
        query: {
          page: 1,
          pageSize: 20,
          sort: null,
          filter: { all: [{ field: 'name', op: 'contains', value: 'r' }] },
        },
        onChange: vi.fn(),
      },
    })

    const off = await screen.findAllByRole('button', { name: text('shell.table.reorderOff') })

    off.forEach((handle) => expect(handle).toBeDisabled())
  })

  it.each([
    ['English', platformEnglish],
    ['Vietnamese', platformVietnamese],
  ])('announces the picked up row, its name and place in %s', async (_language, texts) => {
    stackRows()
    const user = userEvent.setup()
    renderTable({}, texts)
    const [handle] = await handles(texts['shell.table.dragToReorder' as keyof typeof texts])

    handle.focus()
    await user.keyboard(' ')

    const live = await screen.findByRole('status')
    const pickedUp = fillText(texts['shell.table.reorderPickedUp' as keyof typeof texts], {
      name: first.name,
      position: 1,
      count: 3,
    })
    await waitFor(() => expect(live).toHaveTextContent(pickedUp))
    expect(pickedUp).toContain(first.name)

    await user.keyboard('{ArrowDown}')
    await waitFor(() =>
      expect(live).toHaveTextContent(
        fillText(texts['shell.table.reorderOver' as keyof typeof texts], { name: first.name, position: 2, count: 3 }),
      ),
    )
    expect(
      screen.getByText(texts['shell.table.reorderInstructions' as keyof typeof texts], { exact: true }),
    ).toBeInTheDocument()
  })

  it('draws no handle and no handle column in a table without reorder', () => {
    renderTable({ reorder: undefined })

    expect(screen.queryByRole('button', { name: text('shell.table.dragToReorder') })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: text('shell.table.dragToReorder') })).not.toBeInTheDocument()
    expect(screen.getAllByRole('columnheader')).toHaveLength(1)
    expect(within(screen.getAllByRole('row')[1]).getAllByRole('cell')).toHaveLength(1)
  })

  it('names the handle column for a screen reader without showing words', async () => {
    renderTable()

    const head = await screen.findByRole('columnheader', { name: text('shell.table.dragToReorder') })

    expect(head).toBeInTheDocument()
    expect(head.firstElementChild).toHaveStyle({ position: 'absolute' })
  })
})
