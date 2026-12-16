import { act, render, screen, waitFor, within } from '@testing-library/react'
import { useContext, useDeferredValue, type ComponentProps, type ReactNode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import userEvent from '@testing-library/user-event'
import { Input } from 'antd'
import { describe, expect, it, vi } from 'vitest'
import { AxisField } from '../platform/AxisField'
import { AxisFieldGroup } from '../platform/AxisFieldGroup'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { buttonColor, buttonVariant } from '../test/antd'
import { ShellAsideHost } from '../test/shellAsideHost'
import { platformCatalog, text } from '../test/texts'
import { ObjectListTable, type ObjectListColumn } from './ObjectListTable'

const items = [
  { name: 'budget', version: '^1.0.0' },
  { name: 'leave', version: '^2.0.0' },
]

const columns: ObjectListColumn[] = [
  { key: 'name', title: 'Unit', kind: 'freeText' },
  { key: 'version', title: 'Edition', kind: 'fixed' },
  { key: 'connectors', title: 'Links', kind: 'freeText' },
]

/**
 * Draws the list in a data router at `address` and the shell's column, where the item's side panel opens. A `loader` runs
 * on every navigation of the route, so a test can hold an address change until it answers.
 */
function renderList(
  onChange = vi.fn(),
  extra: Partial<ComponentProps<typeof ObjectListTable>> = {},
  inset = 0,
  wrap: (list: ReactNode) => ReactNode = (list) => list,
  address = '/studio?app=Shop',
  loader?: () => unknown,
) {
  const element = (
    <ContentInsetContext.Provider value={inset}>
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={[platformCatalog]} development={false}>
          {wrap(
            <ObjectListTable
              pointer="/modules"
              items={items}
              columns={columns}
              itemName="module"
              required={['name']}
              newItem={() => ({ name: '', version: '' })}
              onChange={onChange}
              fields={(copy, change, _index, problem) => (
                <>
                  {columns.map((column) => (
                    <AxisField key={column.key} label={column.title} help="" error={problem(column.key) ?? undefined}>
                      <Input
                        value={String(copy[column.key] ?? '')}
                        onChange={(event) => change(`/${column.key}`, event.target.value)}
                      />
                    </AxisField>
                  ))}
                </>
              )}
              {...extra}
            />,
          )}
        </TextProvider>
      </ThemeModeProvider>
    </ContentInsetContext.Provider>
  )
  const router = createMemoryRouter([{ path: '*', element, loader }], { initialEntries: [address] })
  render(
    <ThemeModeProvider initialMode="light">
      <ShellAsideHost>
        <RouterProvider router={router} />
      </ShellAsideHost>
    </ThemeModeProvider>,
  )
  return Object.assign(onChange, { router })
}

/** Shows the content inset that the context gives the element that reads it. */
function InsetReader({ testId }: { testId: string }) {
  const inset = useContext(ContentInsetContext)
  return <span data-testid={testId}>{inset}</span>
}

const bodyRows = () => screen.getAllByRole('row').slice(1)

/** The item's side panel, by its title. */
const findPanel = (name: string) => screen.findByRole('complementary', { name })
const done = text('shell.sidePanel.done')

describe('the list of objects', () => {
  it('adds no row until the Add module of the panel, and Cancel leaves the list as it was', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const panel = await findPanel('Add module')
    await userEvent.type(within(panel).getByRole('textbox', { name: 'Unit' }), 'payroll')

    expect(bodyRows()).toHaveLength(2)
    await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.cancel') }))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.sidePanel.discard') }))

    expect(onChange).not.toHaveBeenCalled()
    expect(bodyRows()).toHaveLength(2)
  })

  it('writes the list with the new item with one change on Done of Add', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const panel = await findPanel('Add module')
    await userEvent.type(within(panel).getByRole('textbox', { name: 'Unit' }), 'payroll')
    await userEvent.click(within(panel).getByRole('button', { name: 'Add module' }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules', [...items, { name: 'payroll', version: '' }])
  })

  it('edits a copy and writes the whole item with one change on Done of Edit', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    await userEvent.type(within(panel).getByRole('textbox', { name: 'Edition' }), '.1')

    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(within(panel).getByRole('button', { name: done }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules/0', { name: 'budget', version: '^1.0.0.1' })
  })

  it('keeps Done on while a required field of the copy is empty', async () => {
    renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    await userEvent.clear(within(panel).getByRole('textbox', { name: 'Unit' }))

    expect(within(panel).getByRole('button', { name: done })).toBeEnabled()
  })

  it('shows what to fill in under an empty required field, focuses it and keeps the panel open on Done', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    await userEvent.clear(within(panel).getByRole('textbox', { name: 'Unit' }))
    await userEvent.click(within(panel).getByRole('button', { name: done }))

    expect(within(panel).getByText(text('shell.studio.list.required'))).toBeVisible()
    expect(within(panel).getByRole('textbox', { name: 'Unit' })).toHaveAttribute('aria-invalid', 'true')
    expect(within(panel).getByRole('textbox', { name: 'Unit' })).toHaveFocus()
    expect(panel).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('focuses the first empty field when its error is drawn after the render of Done', async () => {
    // The deferred value draws the error one render after the one that Done causes, as a panel may draw late.
    function LateField({
      title,
      error,
      children,
    }: {
      title: string
      error: string | null
      children: ComponentProps<typeof AxisField>['children']
    }) {
      return (
        <AxisField label={title} help="" error={useDeferredValue(error) ?? undefined}>
          {children}
        </AxisField>
      )
    }
    renderList(vi.fn(), {
      required: ['name', 'version'],
      fields: (copy, change, _index, problem) => (
        <>
          {columns.slice(0, 2).map((column) => (
            <LateField key={column.key} title={column.title} error={problem(column.key)}>
              <Input
                value={String(copy[column.key] ?? '')}
                onChange={(event) => change(`/${column.key}`, event.target.value)}
              />
            </LateField>
          ))}
        </>
      ),
    })

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const panel = await findPanel('Add module')
    await userEvent.click(within(panel).getByRole('button', { name: 'Add module' }))

    expect(within(panel).getAllByText(text('shell.studio.list.required'))).toHaveLength(2)
    expect(within(panel).getByRole('textbox', { name: 'Unit' })).toHaveAttribute('aria-invalid', 'true')
    expect(within(panel).getByRole('textbox', { name: 'Unit' })).toHaveFocus()
  })

  it('removes the message and the mark once the field is filled, then Done writes the item with one change', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    const name = within(panel).getByRole('textbox', { name: 'Unit' })
    await userEvent.clear(name)
    await userEvent.click(within(panel).getByRole('button', { name: done }))
    expect(name).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(name, 'budget2')

    expect(within(panel).queryByText(text('shell.studio.list.required'))).toBeNull()
    expect(name).not.toHaveAttribute('aria-invalid')
    await userEvent.click(within(panel).getByRole('button', { name: done }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules/0', { name: 'budget2', version: '^1.0.0' })
  })

  it('leaves out a column that is empty on every row, while the panel keeps its field', async () => {
    renderList()

    expect(screen.getByRole('columnheader', { name: 'Edition' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Links' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')

    expect(within(panel).getByRole('textbox', { name: 'Links' })).toBeInTheDocument()
  })

  it('writes nothing at the item on Remove', async () => {
    const onChange = renderList()

    expect(screen.getByRole('button', { name: 'Remove 2' }).querySelector('.anticon-delete')).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Remove 2' }))

    expect(onChange).toHaveBeenCalledWith('/modules/1', undefined)
  })

  it('makes the first cell a link to the item at its pointer', () => {
    renderList()

    expect(screen.getByRole('link', { name: 'budget' })).toHaveAttribute(
      'href',
      expect.stringContaining('item=%2Fmodules%2F0'),
    )
    expect(screen.getByRole('link', { name: 'leave' })).toHaveAttribute(
      'href',
      expect.stringContaining('item=%2Fmodules%2F1'),
    )
  })

  it('opens no dialog for an item, and follows the address with the panel', async () => {
    const { router } = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'leave' }))
    await findPanel('Edit module')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(new URLSearchParams(router.state.location.search).get('item')).toBe('/modules/1')
  })

  it('opens the panel of the item that the address names', async () => {
    renderList(vi.fn(), {}, 0, (list) => list, '/studio?app=Shop&item=/modules/1')

    const panel = await findPanel('Edit module')

    expect(within(panel).getByRole('textbox', { name: 'Unit' })).toHaveValue('leave')
  })

  it('opens no panel for an item that no row has, and removes it from the address', async () => {
    const { router } = renderList(vi.fn(), {}, 0, (list) => list, '/studio?app=Shop&item=/modules/9')

    await act(async () => {})

    expect(screen.queryByRole('complementary')).toBeNull()
    expect(router.state.location.search).toBe('?app=Shop')
  })

  it('closes the panel on Back, and opens it again on Forward', async () => {
    const { router } = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    await findPanel('Edit module')
    await act(() => router.navigate(-1))
    expect(screen.queryByRole('complementary')).toBeNull()

    await act(() => router.navigate(1))
    expect(await findPanel('Edit module')).toBeVisible()
  })

  it('closes the panel and the address on Done, and on Cancel', async () => {
    const { router } = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.cancel') }))
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(router.state.location.search).toBe('?app=Shop')

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    await userEvent.click(within(await findPanel('Edit module')).getByRole('button', { name: done }))
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(router.state.location.search).toBe('?app=Shop')
  })

  it('closes the panel for good on Done before the address of its opening has arrived', async () => {
    let held = false
    let answer!: () => void
    const gate = new Promise<null>((resolve) => (answer = () => resolve(null)))
    const { router } = renderList(
      vi.fn(),
      {},
      0,
      (list) => list,
      '/studio?app=Shop',
      () => (held ? gate : null),
    )

    await screen.findByRole('link', { name: 'budget' })
    held = true
    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    expect(router.state.navigation.state).toBe('loading')

    await userEvent.click(within(panel).getByRole('button', { name: done }))
    await act(async () => answer())
    await waitFor(() => expect(router.state.navigation.state).toBe('idle'))

    expect(screen.queryByRole('complementary')).toBeNull()
    expect(router.state.location.search).toBe('?app=Shop')
    expect(router.state.historyAction).toBe('REPLACE')
  })

  it('writes no address for an item being added, and drops the one of an open item', async () => {
    const { router } = renderList(vi.fn(), {}, 0, (list) => list, '/studio?app=Shop&item=/modules/0')
    await findPanel('Edit module')

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))

    expect(await findPanel('Add module')).toBeVisible()
    expect(router.state.location.search).toBe('?app=Shop')
  })

  it('closes the panel of a removed row, and moves the panel of an item below it', async () => {
    const { router } = renderList(vi.fn(), {}, 0, (list) => list, '/studio?app=Shop&item=/modules/1')
    await findPanel('Edit module')

    await userEvent.click(screen.getByRole('button', { name: 'Remove 1' }))

    expect(new URLSearchParams(router.state.location.search).get('item')).toBe('/modules/0')
    expect(screen.getByRole('complementary', { name: 'Edit module' })).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Remove 1' }))

    expect(screen.queryByRole('complementary')).toBeNull()
    expect(router.state.location.search).toBe('?app=Shop')
  })

  it('asks before Cancel drops edits, and keeps them on Keep editing', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    await userEvent.type(within(panel).getByRole('textbox', { name: 'Edition' }), '.1')
    await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.cancel') }))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.sidePanel.keepEditing') }))

    expect(within(panel).getByRole('textbox', { name: 'Edition' })).toHaveValue('^1.0.0.1')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('asks before Cancel drops edits that the caller holds outside the copy', async () => {
    renderList(vi.fn(), { holding: true })

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    const panel = await findPanel('Edit module')
    await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.cancel') }))

    expect(await screen.findByRole('button', { name: text('shell.sidePanel.discard') })).toBeVisible()
  })

  it('calls onDone right after Done writes the item, and onCancel on Cancel, not the other', async () => {
    const calls: string[] = []
    const onChange = vi.fn(() => calls.push('change'))
    renderList(onChange, { onDone: () => calls.push('done'), onCancel: () => calls.push('cancel') })

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    await userEvent.click(
      within(await findPanel('Edit module')).getByRole('button', { name: text('shell.sidePanel.cancel') }),
    )
    expect(calls).toEqual(['cancel'])

    await userEvent.click(screen.getByRole('link', { name: 'budget' }))
    await userEvent.click(within(await findPanel('Edit module')).getByRole('button', { name: done }))
    expect(calls).toEqual(['cancel', 'change', 'done'])
  })

  it('draws Add… on the table toolbar in the main role outside any heading, and opens the panel with it', async () => {
    const onChange = renderList(vi.fn())

    const add = within(screen.getByTestId('axis-table-actions')).getByRole('button', { name: 'Add module…' })
    expect(buttonColor(add)).toBe('primary')
    expect(buttonVariant(add)).toBe('outlined')
    expect(screen.getAllByRole('button', { name: 'Add module…' })).toHaveLength(1)
    await userEvent.click(add)
    expect(await findPanel('Add module')).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('draws Add… on the title row of a field group with no action, and no table toolbar', async () => {
    renderList(vi.fn(), {}, 0, (list) => (
      <AxisFieldGroup title={text('shell.studio.section.application.modules')} help="">
        {list}
      </AxisFieldGroup>
    ))

    const group = screen.getByRole('group', { name: text('shell.studio.section.application.modules') })
    const add = await within(group.querySelector('legend')!).findByRole('button', { name: 'Add module…' })
    expect(buttonColor(add)).toBe('primary')
    expect(screen.queryByTestId('axis-table-actions')).toBeNull()
  })

  it('keeps the Add… of a list in the edit panel inside the panel, not on the heading behind it', async () => {
    renderList(
      vi.fn(),
      {
        fields: () => (
          <ObjectListTable
            pointer="/connectors"
            items={[]}
            columns={[{ key: 'name', title: 'Name', kind: 'freeText' }]}
            itemName="connector"
            required={[]}
            newItem={() => ({})}
            fields={() => null}
            onChange={vi.fn()}
          />
        ),
      },
      0,
      (list) => (
        <SectionParts>
          <SectionPart
            testName="modules"
            heading={{ title: text('shell.studio.section.application.modules'), line: '' }}
          >
            {list}
          </SectionPart>
        </SectionParts>
      ),
    )

    const row = screen.getByTestId('studio-section-modules').firstElementChild as HTMLElement
    await userEvent.click(await within(row).findByRole('button', { name: 'Add module…' }))
    const panel = await findPanel('Add module')

    const panelActions = within(panel).getByTestId('axis-table-actions')
    expect(within(panelActions).getByRole('button', { name: 'Add connector…' })).toBeVisible()
    expect(within(row).queryByRole('button', { name: 'Add connector…' })).toBeNull()
  })

  it('draws the mark of a row after the link in its first cell', () => {
    renderList(vi.fn(), { firstCellMark: (index) => (index === 1 ? <span>Marked</span> : null) })

    expect(within(bodyRows()[0]).queryByText('Marked')).toBeNull()
    expect(within(bodyRows()[1]).getByText('Marked')).toBeVisible()
  })

  it('gives the fields of the item panel no page inset, beside a row of the list that keeps the inset of the page', async () => {
    renderList(
      vi.fn(),
      {
        fields: () => <InsetReader testId="panel" />,
        firstCellMark: (index) => (index === 0 ? <InsetReader testId="page" /> : null),
      },
      24,
    )

    expect(screen.getByTestId('page')).toHaveTextContent('24')
    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const panel = await findPanel('Add module')

    expect(within(panel).getByTestId('panel')).toHaveTextContent('0')
  })

  it('gives the fields the index of the item to edit', async () => {
    const indexes: number[] = []
    renderList(vi.fn(), {
      fields: (_copy, _change, index) => {
        indexes.push(index)
        return null
      },
    })

    await userEvent.click(screen.getByRole('link', { name: 'leave' }))
    await findPanel('Edit module')
    expect(indexes.at(-1)).toBe(1)
  })

  it('gives the fields the length of the list as the index of an item to add', async () => {
    const indexes: number[] = []
    renderList(vi.fn(), {
      fields: (_copy, _change, index) => {
        indexes.push(index)
        return null
      },
    })

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    await findPanel('Add module')
    expect(indexes.at(-1)).toBe(2)
  })
})
