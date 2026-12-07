import { render, screen, within } from '@testing-library/react'
import { useContext, useDeferredValue, type ComponentProps, type ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { Input } from 'antd'
import { describe, expect, it, vi } from 'vitest'
import { AxisField } from '../platform/AxisField'
import { AxisFieldGroup } from '../platform/AxisFieldGroup'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { designTokensFor } from '../platform/designTokens'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { buttonColor, buttonVariant, dialogBox } from '../test/antd'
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

function renderList(
  onChange = vi.fn(),
  large = false,
  extra: Partial<ComponentProps<typeof ObjectListTable>> = {},
  inset = 0,
  wrap: (list: ReactNode) => ReactNode = (list) => list,
) {
  render(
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
              large={large}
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
    </ContentInsetContext.Provider>,
  )
  return onChange
}

/** Shows the content inset that the context gives the element that reads it. */
function InsetReader({ testId }: { testId: string }) {
  const inset = useContext(ContentInsetContext)
  return <span data-testid={testId}>{inset}</span>
}

const bodyRows = () => screen.getAllByRole('row').slice(1)

describe('the list of objects', () => {
  it('adds no row until Done, and Cancel leaves the list as it was', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add module' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Unit' }), 'payroll')

    expect(bodyRows()).toHaveLength(2)
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.cancel') }))

    expect(onChange).not.toHaveBeenCalled()
    expect(bodyRows()).toHaveLength(2)
  })

  it('writes the list with the new item with one change on Done of Add', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add module' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Unit' }), 'payroll')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.list.done') }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules', [...items, { name: 'payroll', version: '' }])
  })

  it('edits a copy and writes the whole item with one change on Done of Edit', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit module' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Edition' }), '.1')

    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.list.done') }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules/0', { name: 'budget', version: '^1.0.0.1' })
  })

  it('keeps Done on while a required field of the copy is empty', async () => {
    renderList()

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit module' })
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Unit' }))

    expect(within(dialog).getByRole('button', { name: text('shell.studio.list.done') })).toBeEnabled()
  })

  it('shows what to fill in under an empty required field, focuses it and keeps the dialog open on Done', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit module' })
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Unit' }))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.list.done') }))

    expect(within(dialog).getByText(text('shell.studio.list.required'))).toBeVisible()
    expect(within(dialog).getByRole('textbox', { name: 'Unit' })).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByRole('textbox', { name: 'Unit' })).toHaveFocus()
    expect(dialog).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('focuses the first empty field when its error is drawn after the render of Done', async () => {
    // The deferred value draws the error one render after the one that Done causes, as a dialog may draw late.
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
    renderList(vi.fn(), false, {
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
    const dialog = await screen.findByRole('dialog', { name: 'Add module' })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.list.done') }))

    expect(within(dialog).getAllByText(text('shell.studio.list.required'))).toHaveLength(2)
    expect(within(dialog).getByRole('textbox', { name: 'Unit' })).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByRole('textbox', { name: 'Unit' })).toHaveFocus()
  })

  it('removes the message and the mark once the field is filled, then Done writes the item with one change', async () => {
    const onChange = renderList()

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit module' })
    const name = within(dialog).getByRole('textbox', { name: 'Unit' })
    await userEvent.clear(name)
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.list.done') }))
    expect(name).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(name, 'budget2')

    expect(within(dialog).queryByText(text('shell.studio.list.required'))).toBeNull()
    expect(name).not.toHaveAttribute('aria-invalid')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.list.done') }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules/0', { name: 'budget2', version: '^1.0.0' })
  })

  it('leaves out a column that is empty on every row, while the dialog keeps its field', async () => {
    renderList()

    expect(screen.getByRole('columnheader', { name: 'Edition' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Links' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit module' })

    expect(within(dialog).getByRole('textbox', { name: 'Links' })).toBeInTheDocument()
  })

  it('writes nothing at the item on Remove', async () => {
    const onChange = renderList()

    expect(screen.getByRole('button', { name: 'Remove 2' }).querySelector('.anticon-delete')).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Remove 2' }))

    expect(onChange).toHaveBeenCalledWith('/modules/1', undefined)
  })

  it('opens a large dialog for an item that holds a list or a map', async () => {
    renderList(vi.fn(), true)

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add module' })

    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.large}px` })
  })

  it('calls onDone right after Done writes the item, and onCancel on Cancel, not the other', async () => {
    const calls: string[] = []
    const onChange = vi.fn(() => calls.push('change'))
    renderList(onChange, false, { onDone: () => calls.push('done'), onCancel: () => calls.push('cancel') })

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: text('shell.studio.cancel') }),
    )
    expect(calls).toEqual(['cancel'])

    await userEvent.click(screen.getByRole('button', { name: 'budget' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: text('shell.studio.list.done') }),
    )
    expect(calls).toEqual(['cancel', 'change', 'done'])
  })

  it('draws Add… on the table toolbar in the main role outside any heading, and opens the dialog with it', async () => {
    const onChange = renderList(vi.fn())

    const add = within(screen.getByTestId('axis-table-actions')).getByRole('button', { name: 'Add module…' })
    expect(buttonColor(add)).toBe('primary')
    expect(buttonVariant(add)).toBe('outlined')
    expect(screen.getAllByRole('button', { name: 'Add module…' })).toHaveLength(1)
    await userEvent.click(add)
    expect(await screen.findByRole('dialog', { name: 'Add module' })).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('draws Add… on the title row of a field group with no action, and no table toolbar', async () => {
    renderList(vi.fn(), false, {}, 0, (list) => (
      <AxisFieldGroup title={text('shell.studio.section.application.modules')} help="">
        {list}
      </AxisFieldGroup>
    ))

    const group = screen.getByRole('group', { name: text('shell.studio.section.application.modules') })
    const add = await within(group.querySelector('legend')!).findByRole('button', { name: 'Add module…' })
    expect(buttonColor(add)).toBe('primary')
    expect(screen.queryByTestId('axis-table-actions')).toBeNull()
  })

  it('keeps the Add… of a list in the edit dialog inside the dialog, not on the heading behind it', async () => {
    renderList(
      vi.fn(),
      false,
      {
        fields: () => (
          <ObjectListTable
            pointer="/connectors"
            items={[]}
            columns={[{ key: 'name', title: 'Name', kind: 'freeText' }]}
            itemName="connector"
            required={[]}
            large={false}
            newItem={() => ({})}
            fields={() => null}
            onChange={vi.fn()}
          />
        ),
      },
      0,
      (list) => (
        <SectionParts>
          <SectionPart testName="modules" heading={{ title: text('shell.studio.section.application.modules') }}>
            {list}
          </SectionPart>
        </SectionParts>
      ),
    )

    const row = screen.getByTestId('studio-section-modules').firstElementChild as HTMLElement
    await userEvent.click(await within(row).findByRole('button', { name: 'Add module…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add module' })

    const dialogActions = within(dialog).getByTestId('axis-table-actions')
    expect(within(dialogActions).getByRole('button', { name: 'Add connector…' })).toBeVisible()
    expect(within(row).queryByRole('button', { name: 'Add connector…' })).toBeNull()
  })

  it('draws the mark of a row after the link in its first cell', () => {
    renderList(vi.fn(), false, { firstCellMark: (index) => (index === 1 ? <span>Marked</span> : null) })

    expect(within(bodyRows()[0]).queryByText('Marked')).toBeNull()
    expect(within(bodyRows()[1]).getByText('Marked')).toBeVisible()
  })

  it('gives the fields of the item dialog no page inset, beside a row of the list that keeps the inset of the page', async () => {
    renderList(
      vi.fn(),
      false,
      {
        fields: () => <InsetReader testId="dialog" />,
        firstCellMark: (index) => (index === 0 ? <InsetReader testId="page" /> : null),
      },
      24,
    )

    expect(screen.getByTestId('page')).toHaveTextContent('24')
    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add module' })

    expect(within(dialog).getByTestId('dialog')).toHaveTextContent('0')
  })

  it('gives the fields the index of the item to edit', async () => {
    const indexes: number[] = []
    renderList(vi.fn(), false, {
      fields: (_copy, _change, index) => {
        indexes.push(index)
        return null
      },
    })

    await userEvent.click(screen.getByRole('button', { name: 'leave' }))
    await screen.findByRole('dialog', { name: 'Edit module' })
    expect(indexes.at(-1)).toBe(1)
  })

  it('gives the fields the length of the list as the index of an item to add', async () => {
    const indexes: number[] = []
    renderList(vi.fn(), false, {
      fields: (_copy, _change, index) => {
        indexes.push(index)
        return null
      },
    })

    await userEvent.click(screen.getByRole('button', { name: 'Add module…' }))
    await screen.findByRole('dialog', { name: 'Add module' })
    expect(indexes.at(-1)).toBe(2)
  })
})
