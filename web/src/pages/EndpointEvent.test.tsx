import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import type { StudioNames } from '../platform/studio'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { chooseOption, clearSelect, openDropdown, optionTexts } from '../test/antd'
import { platformCatalog, text } from '../test/texts'
import { ExpressionCheckContext } from './expressionCheckContext'
import { EndpointEvent } from './EndpointEvent'

const events: StudioNames['events'] = [
  {
    id: 'ev1',
    name: 'PaymentReceived',
    module: null,
    entity: 'PurchaseRequest',
    fields: [
      { name: 'amount', type: 'decimal' },
      { name: 'reference', type: 'text' },
      { name: 'note', type: 'text' },
    ],
  },
  {
    id: 'ev2',
    name: 'PaymentFailed',
    module: null,
    entity: 'PurchaseRequest',
    fields: [{ name: 'reason', type: 'text' }],
  },
]

function renderEvent(data: unknown, { names = true, onChange = vi.fn() } = {}) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <ExpressionCheckContext.Provider
          value={{ application: 'Shop', resourceId: 'bc241668', kind: 'endpoint', draft: () => ({}), names: null }}
        >
          <EndpointEvent events={names ? events : undefined} value={data} onChange={onChange} />
        </ExpressionCheckContext.Provider>
      </TextProvider>
    </ThemeModeProvider>,
  )
  return onChange
}

beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/expressions/scope')
        ? new Response(null, { status: 404 })
        : new Response(JSON.stringify({ type: 'text', diagnostics: [] }), { status: 200 }),
    ),
  ),
)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('EndpointEvent', () => {
  it.each([['x'], [['x']]])('points to the JSON view for an event value %j that is not an object', (data) => {
    renderEvent(data)

    expect(screen.getByTestId('studio-field-/event')).toBeVisible()
    expect(screen.getByTestId('studio-json-only')).toBeVisible()
    expect(screen.queryByRole('combobox', { name: text('shell.studio.process.event') })).toBeNull()
    expect(screen.queryByTestId('studio-field-/event/fields')).toBeNull()
  })

  it('adds the event with empty fields on a first pick', async () => {
    const onChange = renderEvent(undefined)

    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.process.event') }))
    await chooseOption('PaymentReceived')

    expect(onChange).toHaveBeenLastCalledWith('/event', { name: 'PaymentReceived', fields: {} })
  })

  it('types the event name while the events are unknown', async () => {
    const onChange = renderEvent(undefined, { names: false })

    await userEvent.type(screen.getByRole('textbox', { name: text('shell.studio.process.event') }), 'P')

    expect(onChange).toHaveBeenLastCalledWith('/event', { name: 'P', fields: {} })
  })

  it('removes the whole event when the picker is cleared', async () => {
    const onChange = renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })

    await clearSelect(screen.getByTestId('studio-field-/event/name'))

    expect(onChange).toHaveBeenLastCalledWith('/event', undefined)
  })

  it('keeps the fields when another event is picked', async () => {
    const onChange = renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })

    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.process.event') }))
    await chooseOption('PaymentFailed')

    expect(onChange).toHaveBeenLastCalledWith('/event/name', 'PaymentFailed')
  })

  it('shows a row per payload field of the picked event', async () => {
    renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })
    await screen.findAllByTestId('studio-expression-type')

    const row = screen.getByTestId('studio-field-/event/fields/amount')
    expect(within(row).getByRole('combobox', { name: text('shell.studio.process.eventField') })).toBeVisible()
    expect(within(row).getByRole('textbox', { name: text('shell.studio.process.expression') })).toBeVisible()
    expect(within(row).getByRole('button', { name: text('shell.studio.process.removeMapping') })).toBeVisible()
    expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('lists the payload fields that have no row as the add choices', async () => {
    renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })

    await userEvent.click(
      screen.getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.endpoint.event.fields') }),
      }),
    )
    await openDropdown()

    expect(optionTexts()).toEqual(['reference', 'note'])
  })

  it('adds a row for a payload field with an empty expression', async () => {
    const onChange = renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })

    await userEvent.click(
      screen.getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.endpoint.event.fields') }),
      }),
    )
    await chooseOption('reference')

    expect(onChange).toHaveBeenLastCalledWith('/event/fields/reference', '')
  })

  it('renames a payload field in place, keeping the order of the others', async () => {
    const onChange = renderEvent({ name: 'PaymentReceived', fields: { amount: 'a', reference: 'r' } })

    const row = screen.getByTestId('studio-field-/event/fields/amount')
    await userEvent.click(within(row).getByRole('combobox', { name: text('shell.studio.process.eventField') }))
    await chooseOption('note')

    expect(onChange).toHaveBeenLastCalledWith('/event/fields', { note: 'a', reference: 'r' })
    expect(Object.keys(onChange.mock.calls[0][1] as object)).toEqual(['note', 'reference'])
  })

  it('names the event fields as a group described by their help', () => {
    renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })

    expect(
      screen.getByRole('group', { name: text('shell.studio.field.endpoint.event.fields') }),
    ).toHaveAccessibleDescription(text('shell.studio.field.endpoint.event.fields.help'))
  })

  it('has a label and a help for the event fields in English and Vietnamese', () => {
    for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
      expect(catalogue['shell.studio.field.endpoint.event.fields']).toBeTruthy()
      expect(catalogue['shell.studio.field.endpoint.event.fields.help']).toBeTruthy()
    }
  })

  it('removes a row by its payload field', async () => {
    const onChange = renderEvent({ name: 'PaymentReceived', fields: { amount: 'a' } })

    await userEvent.click(
      within(screen.getByTestId('studio-field-/event/fields/amount')).getByRole('button', {
        name: text('shell.studio.process.removeMapping'),
      }),
    )

    expect(onChange).toHaveBeenLastCalledWith('/event/fields/amount', undefined)
  })
})
