import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { theme } from 'antd'
import { type ReactNode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { antThemeFor } from '../platform/antTheme'
import { designTokensFor } from '../platform/designTokens'
import { setAt } from '../platform/jsonPatch'
import { TextProvider } from '../platform/TextProvider'
import { languageName, type StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { ThemeModeProvider } from '../platform/theme'
import { useThemeMode } from '../platform/themeMode'
import {
  buttonVariant,
  chooseOption,
  clearButton,
  clearSelect,
  emptyDescription,
  optionTexts,
  selectRoot,
  shownDropdown,
  tabTo,
} from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { platformCatalog, text } from '../test/texts'
import { LabelTextsContext } from './labelTextsContext'
import { PageEditor } from './PageEditor'

const names = {
  locales: ['en', 'vi'],
  entities: [
    { id: 'e1', name: 'PurchaseRequest', module: null, fields: [] },
    { id: 'e2', name: 'Supplier', module: null, fields: [] },
  ],
  dataSources: [
    { id: 'd1', name: 'PurchaseRequestList', module: null, parameters: [], columns: [], groupBy: null },
    { id: 'd2', name: 'SupplierList', module: null, parameters: [], columns: [], groupBy: null },
    {
      id: 'd3',
      name: 'OpenTotals',
      module: null,
      parameters: [
        { name: 'inRegion', type: 'text' },
        { name: 'since', type: 'date' },
      ],
      columns: [
        { name: 'openCount', type: 'integer' },
        { name: 'urgentCount', type: 'integer' },
      ],
      groupBy: [],
    },
    {
      id: 'd4',
      name: 'RequestsByCategory',
      module: null,
      parameters: [{ name: 'inCategory', type: 'text' }],
      columns: [
        { name: 'category', type: 'text' },
        { name: 'openCount', type: 'integer' },
        { name: 'total', type: 'decimal' },
        { name: 'firstOpened', type: 'date' },
      ],
      groupBy: ['category'],
    },
  ],
  processes: [
    { id: 'p1', name: 'PurchaseRequestApproval', steps: [] },
    { id: 'p2', name: 'Onboarding', steps: [] },
  ],
  rules: [],
  connectors: [],
  events: [],
  roles: [],
  sequences: [],
  forms: [
    { id: 'f1', name: 'RequestForm' },
    { id: 'f2', name: 'SupplierForm' },
  ],
  pages: [
    { id: 'g1', name: 'ReviewList', parameters: [{ name: 'request', type: 'reference', required: true }] },
    { id: 'g2', name: 'ReviewForm', parameters: [] },
    { id: 'g3', name: 'EditPage', parameters: [] },
  ],
  texts: [
    { key: 'pages.review.title', texts: { en: 'Review', vi: 'Xem xét' }, usedBy: 1 },
    { key: 'pages.review.description', texts: { en: 'Where requests wait', vi: 'Nơi yêu cầu chờ duyệt' }, usedBy: 1 },
  ],
} as unknown as StudioNames

const labelContext = {
  application: 'Shop',
  file: 'pages/review-list.json',
  name: 'ReviewList',
  saved: {},
  texts: {},
  onTextsChange: vi.fn(),
}

function page(widget: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id: 'b5a5f1cb-4f0f-4f3d-9a54-9d6e3a1b7f10',
    kind: 'page',
    name: 'ReviewList',
    formatVersion: 1,
    title: { textKey: 'pages.review.title' },
    widgets: [widget],
    ...extra,
  }
}

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

/**
 * Returns the button `name` of the item `row`. A single Remove is a button of its row, not an entry of a menu. A row
 * that holds a list has its own buttons after the item's first one, so this takes the first button of that name, which
 * is the item's own.
 */
async function itemAction(row: HTMLElement, name: string) {
  return within(row).getAllByRole('button', { name })[0]
}

/** `resource` is false where the page editor has no resource to write texts to, as in the module editor. */
function renderEditor(
  value: Record<string, unknown>,
  onChange = vi.fn(),
  loaded: StudioNames | null = names,
  resource = true,
) {
  render(
    <ThemeModeProvider>
      <ThemeRoot>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioNamesContext.Provider value={loaded ?? undefined}>
            <LabelTextsContext.Provider value={resource ? labelContext : null}>
              <PageEditor value={value} onChange={onChange} />
            </LabelTextsContext.Provider>
          </StudioNamesContext.Provider>
        </TextProvider>
      </ThemeRoot>
    </ThemeModeProvider>,
  )
  return onChange
}

/**
 * Presses Enter the way a browser does. The Select reads `which`, which user-event leaves at 0, so
 * `userEvent.keyboard('{Enter}')` would not pick the active option.
 */
async function pressEnter(target: HTMLElement) {
  await act(async () => {
    fireEvent.keyDown(target, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 })
    fireEvent.keyUp(target, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 })
  })
}

const table = { type: 'table', dataSource: 'PurchaseRequestList' }
const form = {
  type: 'form',
  entity: 'PurchaseRequest',
  actions: [{ type: 'startProcess', process: 'PurchaseRequestApproval', label: { textKey: 'pages.review.title' } }],
}

afterEach(() => localStorage.clear())

describe.each(['light', 'dark'])('PageEditor in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('renders inside the theme root with its fields visible', () => {
    renderEditor(page(form))

    const editor = screen.getByTestId('studio-page-editor')
    expect(editor.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    expect(editor).toBeVisible()
    expect(screen.getByRole('textbox', { name: text('shell.studio.field.page.name') })).toBeVisible()
    expect(screen.getByRole('textbox', { name: text('shell.studio.field.page.name') })).toHaveValue('ReviewList')
    expect(screen.getByTestId('studio-field-/title')).toBeVisible()
    expect(screen.getAllByRole('textbox', { name: languageName('en', 'en') })[0]).toBeVisible()
    expect(screen.getByTestId('studio-widget-/widgets/0')).toBeVisible()
    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('form, PurchaseRequest')
    expect(screen.getByTestId('studio-field-/widgets/0/type')).toBeVisible()
    expect(screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.type') })).toBeInTheDocument()
    expect(screen.getByTestId('studio-field-/widgets/0/entity')).toBeVisible()
    expect(screen.getByTestId('studio-action-0')).toBeVisible()
    expect(screen.getByRole('button', { name: text('shell.studio.page.addAction') })).toBeVisible()
  })
})

