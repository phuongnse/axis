import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { buttonVariant, emptyDescription, tabTo } from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { platformCatalog, text } from '../test/texts'
import { designTokensFor } from '../platform/designTokens'
import { ExpressionCheckContext } from './expressionCheckContext'
import { MappingRows } from './MappingRows'
import type { ChangeHandler } from './SchemaForm'

// The title, key label and target label are the ones the connector output of OperationPanel passes.
const title = text('shell.studio.field.process.steps.output')
const value = { orderNumber: 'purchaseOrderNumber', total: 'totalAmount' }

/** Renders the rows as a connector call step draws its output: typed keys, or picked from `keyOptions`. */
function renderRows({
  data = value,
  keyOptions,
  readOnly = false,
  onChange = vi.fn<ChangeHandler>(),
}: {
  data?: unknown
  keyOptions?: string[]
  readOnly?: boolean
  onChange?: ChangeHandler
} = {}) {
  render(
    <ConfigProvider componentDisabled={readOnly}>
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <ExpressionCheckContext.Provider
            value={{ application: 'Shop', resourceId: '4b60c03e', kind: 'process', draft: () => ({}), names: null }}
          >
            <MappingRows
              pointer="/steps/1/output"
              title={title}
              help="What the connector returns."
              value={data}
              keyLabel={text('shell.studio.process.connectorOutput')}
              keyOptions={keyOptions}
              target={{ kind: 'field', label: text('shell.studio.process.entityField') }}
              onChange={onChange}
            />
          </ExpressionCheckContext.Provider>
        </TextProvider>
      </ThemeModeProvider>
    </ConfigProvider>,
  )
  return onChange
}

beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 404 })),
  ),
)

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('MappingRows', () => {
  it('puts Add row on the title row as a secondary button and each row’s Remove beside it', async () => {
    const onChange = renderRows()

    const group = within(screen.getByRole('group', { name: title }))
    const add = group.getByRole('button', { name: text('shell.studio.process.addMapping') })
    expect(add.closest('legend')).not.toBeNull()
    expect(buttonVariant(add)).toBe('outlined')
    expect(group.getAllByRole('button', { name: text('shell.studio.process.addMapping') })).toHaveLength(1)
    expect(
      within(add.closest('legend') as HTMLElement).queryByRole('button', {
        name: text('shell.studio.process.removeMapping'),
      }),
    ).toBeNull()

    for (const key of Object.keys(value)) {
      const row = within(screen.getByTestId(`studio-field-/steps/1/output/${key}`))
      expect(row.getByRole('button', { name: text('shell.studio.process.removeMapping') })).toBeVisible()
      expect(row.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
    await userEvent.click(
      within(screen.getByTestId('studio-field-/steps/1/output/total')).getByRole('button', {
        name: text('shell.studio.process.removeMapping'),
      }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/output/total', undefined)

    await userEvent.click(add)
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/output/', '')
  })

  describe('with antd styles', () => {
    withAntdStyles()

    beforeEach(() => localStorage.setItem('axis.themeMode', 'dark'))

    it('draws Remove as the trash icon in dangerText and names it on keyboard focus in dark mode', async () => {
      renderRows()

      const row = screen.getByTestId('studio-field-/steps/1/output/total')
      const remove = within(row).getByRole('button', { name: text('shell.studio.process.removeMapping') })
      expect(remove.querySelector('.anticon-delete')).not.toBeNull()
      expect(remove).toHaveStyle({ color: designTokensFor('dark').colour.dangerText })
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
      await tabTo(remove)

      // Other tooltips the tab passed may stay open, so the one of Remove is found among them.
      await waitFor(() =>
        expect(screen.getAllByRole('tooltip').map((tip) => tip.textContent)).toContain(
          text('shell.studio.process.removeMapping'),
        ),
      )
    })
  })

  it('puts the add choice of the unmapped keys on the title row while the keys are known', async () => {
    const onChange = renderRows({ keyOptions: ['orderNumber', 'total', 'currency'] })

    const add = screen.getByRole('combobox', { name: text('shell.studio.list.addTitle', { name: title }) })
    expect(add.closest('legend')).not.toBeNull()
    await userEvent.click(add)
    await userEvent.click(await screen.findByTitle('currency'))
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/output/currency', '')
  })

  it.each([
    { when: 'typed', keyOptions: undefined },
    { when: 'known', keyOptions: ['orderNumber', 'total', 'currency'] },
  ])('shows no Add and no row menu when the editor is read-only and the keys are $when', ({ keyOptions }) => {
    renderRows({ keyOptions, readOnly: true })

    expect(screen.getByTestId('studio-field-/steps/1/output/total')).toBeVisible()
    expect(screen.queryByRole('button', { name: text('shell.studio.process.addMapping') })).toBeNull()
    expect(screen.queryByRole('combobox', { name: text('shell.studio.list.addTitle', { name: title }) })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.process.removeMapping') })).toBeNull()
  })

  it.each([false, true])('shows the empty line when it has no rows, read-only: %s', (readOnly) => {
    renderRows({ data: {}, readOnly })

    expect(
      emptyDescription(text('shell.studio.process.noMappings'), screen.getByTestId('studio-field-/steps/1/output')),
    ).toBeInTheDocument()
  })

  it('shows no empty line when it has rows', () => {
    renderRows()

    expect(screen.queryByText(text('shell.studio.process.noMappings'))).toBeNull()
  })

  it('points to the JSON view for a value that is not an object', () => {
    renderRows({ data: ['x'] })

    expect(screen.getByTestId('studio-json-only')).toBeVisible()
    expect(screen.queryByRole('button', { name: text('shell.studio.process.addMapping') })).toBeNull()
  })
})