describe('PageEditor page', () => {
  it('edits the name at its pointer', async () => {
    const onChange = renderEditor(page(table))

    await userEvent.type(screen.getByRole('textbox', { name: text('shell.studio.field.page.name') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/name', 'ReviewListX')
  })

  it('shows the title as one box in the author language and no key box', () => {
    renderEditor(page(table))

    const title = within(screen.getByTestId('studio-field-/title'))
    expect(title.getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Review')
    expect(title.queryByRole('textbox', { name: 'Vietnamese' })).toBeNull()
    expect(title.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
  })

  it('shows the description after the name and the title and writes its texts', async () => {
    renderEditor(page(table, { description: { textKey: 'pages.review.description' } }))

    const description = screen.getByTestId('studio-field-/description')
    const box = within(description).getByRole('textbox', { name: languageName('en', 'en') })
    expect(box).toHaveValue('Where requests wait')
    // A page's description is a growing text area, see docs/reference/studio.md#label-texts.
    expect(box.tagName).toBe('TEXTAREA')
    for (const before of ['/name', '/title']) {
      expect(
        screen.getByTestId(`studio-field-${before}`).compareDocumentPosition(description) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0)
    }
    expect(
      description.compareDocumentPosition(screen.getByTestId('studio-widget-/widgets/0')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)

    await userEvent.type(box, '!')
    expect(labelContext.onTextsChange).toHaveBeenCalledWith('/description', 'pages.review.description', {
      en: 'Where requests wait!',
      vi: 'Nơi yêu cầu chờ duyệt',
    })
  })

  it('shows a disabled title box and no key box until the names have loaded', async () => {
    const onChange = renderEditor(page(table), vi.fn(), null)

    const title = within(screen.getByTestId('studio-field-/title'))
    expect(title.getByRole('textbox')).toBeDisabled()
    expect(screen.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
    await userEvent.type(within(screen.getByTestId('studio-field-/widgets/0/entity')).getByRole('textbox'), 'S')
    expect(onChange).toHaveBeenCalledWith('/widgets/0/entity', 'S')
  })

  it('points to the JSON view when widgets is not a list', () => {
    renderEditor(page(table, { widgets: { type: 'table' } }))

    expect(
      screen.getByTestId('studio-field-/widgets').querySelector(':scope > * > [data-testid="studio-json-only"]'),
    ).not.toBeNull()
    expect(screen.queryByTestId('studio-widget-/widgets/0')).not.toBeInTheDocument()
  })

  it('shows the type of an unknown widget and points to the JSON view', () => {
    renderEditor(page({ type: 'gauge', series: [] }))

    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('gauge')
    const panel = screen.getByTestId('studio-field-/widgets/0')
    expect(panel.querySelector(':scope > [data-testid="studio-json-only"]')).not.toBeNull()
    expect(
      screen.queryByRole('combobox', { name: text('shell.studio.field.page.widgets.type') }),
    ).not.toBeInTheDocument()
  })
})

describe('PageEditor sections', () => {
  const english: Record<string, string> = platformEnglish
  const label = (path: string) => english[`shell.studio.field.page.${path}`]
  const help = (path: string) => english[`shell.studio.field.page.${path}.help`]

  it('draws General, Parameters and Widgets in that order, each with its heading and line', () => {
    renderEditor(page(table, { parameters: [{ name: 'request', type: 'text' }] }))

    const general = screen.getByRole('region', { name: text('shell.studio.section.page.general') })
    const parameters = screen.getByRole('region', { name: text('shell.studio.section.page.parameters') })
    const widgets = screen.getByRole('region', { name: text('shell.studio.section.page.widgets') })
    expect(general).toHaveTextContent(english['shell.studio.section.page.general.line'])
    expect(parameters).toHaveTextContent(english['shell.studio.section.page.parameters.line'])
    expect(widgets).toHaveTextContent(english['shell.studio.section.page.widgets.line'])
    expect(general.compareDocumentPosition(parameters) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(parameters.compareDocumentPosition(widgets) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  })

  it('labels and helps the name, the title and the description of the page', () => {
    renderEditor(page(table, { description: { textKey: 'pages.review.description' } }))

    expect(screen.getByRole('textbox', { name: text('shell.studio.field.page.name') })).toHaveAccessibleDescription(
      help('name'),
    )
    expect(screen.getByRole('group', { name: text('shell.studio.field.page.title') })).toHaveAccessibleDescription(
      help('title'),
    )
    expect(
      screen.getByRole('group', { name: text('shell.studio.field.page.description') }),
    ).toHaveAccessibleDescription(help('description'))
  })

  it('labels and helps each field of a parameter', () => {
    renderEditor(
      page(table, { parameters: [{ name: 'request', type: 'reference', target: 'Supplier', required: true }] }),
    )

    const item = screen.getByTestId('studio-field-/parameters/0')
    expect(
      within(item).getByRole('textbox', { name: text('shell.studio.field.page.parameters.name') }),
    ).toHaveAccessibleDescription(help('parameters.name'))
    expect(
      within(item).getByRole('combobox', { name: text('shell.studio.field.page.parameters.type') }),
    ).toHaveAccessibleDescription(help('parameters.type'))
    expect(
      within(item).getByRole('switch', { name: text('shell.studio.field.page.parameters.required') }),
    ).toHaveAccessibleDescription(help('parameters.required'))
    expect(
      within(item).getByRole('combobox', { name: text('shell.studio.field.page.parameters.target') }),
    ).toHaveAccessibleDescription(help('parameters.target'))
  })

  it('labels and helps the values of an enum parameter', () => {
    renderEditor(page(table, { parameters: [{ name: 'state', type: 'enum', values: ['open'] }] }))

    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.parameters.values') }),
    ).toHaveAccessibleDescription(help('parameters.values'))
  })

  it('labels and helps the name pickers of a widget from their paths', () => {
    renderEditor(
      page({
        ...table,
        rowActions: [{ type: 'navigate', name: 'open', page: 'ReviewForm', label: { textKey: '' }, record: 'id' }],
      }),
    )

    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.entity') }),
    ).toHaveAccessibleDescription(help('widgets.entity'))
    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.dataSource') }),
    ).toHaveAccessibleDescription(help('widgets.dataSource'))
    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.rowActions.page') }),
    ).toHaveAccessibleDescription(help('widgets.rowActions.page'))
  })

  it('labels and helps the form, the process of an action and the target page of an action of a form', () => {
    renderEditor(
      page({
        type: 'form',
        entity: 'PurchaseRequest',
        form: 'RequestForm',
        actions: [
          { type: 'startProcess', name: 'startProcess1', process: 'PurchaseRequestApproval', label: { textKey: '' } },
          { type: 'navigate', name: 'navigate1', page: 'ReviewForm', label: { textKey: '' } },
        ],
      }),
    )

    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.form') }),
    ).toHaveAccessibleDescription(help('widgets.form'))
    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.actions.process') }),
    ).toHaveAccessibleDescription(help('widgets.actions.process'))
    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.actions.page') }),
    ).toHaveAccessibleDescription(help('widgets.actions.page'))
  })

  it('labels and helps the target page of a toolbar action', () => {
    renderEditor(
      page({
        ...table,
        toolbarActions: [{ type: 'navigate', name: 'navigate1', page: 'ReviewForm', label: { textKey: '' } }],
      }),
    )

    expect(
      within(screen.getByTestId('studio-field-/widgets/0/toolbarActions')).getByRole('combobox', {
        name: text('shell.studio.field.page.widgets.toolbarActions.page'),
      }),
    ).toHaveAccessibleDescription(help('widgets.toolbarActions.page'))
  })

  it('labels and helps the process of a process inspector', () => {
    renderEditor(page({ type: 'processInspector', process: 'PurchaseRequestApproval' }))

    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.process') }),
    ).toHaveAccessibleDescription(help('widgets.process'))
  })

  it('labels and helps the data source and the target page of a KPI with a navigate action', () => {
    renderEditor(
      page({
        type: 'kpi',
        dataSource: 'OpenTotals',
        navigate: { type: 'navigate', page: 'ReviewForm', label: { textKey: '' } },
      }),
    )

    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.dataSource') }),
    ).toHaveAccessibleDescription(help('widgets.dataSource'))
    expect(
      screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.navigate.page') }),
    ).toHaveAccessibleDescription(help('widgets.navigate.page'))
  })

  it('puts Add parameter in the Parameters heading row, before the list of parameters', () => {
    renderEditor(page(table, { parameters: [{ name: 'request', type: 'text' }] }))

    const parameters = screen.getByRole('region', { name: text('shell.studio.section.page.parameters') })
    const heading = within(parameters).getByRole('heading', { name: text('shell.studio.section.page.parameters') })
    const add = within(parameters).getByRole('button', { name: text('shell.studio.page.addParameter') })
    const list = screen.getByTestId('studio-field-/parameters')
    expect(heading.parentElement?.parentElement).toContainElement(add)
    expect(list).not.toContainElement(add)
    expect(add.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  })

  it('says on a page with no parameters that it takes none', () => {
    renderEditor(page(table))

    const parameters = screen.getByRole('region', { name: text('shell.studio.section.page.parameters') })
    expect(within(parameters).getByRole('button', { name: text('shell.studio.page.addParameter') })).toBeInTheDocument()
    expect(within(parameters).getByText(english['shell.studio.page.noParameters'])).toBeVisible()
  })

  it('shows no empty line once the page declares a parameter', () => {
    renderEditor(page(table, { parameters: [{ name: 'request', type: 'text' }] }))

    expect(screen.queryByText(english['shell.studio.page.noParameters'])).not.toBeInTheDocument()
  })

  it('offers no Add parameter and no empty line when the parameters are not a list', () => {
    const onChange = renderEditor(page(table, { parameters: 'broken' }))

    const parameters = screen.getByRole('region', { name: text('shell.studio.section.page.parameters') })
    expect(
      within(parameters).queryByRole('button', { name: text('shell.studio.page.addParameter') }),
    ).not.toBeInTheDocument()
    expect(within(parameters).queryByText(english['shell.studio.page.noParameters'])).not.toBeInTheDocument()
    expect(within(parameters).getByTestId('studio-json-only')).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('leaves the widget tree untitled in its section, since the section names it', () => {
    renderEditor(page(table))

    expect(
      within(screen.getByRole('region', { name: text('shell.studio.section.page.widgets') })).queryByRole('group', {
        name: text('shell.studio.field.page.widgets'),
      }),
    ).not.toBeInTheDocument()
  })

  const navigateToReview = { type: 'navigate', page: 'ReviewList', label: { textKey: 'pages.review.title' } }
  const navigateToUnsaved = {
    type: 'navigate',
    page: 'Unsaved',
    label: { textKey: 'pages.review.title' },
    record: 'id',
  }
  const fieldCases: [string, Record<string, unknown>, [string, string, string?][]][] = [
    [
      'table with navigate and delete row actions and a navigate toolbar action',
      {
        type: 'table',
        dataSource: 'PurchaseRequestList',
        rowActions: [
          { ...navigateToReview, record: 'id', parameters: { request: 'id' } },
          { type: 'delete', label: { textKey: 'pages.review.title' }, visibleWhen: "status == 'open'" },
        ],
        toolbarActions: [{ ...navigateToUnsaved, parameters: { request: 'id' } }],
      },
      [
        ['combobox', 'widgets.type'],
        ['group', 'widgets.rowActions'],
        ['group', 'widgets.rowActions.label'],
        ['textbox', 'widgets.rowActions.record'],
        ['group', 'widgets.rowActions.parameters'],
        ['textbox', 'widgets.rowActions.visibleWhen'],
        ['group', 'widgets.toolbarActions'],
        ['group', 'widgets.toolbarActions.label'],
        ['textbox', 'widgets.toolbarActions.record'],
        ['group', 'widgets.toolbarActions.parameters'],
      ],
    ],
    [
      'form with a start and a navigate action',
      {
        type: 'form',
        entity: 'PurchaseRequest',
        actions: [
          { type: 'startProcess', process: 'PurchaseRequestApproval', label: { textKey: 'pages.review.title' } },
          navigateToUnsaved,
        ],
      },
      [
        ['combobox', 'widgets.type'],
        ['group', 'widgets.actions'],
        ['combobox', 'widgets.actions.process'],
        ['group', 'widgets.actions.label'],
        ['textbox', 'widgets.actions.record'],
        ['group', 'widgets.actions.parameters'],
      ],
    ],
    [
      'detail with a record and a navigate action',
      {
        type: 'detail',
        entity: 'PurchaseRequest',
        record: 'request',
        actions: [navigateToUnsaved],
      },
      [
        ['combobox', 'widgets.type'],
        ['combobox', 'widgets.record'],
        ['group', 'widgets.actions'],
        ['group', 'widgets.actions.label'],
        ['textbox', 'widgets.actions.record'],
        ['group', 'widgets.actions.parameters'],
      ],
    ],
    [
      'processInspector',
      { type: 'processInspector', process: 'PurchaseRequestApproval' },
      [
        ['combobox', 'widgets.type'],
        ['combobox', 'widgets.process'],
      ],
    ],
    [
      'kpi with a comparison and a navigate action',
      {
        type: 'kpi',
        dataSource: 'OpenTotals',
        measure: 'openCount',
        label: { textKey: 'pages.review.title' },
        comparison: { measure: 'urgentCount', label: { textKey: 'pages.review.description' } },
        navigate: { type: 'navigate', page: 'ReviewList', label: { textKey: 'pages.review.title' }, record: 'id' },
      },
      [
        ['combobox', 'widgets.type'],
        ['group', 'widgets.parameters'],
        ['combobox', 'widgets.measure', '/widgets/0/measure'],
        ['group', 'widgets.label', '/widgets/0/label'],
        ['group', 'widgets.comparison'],
        ['combobox', 'widgets.comparison.measure', '/widgets/0/comparison/measure'],
        ['group', 'widgets.comparison.label', '/widgets/0/comparison/label'],
        ['group', 'widgets.navigate'],
        ['combobox', 'widgets.navigate.page'],
        ['group', 'widgets.navigate.label'],
        ['textbox', 'widgets.navigate.record'],
        ['group', 'widgets.navigate.parameters'],
      ],
    ],
    [
      'chart',
      {
        type: 'chart',
        dataSource: 'RequestsByCategory',
        kind: 'bar',
        category: 'category',
        measures: [{ name: 'total', label: { textKey: 'pages.review.title' } }],
        title: { textKey: 'pages.review.title' },
      },
      [
        ['combobox', 'widgets.type'],
        ['group', 'widgets.parameters'],
        ['combobox', 'widgets.kind'],
        ['combobox', 'widgets.category'],
        ['group', 'widgets.title', '/widgets/0/title'],
        ['group', 'widgets.measures'],
        ['combobox', 'widgets.measures.name', '/widgets/0/measures/0/name'],
        ['group', 'widgets.measures.label', '/widgets/0/measures/0/label'],
      ],
    ],
    [
      'columns',
      {
        type: 'columns',
        columns: [
          { width: 6, widgets: [{ type: 'taskInbox' }] },
          { width: 6, widgets: [{ type: 'taskInbox' }] },
        ],
      },
      [
        ['textbox', 'widgets.type'],
        ['group', 'widgets.columns'],
        ['spinbutton', 'widgets.columns.width'],
      ],
    ],
    [
      'tabs',
      { type: 'tabs', tabs: [{ label: { textKey: 'pages.review.title' }, widgets: [{ type: 'taskInbox' }] }] },
      [
        ['textbox', 'widgets.type'],
        ['group', 'widgets.tabs'],
        ['group', 'widgets.tabs.label'],
      ],
    ],
    [
      'section',
      { type: 'section', title: { textKey: 'pages.review.title' }, widgets: [{ type: 'taskInbox' }] },
      [
        ['textbox', 'widgets.type'],
        ['group', 'widgets.title', '/widgets/0/title'],
        ['switch', 'widgets.collapsed'],
      ],
    ],
  ]

  it.each(fieldCases)('labels and helps each field of a %s panel', (_name, widget, expectations) => {
    renderEditor(
      page(widget, {
        parameters: [{ name: 'request', type: 'reference', target: 'PurchaseRequest', required: true }],
      }),
    )

    for (const [role, path, pointer] of expectations) {
      const container = pointer === undefined ? document.body : screen.getByTestId(`studio-field-${pointer}`)
      for (const element of within(container).getAllByRole(role, { name: label(path) })) {
        expect(element).toHaveAccessibleDescription(help(path))
      }
    }
    expect(
      within(screen.getByTestId('studio-field-/widgets/0')).queryByText(/^shell\.studio\.field\./),
    ).not.toBeInTheDocument()
  })
})

describe('PageEditor table panel', () => {
  it('shows the entity and the data source', () => {
    renderEditor(page({ ...table, entity: undefined }))

    expect(screen.getByTestId('studio-field-/widgets/0/entity')).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/dataSource')).toHaveTextContent('PurchaseRequestList')
    expect(screen.queryByTestId('studio-field-/widgets/0/form')).not.toBeInTheDocument()
    expect(screen.queryByTestId('studio-field-/widgets/0/process')).not.toBeInTheDocument()
  })

  it('edits the data source at its pointer', async () => {
    const onChange = renderEditor(page(table))

    await chooseOption('SupplierList', screen.getByTestId('studio-field-/widgets/0/dataSource'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/dataSource', 'SupplierList')
  })

  it('picking an entity clears the data source, and picking a data source clears the entity', async () => {
    const onChange = renderEditor(page({ type: 'table', dataSource: 'PurchaseRequestList' }))

    await chooseOption('Supplier', screen.getByTestId('studio-field-/widgets/0/entity'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/entity', 'Supplier'],
      ['/widgets/0/dataSource', undefined],
    ])
  })

  it('clears the entity when a data source is picked', async () => {
    const onChange = renderEditor(page({ type: 'table', entity: 'PurchaseRequest' }))

    await chooseOption('SupplierList', screen.getByTestId('studio-field-/widgets/0/dataSource'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/dataSource', 'SupplierList'],
      ['/widgets/0/entity', undefined],
    ])
  })
})

describe('PageEditor form panel', () => {
  it('shows the entity, the form and the actions', () => {
    renderEditor(page(form))

    expect(screen.getByTestId('studio-field-/widgets/0/entity')).toHaveTextContent('PurchaseRequest')
    expect(screen.getByTestId('studio-field-/widgets/0/form')).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/actions')).toBeVisible()
    expect(screen.queryByTestId('studio-field-/widgets/0/dataSource')).not.toBeInTheDocument()
    const action = within(screen.getByTestId('studio-action-0'))
    expect(action.getByText('startProcess')).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/actions/0/process')).toHaveTextContent('PurchaseRequestApproval')
    expect(
      within(screen.getByTestId('studio-field-/widgets/0/actions/0/label')).getByRole('textbox', {
        name: languageName('en', 'en'),
      }),
    ).toHaveValue('Review')
  })

  it('edits the entity and the form at their pointers, each clearing the other', async () => {
    const onChange = renderEditor(page({ type: 'form', entity: 'PurchaseRequest' }))

    await chooseOption('RequestForm', screen.getByTestId('studio-field-/widgets/0/form'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/form', 'RequestForm'],
      ['/widgets/0/entity', undefined],
    ])
  })

  it('picks an entity without touching the form when the form is not set', async () => {
    const onChange = renderEditor(page({ type: 'form', entity: 'PurchaseRequest' }))

    await chooseOption('Supplier', screen.getByTestId('studio-field-/widgets/0/entity'))
    expect(onChange.mock.calls).toEqual([['/widgets/0/entity', 'Supplier']])
  })

  it('edits the process of an action', async () => {
    const onChange = renderEditor(page(form))

    await chooseOption('Onboarding', screen.getByTestId('studio-field-/widgets/0/actions/0/process'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/actions/0/process', 'Onboarding')
  })

  it('adds an action after the others and removes one by its index', async () => {
    const onChange = renderEditor(page(form))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addAction') }))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/actions', [
      ...form.actions,
      { type: 'startProcess', name: 'startProcess1', process: '', label: { textKey: '' } },
    ])

    await userEvent.click(await itemAction(screen.getByTestId('studio-action-0'), 'Remove action'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/actions/0', undefined)
  })

  it('adds the first action to a form that has none', async () => {
    const onChange = renderEditor(page({ type: 'form', entity: 'PurchaseRequest' }))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addAction') }))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/actions', [
      { type: 'startProcess', name: 'startProcess1', process: '', label: { textKey: '' } },
    ])
  })

  it('keeps the slot of an action that is not an object and points to the JSON view', () => {
    renderEditor(page({ type: 'form', entity: 'PurchaseRequest', actions: ['oops', form.actions[0]] }))

    expect(screen.getByTestId('studio-action-0').querySelector('[data-testid="studio-json-only"]')).not.toBeNull()
    expect(screen.getByTestId('studio-field-/widgets/0/actions/1/process')).toBeVisible()
  })
})

/** Renders the editor over a draft that applies every change, so a test can read the JSON as it would be saved. */
function renderStateful(initial: Record<string, unknown>, loaded: StudioNames | null = names, resource = true) {
  let draft = initial
  function Harness() {
    const [value, setValue] = useState(initial)
    return (
      <PageEditor
        value={value}
        onChange={(pointer, next) => {
          draft = setAt(draft, pointer, next) as Record<string, unknown>
          setValue(draft)
        }}
      />
    )
  }
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <StudioNamesContext.Provider value={loaded ?? undefined}>
          <LabelTextsContext.Provider value={resource ? labelContext : null}>
            <Harness />
          </LabelTextsContext.Provider>
        </StudioNamesContext.Provider>
      </TextProvider>
    </ThemeModeProvider>,
  )
  return () => draft
}

describe('PageEditor delete actions', () => {
  const deleteAction = { type: 'delete', label: { textKey: 'notes.delete' } }
  const rows = 'studio-field-/widgets/0/rowActions'

  it('adds a delete action to the row actions and not to the toolbar', async () => {
    const existing = { type: 'navigate', page: 'ReviewForm', label: { textKey: 'pages.review.title' } }
    const onChange = renderEditor(page({ ...table, rowActions: [existing] }))
    const toolbar = within(screen.getByTestId('studio-field-/widgets/0/toolbarActions'))
    expect(toolbar.queryByRole('button', { name: text('shell.studio.page.addDeleteAction') })).not.toBeInTheDocument()

    await userEvent.click(
      within(screen.getByTestId(rows)).getByRole('button', { name: text('shell.studio.page.addDeleteAction') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/rowActions', [
      existing,
      { type: 'delete', name: 'delete1', label: { textKey: '' } },
    ])
  })

  it('shows the label and visibleWhen of a delete action and edits them', async () => {
    const onChange = renderEditor(
      page({ ...table, rowActions: [{ ...deleteAction, visibleWhen: 'done' }] }),
      vi.fn(),
      null,
      false,
    )

    expect(screen.getByTestId(`${rows}/0/label`)).toBeVisible()
    expect(
      screen.getByRole('textbox', { name: text('shell.studio.field.page.widgets.rowActions.visibleWhen') }),
    ).toHaveValue('done')
    expect(screen.getByTestId('studio-action-0').querySelector('[data-testid="studio-json-only"]')).toBeNull()

    await userEvent.type(
      screen.getByRole('textbox', { name: text('shell.studio.field.page.widgets.rowActions.visibleWhen') }),
      '!',
    )
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/rowActions/0/visibleWhen', 'done!')
    await userEvent.type(
      within(screen.getByTestId(`${rows}/0/label`)).getByRole('textbox', { name: text('shell.studio.labelKey') }),
      'x',
    )
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/rowActions/0/label/textKey', 'notes.deletex')
  })

  it('keeps the keys the panel does not show and removes visibleWhen when cleared', async () => {
    const saved = renderStateful(
      page({
        ...table,
        rowActions: [{ ...deleteAction, visibleWhen: 'done == false', note: 'kept' }],
      }),
      null,
      false,
    )

    await userEvent.type(
      within(screen.getByTestId(`${rows}/0/label`)).getByRole('textbox', { name: text('shell.studio.labelKey') }),
      'x',
    )
    await userEvent.clear(
      screen.getByRole('textbox', { name: text('shell.studio.field.page.widgets.rowActions.visibleWhen') }),
    )

    const action = ((saved().widgets as Record<string, unknown>[])[0].rowActions as Record<string, unknown>[])[0]
    expect(action.note).toBe('kept')
    expect(action.label).toEqual({ textKey: 'notes.deletex' })
    expect('visibleWhen' in action).toBe(false)
  })

  it('removes a delete action', async () => {
    const onChange = renderEditor(page({ ...table, rowActions: [deleteAction] }))

    await userEvent.click(await itemAction(screen.getByTestId('studio-action-0'), 'Remove action'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/rowActions/0', undefined)
  })
})

describe('PageEditor navigate actions', () => {
  const rows = 'studio-field-/widgets/0/rowActions'
  const navigate = { type: 'navigate', page: 'ReviewForm', label: { textKey: 'pages.review.title' } }

  it('shows the row and toolbar actions of a table', () => {
    renderEditor(page(table))

    expect(screen.getByTestId(rows)).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/toolbarActions')).toBeVisible()
    expect(screen.getAllByRole('button', { name: text('shell.studio.page.addNavigateAction') })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: text('shell.studio.page.addAction') })).not.toBeInTheDocument()
  })

  it('draws the Adds of the row actions as one group of secondary buttons on the title row', () => {
    renderEditor(page(table))

    const group = within(screen.getByTestId(rows)).getByRole('group', { name: text('shell.studio.page.addActions') })
    for (const name of ['Add navigate action', 'Add delete action']) {
      const add = within(group).getByRole('button', { name })
      expect(add.closest('legend')).not.toBeNull()
      expect(buttonVariant(add)).toBe('outlined')
    }
  })

  it('saves a row navigate with its page and record', async () => {
    const saved = renderStateful(page(table))

    await userEvent.click(
      within(screen.getByTestId(rows)).getByRole('button', { name: text('shell.studio.page.addNavigateAction') }),
    )
    await chooseOption('ReviewForm', screen.getByTestId(`${rows}/0/page`))
    await userEvent.type(within(screen.getByTestId(`${rows}/0/record`)).getByRole('textbox'), 'id')

    expect((saved().widgets as unknown[])[0]).toEqual({
      ...table,
      rowActions: [{ type: 'navigate', name: 'navigate1', page: 'ReviewForm', label: { textKey: '' }, record: 'id' }],
    })
  })

  it('adds a navigate action to a form and to a table toolbar', async () => {
    const onChange = renderEditor(page(form))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addNavigateAction') }))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/actions', [
      ...form.actions,
      { type: 'navigate', name: 'navigate1', page: '', label: { textKey: '' } },
    ])
  })

  it('adds a navigate action to the toolbar of a table', async () => {
    const onChange = renderEditor(page(table))

    await userEvent.click(
      within(screen.getByTestId('studio-field-/widgets/0/toolbarActions')).getByRole('button', {
        name: text('shell.studio.page.addNavigateAction'),
      }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/toolbarActions', [
      { type: 'navigate', name: 'navigate1', page: '', label: { textKey: '' } },
    ])
  })

  it('lists every page, including the current one, as a target', async () => {
    renderEditor(page({ ...table, rowActions: [navigate] }))

    await userEvent.click(within(screen.getByTestId(`${rows}/0/page`)).getByRole('combobox'))
    await waitFor(() => expect(optionTexts(shownDropdown()!)).toEqual(['ReviewList', 'ReviewForm', 'EditPage']))
  })

  it('removes the record key when the box is cleared', async () => {
    const saved = renderStateful(page({ ...table, rowActions: [{ ...navigate, record: 'id' }] }))

    expect(within(screen.getByTestId(`${rows}/0/record`)).getByRole('textbox')).toHaveValue('id')
    await userEvent.clear(within(screen.getByTestId(`${rows}/0/record`)).getByRole('textbox'))

    const action = ((saved().widgets as Record<string, unknown>[])[0].rowActions as Record<string, unknown>[])[0]
    expect(action).toEqual(navigate)
    expect('record' in action).toBe(false)
  })

  it('types the parameter name and writes its expression when the page is not in the names', async () => {
    const saved = renderStateful(page({ ...table, rowActions: [{ ...navigate, page: 'Unsaved' }] }))

    await userEvent.click(
      within(screen.getByTestId(`${rows}/0/parameters`)).getByRole('button', {
        name: text('shell.studio.process.addMapping'),
      }),
    )
    await userEvent.type(
      within(screen.getByTestId(`${rows}/0/parameters/`)).getByRole('textbox', {
        name: text('shell.studio.page.parameterName'),
      }),
      'item',
    )
    await userEvent.type(
      within(screen.getByTestId(`${rows}/0/parameters/item`)).getByRole('textbox', {
        name: text('shell.studio.process.expression'),
      }),
      'id',
    )

    const action = ((saved().widgets as Record<string, unknown>[])[0].rowActions as Record<string, unknown>[])[0]
    expect(action.parameters).toEqual({ item: 'id' })
  })

  it('names the parameters of a row navigate to an unknown page as a group described by their help', () => {
    renderEditor(page({ ...table, rowActions: [{ ...navigate, page: 'Unsaved' }] }))

    expect(
      within(screen.getByTestId(`${rows}/0/parameters`)).getByRole('group', {
        name: platformEnglish['shell.studio.field.page.widgets.rowActions.parameters'],
      }),
    ).toHaveAccessibleDescription(platformEnglish['shell.studio.field.page.widgets.rowActions.parameters.help'])
  })

  it('has a label and a help for the row-action parameters in English and Vietnamese', () => {
    for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
      expect(catalogue['shell.studio.field.page.widgets.rowActions.parameters']).toBeTruthy()
      expect(catalogue['shell.studio.field.page.widgets.rowActions.parameters.help']).toBeTruthy()
    }
  })

  const toReviewList = { ...navigate, page: 'ReviewList' }

  function firstAction(saved: () => Record<string, unknown>) {
    return ((saved().widgets as Record<string, unknown>[])[0].rowActions as Record<string, unknown>[])[0]
  }

  it('shows one expression for each parameter of the chosen page', () => {
    renderEditor(page({ ...table, rowActions: [toReviewList] }))

    const row = screen.getByTestId(`${rows}/0/parameters/request`)
    expect(within(row).getByLabelText('request')).toHaveAccessibleDescription(
      platformEnglish['shell.studio.page.requiredParameterExpression.help'].replace('{type}', 'reference'),
    )
    expect(within(row).getByRole('textbox', { name: text('shell.studio.process.expression') })).toHaveValue('')
    expect(
      within(screen.getByTestId(`${rows}/0/parameters`)).queryByRole('button', {
        name: text('shell.studio.process.addMapping'),
      }),
    ).not.toBeInTheDocument()
  })

  it('shows no parameter row for a page that declares none', () => {
    renderEditor(page({ ...table, rowActions: [navigate] }))

    expect(within(screen.getByTestId(`${rows}/0/parameters`)).queryAllByRole('textbox')).toHaveLength(0)
  })

  it('writes the expression of a declared parameter and removes the key when it is cleared', async () => {
    const saved = renderStateful(page({ ...table, rowActions: [toReviewList] }))
    const box = () => within(screen.getByTestId(`${rows}/0/parameters/request`)).getByRole('textbox')

    await userEvent.type(box(), 'id')
    expect(firstAction(saved).parameters).toEqual({ request: 'id' })

    await userEvent.clear(box())
    expect(firstAction(saved).parameters).toEqual({})
  })

  it('removes the parameter values the new page does not declare when the page changes', async () => {
    const saved = renderStateful(
      page({ ...table, rowActions: [{ ...toReviewList, parameters: { request: 'id', Gone: 'id' } }] }),
    )

    await chooseOption('ReviewForm', screen.getByTestId(`${rows}/0/page`))

    const action = firstAction(saved)
    expect(action.page).toBe('ReviewForm')
    expect('parameters' in action).toBe(false)
  })

  it('keeps the parameter values the new page declares, ignoring letter case', async () => {
    const saved = renderStateful(
      page({
        ...table,
        rowActions: [{ ...navigate, parameters: { Request: 'id', other: 'id' } }],
      }),
    )

    await chooseOption('ReviewList', screen.getByTestId(`${rows}/0/page`))

    expect(firstAction(saved).parameters).toEqual({ Request: 'id' })
  })

  it('shows a value the page does not declare with a note and removes it on request', async () => {
    const saved = renderStateful(
      page({ ...table, rowActions: [{ ...toReviewList, parameters: { request: 'id', extra: 'id' } }] }),
    )

    const row = screen.getByTestId(`${rows}/0/parameters/extra`)
    expect(row).toHaveTextContent(text('shell.studio.page.undeclaredParameter'))
    expect(within(row).getByLabelText('extra')).toHaveAccessibleDescription(
      platformEnglish['shell.studio.page.undeclaredParameter.help'],
    )
    expect(within(row).getByRole('textbox', { name: text('shell.studio.process.expression') })).toHaveValue('id')
    // The undeclared value's Remove is the trash icon, named with its parameter's key.
    const remove = within(row).getByRole('button', { name: 'Remove extra' })
    expect(remove.querySelector('.anticon-delete')).not.toBeNull()
    await userEvent.click(remove)

    expect(firstAction(saved).parameters).toEqual({ request: 'id' })
  })

  it('removes an action by its index', async () => {
    const onChange = renderEditor(page({ ...table, rowActions: [navigate] }))

    await userEvent.click(await itemAction(screen.getByTestId('studio-action-0'), 'Remove action'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/rowActions/0', undefined)
  })
})

describe('PageEditor parameters', () => {
  const parameters = 'studio-field-/parameters'

  it('lists the parameters the page declares', () => {
    renderEditor(
      page(table, { parameters: [{ name: 'request', type: 'reference', target: 'Supplier', required: true }] }),
    )

    const item = screen.getByTestId(`${parameters}/0`)
    expect(within(item).getByRole('textbox', { name: text('shell.studio.field.page.parameters.name') })).toHaveValue(
      'request',
    )
    expect(
      within(item).getByRole('combobox', { name: text('shell.studio.field.page.parameters.type') }),
    ).toBeInTheDocument()
    expect(
      within(item).getByRole('switch', { name: text('shell.studio.field.page.parameters.required') }),
    ).toBeChecked()
    expect(screen.getByTestId(`${parameters}/0/target`)).toHaveTextContent('Supplier')
  })

  it('adds a parameter with a name and the text type', async () => {
    const onChange = renderEditor(page(table))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addParameter') }))
    expect(onChange).toHaveBeenLastCalledWith('/parameters', [{ name: '', type: 'text' }])
  })

  it('writes a required reference parameter with its target', async () => {
    let draft: Record<string, unknown> = page(table)
    function Harness() {
      const [value, setValue] = useState(draft)
      return (
        <PageEditor
          value={value}
          onChange={(pointer, next) => {
            draft = setAt(draft, pointer, next) as Record<string, unknown>
            setValue(draft)
          }}
        />
      )
    }
    render(
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioNamesContext.Provider value={names}>
            <LabelTextsContext.Provider value={labelContext}>
              <Harness />
            </LabelTextsContext.Provider>
          </StudioNamesContext.Provider>
        </TextProvider>
      </ThemeModeProvider>,
    )

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addParameter') }))
    await userEvent.type(
      screen.getByRole('textbox', { name: text('shell.studio.field.page.parameters.name') }),
      'request',
    )
    await chooseOption('reference', screen.getByTestId(`${parameters}/0/type`))
    await chooseOption('Supplier', screen.getByTestId(`${parameters}/0/target`))
    await userEvent.click(screen.getByRole('switch', { name: text('shell.studio.field.page.parameters.required') }))

    expect(draft.parameters).toEqual([{ name: 'request', type: 'reference', target: 'Supplier', required: true }])

    await userEvent.click(screen.getByRole('switch', { name: text('shell.studio.field.page.parameters.required') }))
    expect(draft.parameters).toEqual([{ name: 'request', type: 'reference', target: 'Supplier' }])

    await chooseOption('text', screen.getByTestId(`${parameters}/0/type`))
    expect(draft.parameters).toEqual([{ name: 'request', type: 'text' }])
  })

  it('removes the target when the type changes from reference', async () => {
    const onChange = renderEditor(
      page(table, { parameters: [{ name: 'request', type: 'reference', target: 'Supplier' }] }),
    )

    await chooseOption('text', screen.getByTestId(`${parameters}/0/type`))
    expect(onChange).toHaveBeenCalledWith('/parameters/0/type', 'text')
    expect(onChange).toHaveBeenLastCalledWith('/parameters/0/target', undefined)
  })

  it('removes the values when the type changes from enum', async () => {
    const onChange = renderEditor(
      page(table, { parameters: [{ name: 'state', type: 'enum', values: ['open', 'closed'] }] }),
    )

    expect(screen.getByTestId(`${parameters}/0/values`)).toHaveTextContent('open')
    await chooseOption('integer', screen.getByTestId(`${parameters}/0/type`))
    expect(onChange).toHaveBeenLastCalledWith('/parameters/0/values', undefined)
  })

  it('draws Add parameter as a secondary button in the title row, and a trash icon for Remove parameter in a row', () => {
    renderEditor(page(table, { parameters: [{ name: 'request', type: 'text' }] }))

    const section = screen.getByTestId('studio-section-parameters')
    expect(buttonVariant(within(section).getByRole('button', { name: text('shell.studio.page.addParameter') }))).toBe(
      'outlined',
    )
    const remove = within(screen.getByTestId(`${parameters}/0`)).getByRole('button', {
      name: text('shell.studio.page.removeParameter'),
    })
    expect(remove.querySelector('.anticon-delete')).not.toBeNull()
  })

  it('removes a parameter with its trash icon', async () => {
    const onChange = renderEditor(page(table, { parameters: [{ name: 'request', type: 'text' }] }))

    await userEvent.click(await itemAction(screen.getByTestId(`${parameters}/0`), 'Remove parameter'))
    expect(onChange).toHaveBeenLastCalledWith('/parameters/0', undefined)
  })

  describe('with antd styles', () => {
    withAntdStyles()

    beforeEach(() => localStorage.setItem('axis.themeMode', 'dark'))

    it('draws Remove parameter as the trash icon in dangerText, named by its tooltip, with no "…" menu', async () => {
      renderEditor(page(table, { parameters: [{ name: 'request', type: 'text' }] }))

      const row = screen.getByTestId(`${parameters}/0`)
      const remove = within(row).getByRole('button', { name: text('shell.studio.page.removeParameter') })
      expect(remove.querySelector('.anticon-delete')).not.toBeNull()
      expect(remove).toHaveStyle({ color: designTokensFor('dark').colour.dangerText })
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
      await tabTo(remove)

      // Other tooltips the tab passed may stay open, so the one of Remove parameter is found among them.
      await waitFor(() =>
        expect(screen.getAllByRole('tooltip').map((tip) => tip.textContent)).toContain('Remove parameter'),
      )
    })
  })

  it('shows a parameter that is not an object as a line with no menu', () => {
    renderEditor(page(table, { parameters: ['request'] }))

    const item = screen.getByTestId(`${parameters}/0`)
    expect(within(item).getByTestId('studio-json-only')).toBeVisible()
    expect(within(item).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('points to the JSON view when the parameters are not a list', () => {
    renderEditor(page(table, { parameters: 'broken' }))

    expect(within(screen.getByTestId(parameters)).getByTestId('studio-json-only')).toBeVisible()
  })
})

describe('PageEditor taskInbox panel', () => {
  it('has the type and no other property', () => {
    renderEditor(page({ type: 'taskInbox' }))

    expect(screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.type') })).toBeInTheDocument()
    for (const key of ['entity', 'dataSource', 'form', 'process', 'actions']) {
      expect(screen.queryByTestId(`studio-field-/widgets/0/${key}`)).not.toBeInTheDocument()
    }
  })
})

describe('PageEditor processInspector panel', () => {
  it('shows the process and edits it at its pointer', async () => {
    const onChange = renderEditor(page({ type: 'processInspector', process: 'PurchaseRequestApproval' }))

    const field = screen.getByTestId('studio-field-/widgets/0/process')
    expect(field).toHaveTextContent('PurchaseRequestApproval')
    await chooseOption('Onboarding', field)
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/process', 'Onboarding')
  })

  it('does not allow clearing the process to nothing', async () => {
    renderEditor(page({ type: 'processInspector', process: 'Onboarding' }))

    await userEvent.hover(within(screen.getByTestId('studio-field-/widgets/0/process')).getByRole('combobox'))
    expect(clearButton()).toBeNull()
  })
})

describe('PageEditor detail panel', () => {
  const detailParameters = [
    { name: 'request', type: 'reference', target: 'purchaserequest', required: true },
    { name: 'previous', type: 'reference', target: 'PurchaseRequest' },
    { name: 'note', type: 'text', required: true },
    { name: 'supplier', type: 'reference', target: 'Supplier', required: true },
  ]

  it('shows the entity, the form, the record and the actions', () => {
    renderEditor(page({ type: 'detail', entity: 'PurchaseRequest', record: 'request', actions: [] }))

    expect(screen.getByTestId('studio-field-/widgets/0/entity')).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/form')).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/record')).toHaveTextContent('request')
    expect(screen.getByTestId('studio-field-/widgets/0/actions')).toBeVisible()
  })

  it('picking a form clears the entity', async () => {
    const onChange = renderEditor(page({ type: 'detail', entity: 'PurchaseRequest', record: 'request' }))

    await chooseOption('RequestForm', screen.getByTestId('studio-field-/widgets/0/form'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/form', 'RequestForm'],
      ['/widgets/0/entity', undefined],
    ])
  })

  it('picking an entity clears the form', async () => {
    const onChange = renderEditor(page({ type: 'detail', form: 'RequestForm', record: '' }))

    await chooseOption('Supplier', screen.getByTestId('studio-field-/widgets/0/entity'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/entity', 'Supplier'],
      ['/widgets/0/form', undefined],
    ])
  })

  it('lists only the required reference parameters whose target is the entity, ignoring letter case', async () => {
    renderEditor(page({ type: 'detail', entity: 'PurchaseRequest', record: '' }, { parameters: detailParameters }))

    await userEvent.click(within(screen.getByTestId('studio-field-/widgets/0/record')).getByRole('combobox'))
    await waitFor(() => expect(optionTexts(shownDropdown()!)).toEqual(['request']))
  })

  it('lists every required reference parameter when the widget names a form', async () => {
    renderEditor(page({ type: 'detail', form: 'RequestForm', record: '' }, { parameters: detailParameters }))

    await userEvent.click(within(screen.getByTestId('studio-field-/widgets/0/record')).getByRole('combobox'))
    await waitFor(() => expect(optionTexts(shownDropdown()!)).toEqual(['request', 'supplier']))
  })

  it('picks a record and writes it at its pointer', async () => {
    const onChange = renderEditor(
      page({ type: 'detail', entity: 'PurchaseRequest', record: '' }, { parameters: detailParameters }),
    )

    await chooseOption('request', screen.getByTestId('studio-field-/widgets/0/record'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/record', 'request')
  })

  it('says "No actions yet." under the actions of a detail that has none', () => {
    renderEditor(page({ type: 'detail', entity: 'PurchaseRequest', record: 'request', actions: [] }))

    expect(emptyDescription('No actions yet.', screen.getByTestId('studio-field-/widgets/0/actions'))).toBeVisible()
  })

  it('offers Add action and Add navigate action', () => {
    renderEditor(page({ type: 'detail', entity: 'PurchaseRequest', record: 'request', actions: [] }))

    expect(screen.getByRole('button', { name: text('shell.studio.page.addAction') })).toBeVisible()
    expect(screen.getByRole('button', { name: text('shell.studio.page.addNavigateAction') })).toBeVisible()
  })

  it('adds a new detail with an empty record', async () => {
    const onChange = renderEditor(page(table))

    await chooseOption(
      'detail',
      selectRoot(screen.getByRole('combobox', { name: text('shell.studio.page.addWidget') })),
    )
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [table, { type: 'detail', name: 'detail1', record: '' }])
  })

  it('adds an empty record when a taskInbox becomes a detail', async () => {
    const onChange = renderEditor(page({ type: 'taskInbox' }))

    await chooseOption('detail', screen.getByTestId('studio-field-/widgets/0/type'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/type', 'detail'],
      ['/widgets/0/record', ''],
    ])
  })
})

describe('PageEditor widget type', () => {
  it('drops the known keys the new type does not take and keeps the others', async () => {
    const onChange = renderEditor(page({ ...form, form: 'RequestForm', 'x-note': 'keep' }))

    await chooseOption('table', screen.getByTestId('studio-field-/widgets/0/type'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/type', 'table'],
      ['/widgets/0/form', undefined],
      ['/widgets/0/actions', undefined],
    ])
  })

  it('adds an empty process for a process inspector', async () => {
    const onChange = renderEditor(page({ type: 'taskInbox' }))

    await chooseOption('processInspector', screen.getByTestId('studio-field-/widgets/0/type'))
    expect(onChange.mock.calls).toEqual([
      ['/widgets/0/type', 'processInspector'],
      ['/widgets/0/process', ''],
    ])
  })
})

describe('PageEditor widget tree', () => {
  const noted = { ...form, 'x-note': 'keep' }
  const columns = {
    type: 'columns',
    columns: [
      { width: 6, widgets: [table] },
      { width: 6, widgets: [noted] },
    ],
  }
  const inbox = { type: 'taskInbox' }
  const tree = () => page(columns, { widgets: [columns, inbox] })

  /** The buttons of one row, without those of the rows nested in it. */
  function row(pointer: string) {
    return within(screen.getByTestId(`studio-widget-row-${pointer}`))
  }

  it('shows a nested row for each widget in a container and opens its panel at its pointer', async () => {
    renderEditor(tree())

    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('columns')
    expect(screen.getByTestId('studio-widget-/widgets/0/columns/0/widgets/0')).toHaveTextContent(
      'table, PurchaseRequestList',
    )
    expect(screen.getByTestId('studio-widget-/widgets/1')).toHaveTextContent('taskInbox')
    const nested = screen.getByTestId('studio-widget-/widgets/0/columns/1/widgets/0')
    expect(nested).toHaveTextContent('form, PurchaseRequest')
    expect(screen.queryByTestId('studio-field-/widgets/0/columns/1/widgets/0')).not.toBeInTheDocument()

    await userEvent.click(nested)
    expect(nested).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('studio-field-/widgets/0/columns/1/widgets/0')).toBeVisible()
    expect(screen.getByTestId('studio-field-/widgets/0/columns/1/widgets/0/entity')).toHaveTextContent(
      'PurchaseRequest',
    )
  })

  it('names the columns with their width and the tabs, and shows a section body', () => {
    renderEditor(
      page(columns, {
        widgets: [
          columns,
          { type: 'tabs', tabs: [{ label: { textKey: 'a' }, widgets: [inbox] }] },
          { type: 'section', title: { textKey: 't' }, widgets: [inbox] },
        ],
      }),
    )

    expect(screen.getByText('Column 2, width 6 (of 12)')).toBeVisible()
    expect(screen.getByText('Tab 1')).toBeVisible()
    expect(screen.getByTestId('studio-widget-/widgets/1/tabs/0/widgets/0')).toBeVisible()
    expect(screen.getByTestId('studio-widget-/widgets/2/widgets/0')).toBeVisible()
  })

  it('points to the JSON view when a container has parts the editor cannot show', () => {
    renderEditor(page(columns, { widgets: [{ type: 'columns', columns: 'oops' }, { type: 'section' }] }))

    expect(within(screen.getByTestId('studio-widget-list-/widgets')).getAllByTestId('studio-json-only')).toHaveLength(2)
  })

  /** The icon button `name` of a widget row, named by its tooltip, see docs/reference/tables.md#tables. */
  function rowButton(pointer: string, name: string) {
    return row(pointer).getByRole('button', { name })
  }

  it('draws Delete in dangerText with the trash icon, and the row shows no Actions menu', () => {
    renderEditor(tree())

    const remove = rowButton('/widgets/1', 'Delete')
    expect(remove.querySelector('.anticon-delete')).not.toBeNull()
    expect(remove).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
    expect(row('/widgets/1').queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('shows Move up, Move down and Delete as three icon buttons in that order, with no Actions menu', () => {
    renderEditor(tree())

    expect(
      row('/widgets/0')
        .getAllByRole('button', { name: /^(Move up|Move down|Delete)$/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Move up', 'Move down', 'Delete'])
    expect(rowButton('/widgets/0', 'Move up').querySelector('.anticon-arrow-up')).not.toBeNull()
    expect(rowButton('/widgets/0', 'Move down').querySelector('.anticon-arrow-down')).not.toBeNull()
    expect(row('/widgets/0').queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('shows the three icon buttons on every row, and no Actions menu', () => {
    renderEditor(tree())

    for (const pointer of ['/widgets/0', '/widgets/1', '/widgets/0/columns/0/widgets/0']) {
      for (const name of ['Move up', 'Move down', 'Delete']) {
        expect(rowButton(pointer, name)).toBeInTheDocument()
      }
      expect(row(pointer).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
  })

  it('marks the selected widget as pressed on the selected tint, and no other', async () => {
    const tint = theme.getDesignToken(antThemeFor('light')).controlItemBgActive
    renderEditor(tree())

    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveStyle({ background: tint })
    expect(screen.getByTestId('studio-widget-/widgets/1')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('studio-widget-/widgets/1')).not.toHaveStyle({ background: tint })

    await userEvent.click(screen.getByTestId('studio-widget-/widgets/1'))

    expect(screen.getByTestId('studio-widget-/widgets/1')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('studio-widget-/widgets/1')).toHaveStyle({ background: tint })
    expect(screen.getByTestId('studio-widget-/widgets/0')).not.toHaveStyle({ background: tint })
  })

  it('moves up, moves down and deletes in the list that holds the widget, from its own buttons', async () => {
    const onChange = renderEditor(tree())

    expect(rowButton('/widgets/0', 'Move up')).toBeDisabled()
    expect(rowButton('/widgets/1', 'Move down')).toBeDisabled()
    expect(rowButton('/widgets/0/columns/0/widgets/0', 'Move up')).toBeDisabled()
    expect(rowButton('/widgets/0/columns/0/widgets/0', 'Move down')).toBeDisabled()

    await userEvent.click(rowButton('/widgets/0', 'Move down'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [inbox, columns])
    await userEvent.click(rowButton('/widgets/1', 'Move up'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [inbox, columns])
    await userEvent.click(rowButton('/widgets/1', 'Delete'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [columns])
    await userEvent.click(rowButton('/widgets/0/columns/1/widgets/0', 'Delete'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/columns/1/widgets', [])
  })

  it('reorders the widgets of a list inside a container from its own buttons', async () => {
    const onChange = renderEditor(
      page(columns, { widgets: [{ type: 'section', title: { textKey: '' }, widgets: [table, noted] }] }),
    )

    await userEvent.click(rowButton('/widgets/0/widgets/0', 'Move down'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/widgets', [noted, table])
  })

  it('moves a widget to another list as one change and keeps the keys it does not know', async () => {
    const onChange = renderEditor(tree())

    const target = 'Page › columns 1 › Column 1'
    await chooseOption(target, selectRoot(row('/widgets/0/columns/1/widgets/0').getByRole('combobox')))
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [
      {
        type: 'columns',
        columns: [
          { width: 6, widgets: [table, noted] },
          { width: 6, widgets: [] },
        ],
      },
      inbox,
    ])
  })

  async function moveToOptions(pointer: string) {
    await userEvent.click(row(pointer).getByRole('combobox', { name: text('shell.studio.page.moveTo') }))
    return waitFor(() => {
      expect(shownDropdown()).not.toBeNull()
      return optionTexts(shownDropdown()!)
    })
  }

  it('offers the other lists of the tree and not the list of the widget', async () => {
    renderEditor(tree())

    expect(await moveToOptions('/widgets/1')).toEqual(['Page › columns 1 › Column 1', 'Page › columns 1 › Column 2'])
  })

  it('leaves out the lists inside the widget it moves', async () => {
    renderEditor(tree())

    expect(await moveToOptions('/widgets/0/columns/0/widgets/0')).toEqual(['Page', 'Page › columns 1 › Column 2'])
  })

  it('offers a container no list when the other lists are inside it', async () => {
    renderEditor(page(columns, { widgets: [columns] }))

    expect(await moveToOptions('/widgets/0')).toEqual([])
  })

  it('adds the default shape of each container at the end of the list', async () => {
    const onChange = renderEditor(page(inbox, { widgets: [inbox] }))
    const adder = () => selectRoot(screen.getAllByRole('combobox', { name: text('shell.studio.page.addWidget') })[0])

    await chooseOption('columns', adder())
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [
      inbox,
      {
        type: 'columns',
        name: 'columns1',
        columns: [
          { name: 'column1', width: 6, widgets: [] },
          { name: 'column2', width: 6, widgets: [] },
        ],
      },
    ])
    await chooseOption('tabs', adder())
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [
      inbox,
      { type: 'tabs', name: 'tabs1', tabs: [{ name: 'tab1', label: { textKey: '' }, widgets: [] }] },
    ])
    await chooseOption('section', adder())
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [
      inbox,
      { type: 'section', name: 'section1', title: { textKey: '' }, widgets: [] },
    ])
    await chooseOption('processInspector', adder())
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [
      inbox,
      { type: 'processInspector', name: 'processInspector1', process: '' },
    ])
  })

  it('adds a widget to the list inside a container', async () => {
    const onChange = renderEditor(tree())
    const list = screen.getByTestId('studio-widget-list-/widgets/0/columns/0/widgets')
    const adder = within(list.parentElement!).getByRole('combobox', { name: text('shell.studio.page.addWidget') })

    await chooseOption('table', selectRoot(adder))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/columns/0/widgets', [
      table,
      { type: 'table', name: 'table1' },
    ])
  })

  it('moves a top-level widget into a column with the keyboard alone', async () => {
    const onChange = renderEditor(tree())
    const picker = within(screen.getByTestId('studio-widget-row-/widgets/1')).getByRole('combobox', {
      name: text('shell.studio.page.moveTo'),
    })

    for (let presses = 0; presses < 60 && document.activeElement !== picker; presses++) {
      await userEvent.tab()
    }
    expect(picker).toHaveFocus()
    await userEvent.keyboard('Column 1')
    await pressEnter(picker)
    expect(onChange).toHaveBeenLastCalledWith('/widgets', [
      {
        type: 'columns',
        columns: [
          { width: 6, widgets: [table, inbox] },
          { width: 6, widgets: [noted] },
        ],
      },
    ])
  })

  it('shows the type of a container in a read-only box and gives it a panel', async () => {
    renderEditor(tree())

    await userEvent.click(screen.getByTestId('studio-widget-/widgets/0'))
    const panel = screen.getByTestId('studio-field-/widgets/0')
    const type = within(panel).getByRole('textbox', { name: text('shell.studio.field.page.widgets.type') })
    expect(type).toHaveValue('columns')
    expect(type).toHaveAttribute('readonly')
    expect(
      within(panel).queryByRole('combobox', { name: text('shell.studio.field.page.widgets.type') }),
    ).not.toBeInTheDocument()
    expect(within(panel).queryByTestId('studio-json-only')).not.toBeInTheDocument()
    expect(within(panel).getByTestId('studio-field-/widgets/0/columns/0/width')).toBeVisible()
  })

  it('points to the JSON view when the parts of a container are malformed', async () => {
    renderEditor(page(columns, { widgets: [{ type: 'columns', columns: 'oops' }] }))

    await userEvent.click(screen.getByTestId('studio-widget-/widgets/0'))
    const panel = screen.getByTestId('studio-field-/widgets/0')
    const type = within(panel).getByRole('textbox', { name: text('shell.studio.field.page.widgets.type') })
    expect(type).toHaveValue('columns')
    expect(type).toHaveAttribute('readonly')
    expect(within(panel).getByTestId('studio-json-only')).toBeVisible()
  })

  it('keeps the type picker of a leaf widget to the seven types with a panel', async () => {
    renderEditor(tree())

    await userEvent.click(screen.getByTestId('studio-widget-/widgets/1'))
    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.field.page.widgets.type') }))
    await waitFor(() =>
      expect(optionTexts(shownDropdown()!)).toEqual([
        'table',
        'form',
        'taskInbox',
        'processInspector',
        'kpi',
        'chart',
        'detail',
      ]),
    )
  })
})

describe('PageEditor kpi and chart panels', () => {
  /** Renders the editor over a draft that applies every change, so a test can read the JSON as it would be saved. */
  function renderStateful(initial: Record<string, unknown>) {
    let draft = initial
    function Harness() {
      const [value, setValue] = useState(initial)
      return (
        <PageEditor
          value={value}
          onChange={(pointer, next) => {
            draft = setAt(draft, pointer, next) as Record<string, unknown>
            setValue(draft)
          }}
        />
      )
    }
    render(
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioNamesContext.Provider value={names}>
            <LabelTextsContext.Provider value={labelContext}>
              <Harness />
            </LabelTextsContext.Provider>
          </StudioNamesContext.Provider>
        </TextProvider>
      </ThemeModeProvider>,
    )
    return () => draft
  }

  const kpi = { type: 'kpi', dataSource: '', measure: '', label: { textKey: '' } }
  const chart = {
    type: 'chart',
    dataSource: '',
    kind: 'bar',
    category: '',
    measures: [{ name: '', label: { textKey: '' } }],
    title: { textKey: '' },
  }

  /** The names a picker lists once it is open. */
  async function listed(testId: string) {
    await userEvent.click(within(screen.getByTestId(testId)).getByRole('combobox'))
    return optionTexts(await waitFor(() => shownDropdown()!))
  }

  it('lists only data sources with a total row on a KPI and only the one group field kind on a chart', async () => {
    const saved = renderStateful(page(kpi))
    expect(await listed('studio-field-/widgets/0/dataSource')).toEqual(['OpenTotals'])
    await chooseOption('OpenTotals')
    expect(saved()).toMatchObject({ widgets: [{ dataSource: 'OpenTotals' }] })

    cleanup()
    renderStateful(page(chart))
    expect(await listed('studio-field-/widgets/0/dataSource')).toEqual(['RequestsByCategory'])
  })

  it('lists only the measures of the chosen data source for a KPI measure and its comparison', async () => {
    const saved = renderStateful(page(kpi))

    expect(await listed('studio-field-/widgets/0/measure')).toEqual([])
    await userEvent.keyboard('{Escape}')
    await chooseOption('OpenTotals', screen.getByTestId('studio-field-/widgets/0/dataSource'))
    expect(await listed('studio-field-/widgets/0/measure')).toEqual(['openCount', 'urgentCount'])
    await chooseOption('urgentCount')
    expect(saved()).toMatchObject({ widgets: [{ dataSource: 'OpenTotals', measure: 'urgentCount' }] })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addComparison') }))
    expect(saved()).toMatchObject({ widgets: [{ comparison: { measure: '', label: { textKey: '' } } }] })
    expect(await listed('studio-field-/widgets/0/comparison/measure')).toEqual(['openCount', 'urgentCount'])
    await chooseOption('openCount')
    expect(saved()).toMatchObject({ widgets: [{ comparison: { measure: 'openCount' } }] })

    // Remove comparison removes one setting, so it stays a text button, not the trash icon.
    expect(
      screen.getByRole('button', { name: text('shell.studio.page.removeComparison') }).querySelector('.anticon-delete'),
    ).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.removeComparison') }))
    expect(saved()).not.toHaveProperty('widgets.0.comparison')
  })

  it('adds and removes the navigate action of a KPI', async () => {
    const saved = renderStateful(page(kpi))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addNavigateAction') }))
    expect(saved()).toMatchObject({ widgets: [{ navigate: { type: 'navigate', page: '' } }] })
    expect(screen.getByTestId('studio-field-/widgets/0/navigate/page')).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.removeNavigate') }))
    expect(saved()).not.toHaveProperty('widgets.0.navigate')
  })

  it('lists only the group field as the category and only number measures on a chart', async () => {
    const saved = renderStateful(page({ ...chart, dataSource: 'RequestsByCategory' }))

    expect(await listed('studio-field-/widgets/0/category')).toEqual(['category'])
    await chooseOption('category')
    await userEvent.keyboard('{Escape}')
    expect(await listed('studio-field-/widgets/0/measures/0/name')).toEqual(['openCount', 'total'])
    await chooseOption('total')
    expect(saved()).toMatchObject({ widgets: [{ category: 'category', measures: [{ name: 'total' }] }] })
  })

  it('says "No measures yet." under the measures of a chart that has none', () => {
    renderEditor(page({ ...chart, measures: [] }))

    expect(emptyDescription('No measures yet.', screen.getByTestId('studio-field-/widgets/0/measures'))).toBeVisible()
  })

  it('adds and removes chart measures but keeps one', async () => {
    const saved = renderStateful(page(chart))

    expect(await itemAction(screen.getByTestId('studio-measure-0'), 'Remove measure')).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addMeasure') }))
    expect(saved()).toMatchObject({ widgets: [{ measures: [{ name: '' }, { name: '', label: { textKey: '' } }] }] })
    await userEvent.click(await itemAction(screen.getByTestId('studio-measure-0'), 'Remove measure'))
    expect(saved()).toMatchObject({ widgets: [{ measures: [{ name: '' }] }] })
  })

  it('draws Add measure as a secondary button on the Measures title row, and Remove measure as a trash icon in a measure', () => {
    renderEditor(page(chart))

    const add = screen.getByRole('button', { name: text('shell.studio.page.addMeasure') })
    expect(add.closest('legend')).not.toBeNull()
    expect(buttonVariant(add)).toBe('outlined')
    const remove = within(screen.getByTestId('studio-measure-0')).getByRole('button', {
      name: text('shell.studio.page.removeMeasure'),
    })
    expect(remove.querySelector('.anticon-delete')).not.toBeNull()
  })

  it('keeps a measure the data source does not project and tags it unknown', () => {
    renderEditor(page({ ...kpi, dataSource: 'OpenTotals', measure: 'gone' }))

    expect(
      within(screen.getByTestId('studio-field-/widgets/0/measure')).getByTestId('studio-reference-unknown'),
    ).toHaveTextContent('gone')
  })

  const pageParameters = [
    { name: 'region', type: 'text' },
    { name: 'from', type: 'date' },
    { name: 'count', type: 'integer' },
  ]

  it('binds a KPI and a chart parameter to a page parameter of the same type', async () => {
    const savedKpi = renderStateful(page({ ...kpi, dataSource: 'OpenTotals' }, { parameters: pageParameters }))
    expect(
      within(screen.getByTestId('studio-field-/widgets/0/parameters/inRegion')).getByLabelText('inRegion'),
    ).toHaveAccessibleDescription(platformEnglish['shell.studio.page.parameterBinding.help'].replace('{type}', 'text'))
    expect(await listed('studio-field-/widgets/0/parameters/inRegion')).toEqual(['region'])
    await userEvent.keyboard('{Escape}')
    await chooseOption('region', screen.getByTestId('studio-field-/widgets/0/parameters/inRegion'))
    expect(savedKpi().widgets).toEqual([{ ...kpi, dataSource: 'OpenTotals', parameters: { inRegion: 'region' } }])

    cleanup()
    const savedChart = renderStateful(
      page({ ...chart, dataSource: 'RequestsByCategory' }, { parameters: pageParameters }),
    )
    expect(await listed('studio-field-/widgets/0/parameters/inCategory')).toEqual(['region'])
    await userEvent.keyboard('{Escape}')
    await chooseOption('region', screen.getByTestId('studio-field-/widgets/0/parameters/inCategory'))
    expect(savedChart().widgets).toEqual([
      { ...chart, dataSource: 'RequestsByCategory', parameters: { inCategory: 'region' } },
    ])
  })

  it('clears one binding and keeps a key the panel does not show', async () => {
    const saved = renderStateful(
      page(
        { ...kpi, dataSource: 'OpenTotals', parameters: { inRegion: 'region', Extra: 'x' } },
        { parameters: pageParameters },
      ),
    )

    await clearSelect(screen.getByTestId('studio-field-/widgets/0/parameters/inRegion'))
    expect(saved().widgets).toEqual([{ ...kpi, dataSource: 'OpenTotals', parameters: { Extra: 'x' } }])
  })

  it('tags a page parameter of the wrong type as unknown and lists only the fitting ones', async () => {
    renderEditor(
      page({ ...kpi, dataSource: 'OpenTotals', parameters: { since: 'region' } }, { parameters: pageParameters }),
    )
    const row = screen.getByTestId('studio-field-/widgets/0/parameters/since')

    expect(within(row).getByTestId('studio-reference-unknown')).toHaveTextContent('region')
    expect(await listed('studio-field-/widgets/0/parameters/since')).toEqual(['region unknown', 'from'])
  })

  it('gives a new KPI and a new chart the keys the schema requires on a type switch', async () => {
    const saved = renderStateful(page({ type: 'taskInbox' }))

    await chooseOption('chart', screen.getByTestId('studio-field-/widgets/0/type'))
    expect(saved()).toMatchObject({ widgets: [chart] })
  })
})

describe('PageEditor container panels', () => {
  const inbox = { type: 'taskInbox' }
  const columns = {
    type: 'columns',
    columns: [
      { width: 6, widgets: [inbox] },
      { width: 6, widgets: [inbox], 'x-note': 'keep' },
    ],
  }
  const tabs = {
    type: 'tabs',
    tabs: [
      { label: { textKey: 'tabs.one' }, widgets: [inbox] },
      { label: { textKey: 'tabs.two' }, widgets: [inbox], 'x-note': 'keep' },
    ],
  }
  const section = { type: 'section', title: { textKey: 'pages.review.title' }, widgets: [inbox], 'x-note': 'keep' }

  async function open(
    widget: Record<string, unknown>,
    onChange = vi.fn(),
    loaded: StudioNames | null = names,
    resource = true,
  ) {
    renderEditor(page(widget), onChange, loaded, resource)
    await userEvent.click(screen.getByTestId('studio-widget-/widgets/0'))
    return onChange
  }

  afterEach(() => vi.unstubAllGlobals())

  it('edits the width of a column', async () => {
    const onChange = await open(columns)

    const width = within(screen.getByTestId('studio-field-/widgets/0/columns/1/width')).getByRole('spinbutton')
    expect(width).toHaveValue('6')
    await userEvent.clear(width)
    await userEvent.type(width, '4')

    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/columns/1/width', 4)
  })

  it('adds a column with the rest of 12 and removes a column, keeping the other columns as they are', async () => {
    const onChange = await open({
      ...columns,
      columns: [columns.columns[0], columns.columns[1]].map((c) => ({ ...c, width: 4 })),
    })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addColumn') }))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/columns', [
      { width: 4, widgets: [inbox] },
      { width: 4, widgets: [inbox], 'x-note': 'keep' },
      { name: 'column1', width: 4, widgets: [] },
    ])

    await userEvent.click(await itemAction(screen.getByTestId('studio-column-0'), 'Remove column'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/columns', [{ width: 4, widgets: [inbox], 'x-note': 'keep' }])
  })

  it('adds a column of width 1 when the widths use all of 12', async () => {
    const onChange = await open(columns)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addColumn') }))

    expect(onChange.mock.lastCall![1]).toEqual([
      columns.columns[0],
      columns.columns[1],
      { name: 'column1', width: 1, widgets: [] },
    ])
  })

  it('names an added column, tab and navigate action with the first free name, ignoring letter case', async () => {
    const named = {
      type: 'columns',
      columns: [{ name: 'COLUMN1', width: 6, widgets: [] }],
    }
    let onChange = await open(named)
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addColumn') }))
    expect((onChange.mock.lastCall![1] as { name: string }[])[1].name).toBe('column2')
    cleanup()

    onChange = await open({ type: 'tabs', tabs: [{ name: 'Tab1', label: { textKey: '' }, widgets: [] }] })
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addTab') }))
    expect((onChange.mock.lastCall![1] as { name: string }[])[1].name).toBe('tab2')
    cleanup()

    onChange = renderEditor(page({ ...table, rowActions: [{ type: 'navigate', name: 'NAVIGATE1', page: '' }] }))
    await userEvent.click(
      within(screen.getByTestId('studio-field-/widgets/0/rowActions')).getByRole('button', {
        name: text('shell.studio.page.addNavigateAction'),
      }),
    )
    expect((onChange.mock.lastCall![1] as { name: string }[])[1].name).toBe('navigate2')
  })

  it('disables Remove column on the last column', async () => {
    await open({ type: 'columns', columns: [{ width: 12, widgets: [inbox] }] })

    expect(await itemAction(screen.getByTestId('studio-column-0'), 'Remove column')).toBeDisabled()
  })

  it('draws Add column and Add tab as secondary buttons on their title rows, and a trash icon in each item', async () => {
    await open(columns)

    const addColumn = screen.getByRole('button', { name: text('shell.studio.page.addColumn') })
    expect(addColumn.closest('legend')).not.toBeNull()
    expect(buttonVariant(addColumn)).toBe('outlined')
    const removeColumn = within(screen.getByTestId('studio-column-0')).getByRole('button', {
      name: text('shell.studio.page.removeColumn'),
    })
    expect(removeColumn.querySelector('.anticon-delete')).not.toBeNull()
    cleanup()

    await open(tabs)
    const addTab = screen.getByRole('button', { name: text('shell.studio.page.addTab') })
    expect(addTab.closest('legend')).not.toBeNull()
    expect(buttonVariant(addTab)).toBe('outlined')
    const removeTab = within(screen.getByTestId('studio-tab-0')).getByRole('button', {
      name: text('shell.studio.page.removeTab'),
    })
    expect(removeTab.querySelector('.anticon-delete')).not.toBeNull()
  })

  it('sets the texts of a tab label in the draft', async () => {
    const onChange = await open(tabs)

    const label = within(screen.getByTestId('studio-field-/widgets/0/tabs/1/label'))
    await userEvent.type(label.getByRole('textbox', { name: languageName('en', 'en') }), 'S')

    expect(labelContext.onTextsChange).toHaveBeenCalledWith('/widgets/0/tabs/1/label', 'tabs.two', { en: 'S', vi: '' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('writes the key of a tab label where there is no resource to write texts to', async () => {
    const onChange = await open(tabs, vi.fn(), null, false)

    const key = within(screen.getByTestId('studio-field-/widgets/0/tabs/1/label')).getByRole('textbox')
    await userEvent.type(key, 'x')

    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/tabs/1/label/textKey', 'tabs.twox')
  })

  it('adds a tab with an empty label and removes a tab, and disables Remove tab on the last one', async () => {
    const onChange = await open(tabs)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addTab') }))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/tabs', [
      tabs.tabs[0],
      tabs.tabs[1],
      { name: 'tab1', label: { textKey: '' }, widgets: [] },
    ])

    await userEvent.click(await itemAction(screen.getByTestId('studio-tab-0'), 'Remove tab'))
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/tabs', [tabs.tabs[1]])
  })

  it('disables Remove tab on the last tab', async () => {
    await open({ type: 'tabs', tabs: [tabs.tabs[0]] })

    expect(await itemAction(screen.getByTestId('studio-tab-0'), 'Remove tab')).toBeDisabled()
  })

  it('edits the key of the title of a section where there is no resource to write texts to', async () => {
    const onChange = await open(section, vi.fn(), null, false)

    const key = within(screen.getByTestId('studio-field-/widgets/0/title')).getByRole('textbox')
    await userEvent.type(key, 'x')

    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/title/textKey', 'pages.review.titlex')
  })

  it('shows the title of a section as one box in the author language', async () => {
    await open(section)

    const title = within(screen.getByTestId('studio-field-/widgets/0/title'))
    expect(title.getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Review')
    expect(title.queryByRole('textbox', { name: 'Vietnamese' })).toBeNull()
  })

  it('switches Collapsed on by writing true', async () => {
    const onChange = await open(section)

    const collapsed = within(screen.getByTestId('studio-field-/widgets/0/collapsed')).getByRole('switch', {
      name: text('shell.studio.field.page.widgets.collapsed'),
    })
    expect(collapsed).not.toBeChecked()
    expect(collapsed).toHaveAccessibleDescription(
      'Turn on so the section starts collapsed, with its widgets hidden until a person opens it.',
    )
    await userEvent.click(collapsed)
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/collapsed', true)
  })

  it('switches Collapsed off by removing the key', async () => {
    const onChange = await open({ ...section, collapsed: true })

    const collapsed = within(screen.getByTestId('studio-field-/widgets/0/collapsed')).getByRole('switch', {
      name: text('shell.studio.field.page.widgets.collapsed'),
    })
    expect(collapsed).toBeChecked()
    await userEvent.click(collapsed)
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/collapsed', undefined)
  })

  it('never writes a whole part, so a key the panels do not show stays', async () => {
    const onChange = await open(columns)
    const width = within(screen.getByTestId('studio-field-/widgets/0/columns/1/width')).getByRole('spinbutton')
    await userEvent.clear(width)
    await userEvent.type(width, '4')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addColumn') }))
    await userEvent.click(await itemAction(screen.getByTestId('studio-column-0'), 'Remove column'))

    const pointers = onChange.mock.calls.map(([pointer]) => pointer)
    expect(pointers.filter((pointer) => !pointer.startsWith('/widgets/0/columns'))).toEqual([])
    const lists = onChange.mock.calls.filter(([pointer]) => pointer === '/widgets/0/columns')
    expect(lists).toHaveLength(2)
    for (const [, list] of lists) {
      expect(list).toContainEqual(columns.columns[1])
    }
  })

  it('keeps a key it does not show on a tab and on a section through an edit', async () => {
    const tabChange = await open(tabs)
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addTab') }))
    expect(tabChange.mock.lastCall![1]).toContainEqual(tabs.tabs[1])
    await userEvent.click(await itemAction(screen.getByTestId('studio-tab-0'), 'Remove tab'))
    expect(tabChange.mock.lastCall![1]).toContainEqual(tabs.tabs[1])
    cleanup()

    // An edit of a section is a write at one key of it, so the other keys stay in the saved file.
    const sectionChange = await open(section)
    const key = within(screen.getByTestId('studio-field-/widgets/0/title')).getByRole('textbox', {
      name: languageName('en', 'en'),
    })
    await userEvent.type(key, '!')
    await userEvent.click(
      within(screen.getByTestId('studio-field-/widgets/0/collapsed')).getByRole('switch', {
        name: text('shell.studio.field.page.widgets.collapsed'),
      }),
    )
    const pointers = sectionChange.mock.calls.map(([pointer]) => pointer)
    expect(pointers.filter((pointer) => !pointer.startsWith('/widgets/0/'))).toEqual([])
    expect(pointers).toContain('/widgets/0/collapsed')
  })

  it('sets the texts of a section title in the draft', async () => {
    const onChange = await open(section)

    const title = within(screen.getByTestId('studio-field-/widgets/0/title'))
    await userEvent.type(title.getByRole('textbox', { name: languageName('en', 'en') }), '!')

    expect(labelContext.onTextsChange).toHaveBeenCalledWith('/widgets/0/title', 'pages.review.title', {
      en: 'Review!',
      vi: 'Xem xét',
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('writes only the collapsed key on a section with a key it does not show', async () => {
    const onChange = await open(section)

    await userEvent.click(
      within(screen.getByTestId('studio-field-/widgets/0/collapsed')).getByRole('switch', {
        name: text('shell.studio.field.page.widgets.collapsed'),
      }),
    )

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/widgets/0/collapsed', true)
  })

  it('shows a malformed part as JSON only and keeps its Remove column as a trash icon', async () => {
    const onChange = await open({ type: 'columns', columns: [{ width: 6, widgets: [inbox] }, 'oops'] })

    const part = within(screen.getByTestId('studio-column-1'))
    expect(part.getByTestId('studio-json-only')).toBeVisible()
    const remove = await itemAction(screen.getByTestId('studio-column-1'), 'Remove column')
    expect(remove).toBeEnabled()
    await userEvent.click(remove)
    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/columns', [{ width: 6, widgets: [inbox] }])
  })
})

describe('PageEditor action selection', () => {
  const first = { type: 'navigate', page: 'ReviewForm', label: { textKey: 'pages.review.title' } }
  const second = { type: 'delete', label: { textKey: 'pages.review.title' } }
  const withActions = page({ ...table, rowActions: [first, second], toolbarActions: [first] })

  /** The editor with the selection kept by the caller, as the Design tab keeps it. */
  function renderSelecting(value: Record<string, unknown>, selected: string) {
    const onSelect = vi.fn()
    const onChange = vi.fn()
    render(
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioNamesContext.Provider value={names}>
            <LabelTextsContext.Provider value={labelContext}>
              <PageEditor value={value} onChange={onChange} selected={selected} onSelect={onSelect} />
            </LabelTextsContext.Provider>
          </StudioNamesContext.Provider>
        </TextProvider>
      </ThemeModeProvider>,
    )
    return { onSelect, onChange }
  }

  it('marks the row of the selected action and keeps its widget selected in the tree', () => {
    const tint = theme.getDesignToken(antThemeFor('light')).controlItemBgActive
    renderSelecting(withActions, '/widgets/0/rowActions/1')

    const rows = within(screen.getByTestId('studio-field-/widgets/0/rowActions'))
    expect(rows.getByTestId('studio-action-1')).toHaveAttribute('aria-current', 'true')
    expect(rows.getByTestId('studio-action-1')).toHaveStyle({ background: tint })
    expect(rows.getByTestId('studio-action-0')).not.toHaveAttribute('aria-current')
    expect(rows.getByTestId('studio-action-0')).not.toHaveStyle({ background: tint })
    const toolbar = within(screen.getByTestId('studio-field-/widgets/0/toolbarActions'))
    expect(toolbar.getByTestId('studio-action-0')).not.toHaveAttribute('aria-current')
    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveStyle({ background: tint })
    expect(screen.getByTestId('studio-field-/widgets/0')).toBeInTheDocument()
  })

  it('marks no row when the pointer names an action that is not there, and still shows the widget', () => {
    renderSelecting(withActions, '/widgets/0/rowActions/5')

    expect(screen.getByTestId('studio-field-/widgets/0')).toBeInTheDocument()
    expect(document.querySelector('[data-testid^="studio-action-"][aria-current]')).toBeNull()
  })

  it('marks the navigate action of a KPI', () => {
    renderSelecting(
      page({ type: 'kpi', dataSource: '', measure: '', label: { textKey: '' }, navigate: first }),
      '/widgets/0/navigate',
    )

    expect(screen.getByTestId('studio-field-/widgets/0/navigate')).toHaveAttribute('aria-current', 'true')
  })

  it.each([
    ['Add navigate action', 'studio-field-/widgets/0/rowActions', '/widgets/0/rowActions/2'],
    ['Add delete action', 'studio-field-/widgets/0/rowActions', '/widgets/0/rowActions/2'],
    ['Add navigate action', 'studio-field-/widgets/0/toolbarActions', '/widgets/0/toolbarActions/1'],
  ])('selects the new action when %s is pressed in %s', async (name, list, pointer) => {
    const { onSelect, onChange } = renderSelecting(withActions, '/widgets/0')

    await userEvent.click(within(screen.getByTestId(list)).getByRole('button', { name }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenLastCalledWith(pointer)
  })

  it('selects the new start action of a form and the new navigate action of a KPI', async () => {
    const forms = renderSelecting(page({ ...form, actions: [] }), '/widgets/0')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addAction') }))
    expect(forms.onSelect).toHaveBeenLastCalledWith('/widgets/0/actions/0')
    cleanup()

    const kpi = renderSelecting(
      page({ type: 'kpi', dataSource: '', measure: '', label: { textKey: '' } }),
      '/widgets/0',
    )
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.page.addNavigateAction') }))
    expect(kpi.onSelect).toHaveBeenLastCalledWith('/widgets/0/navigate')
  })

  it('selects the widget when an action is removed', async () => {
    const { onSelect, onChange } = renderSelecting(withActions, '/widgets/0/rowActions/1')

    await userEvent.click(
      await itemAction(
        within(screen.getByTestId('studio-field-/widgets/0/rowActions')).getByTestId('studio-action-1'),
        'Remove action',
      ),
    )

    expect(onChange).toHaveBeenLastCalledWith('/widgets/0/rowActions/1', undefined)
    expect(onSelect).toHaveBeenLastCalledWith('/widgets/0')
  })

  it('scrolls the row of the selected action into view', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      renderSelecting(withActions, '/widgets/0/rowActions/1')
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }

    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.contexts[0]).toBe(
      within(screen.getByTestId('studio-field-/widgets/0/rowActions')).getByTestId('studio-action-1'),
    )
  })
})
