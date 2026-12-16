import { EditorView } from '@codemirror/view'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { EntityWidgetMetadata, FieldMetadata, FieldType } from '../platform/site'
import {
  languageName,
  type StudioDiagnostic,
  type StudioNames,
  type StudioReference,
  type StudioResourceItem,
  type StudioResourceReferences,
} from '../platform/studio'
import { studioResourceAddress } from '../platform/studioAddress'
import { StudioNamesContext } from '../platform/studioNames'
import { loadKindSchema } from '../platform/studioSchemas'
import { designTokensFor } from '../platform/designTokens'
import { ThemeModeProvider } from '../platform/theme'
import { TextProvider } from '../platform/TextProvider'
import { text } from '../test/texts'
import { StudioEditor } from './StudioEditor'
import { NoticeProvider } from '../platform/NoticeProvider'

const folder = '/api/studio/apps/Desk'
const formId = '1db765b0-483d-456b-9939-17e2a36de3b6'
const item: StudioResourceItem = {
  id: formId,
  kind: 'form',
  name: 'TicketEdit',
  file: 'forms/ticket-edit.json',
  version: 'f1',
  usedBy: 0,
}

const names = {
  locales: ['en'],
  entities: [],
  dataSources: [],
  processes: [],
  rules: [],
  connectors: [],
  events: [],
  roles: [],
  sequences: [],
  forms: [],
  pages: [],
  texts: [
    { key: 'ticket.title', texts: { en: 'Ticket subject' }, usedBy: 1 },
    { key: 'ticket.status', texts: { en: 'Status' }, usedBy: 1 },
    { key: 'ticket.resolution', texts: { en: 'Resolution' }, usedBy: 1 },
    { key: 'ticket.sections.problem', texts: { en: 'The problem' }, usedBy: 1 },
    { key: 'ticket.sections.details', texts: { en: 'The details' }, usedBy: 1 },
    { key: 'ticket.steps.problem', texts: { en: 'Describe the problem' }, usedBy: 1 },
    { key: 'ticket.steps.details', texts: { en: 'Add details' }, usedBy: 1 },
  ],
} as unknown as StudioNames

function field(name: string, type: FieldType): FieldMetadata {
  return {
    name,
    type,
    labelKey: `ticket.${name}`,
    required: false,
    unique: false,
    computed: false,
    sequence: false,
    creator: false,
    maxLength: null,
    precision: null,
    scale: null,
    min: null,
    max: null,
    minLength: null,
    values: null,
    target: null,
    fields: null,
  }
}

/** The form widget the route answers: a ticket with a title, a status and a resolution in two steps. */
const widget: EntityWidgetMetadata = {
  type: 'form',
  dataSource: null,
  tasksPath: null,
  process: null,
  instancesPath: null,
  deadLettersPath: null,
  actions: [],
  rowActions: [],
  toolbarActions: [],
  parameters: {},
  priorities: {},
  access: null,
  detail: null,
  kpi: null,
  chart: null,
  entity: {
    name: 'Ticket',
    labelKey: 'ticket.label',
    displayField: null,
    recordsPath: '/api/apps/Desk/entities/Ticket/records',
    fields: [
      field('title', 'text'),
      { ...field('status', 'enum'), values: ['open', 'resolved'] },
      field('resolution', 'text'),
    ],
  },
  form: {
    name: 'TicketEdit',
    sections: [
      {
        name: 'problem',
        titleKey: 'ticket.sections.problem',
        path: '/sections/0',
        fields: [{ name: 'title', readOnly: false, path: '/sections/0/fields/0' }],
      },
      {
        name: 'details',
        titleKey: 'ticket.sections.details',
        path: '/sections/1',
        fields: [
          { name: 'status', readOnly: false, path: '/sections/1/fields/0' },
          { name: 'resolution', readOnly: false, path: '/sections/1/fields/1' },
        ],
      },
    ],
    steps: [
      { titleKey: 'ticket.steps.problem', sections: ['problem'], path: '/steps/0' },
      { titleKey: 'ticket.steps.details', sections: ['details'], path: '/steps/1' },
    ],
  },
}

const draft = {
  id: formId,
  kind: 'form',
  name: 'TicketEdit',
  formatVersion: 1,
  entity: 'Ticket',
  sections: [
    { name: 'problem', title: { textKey: 'ticket.sections.problem' }, fields: [{ field: 'title' }] },
    {
      name: 'details',
      title: { textKey: 'ticket.sections.details' },
      visibleWhen: "status != 'closed'",
      fields: [
        { field: 'status' },
        { field: 'resolution', visibleWhen: "status == 'resolved'", requiredWhen: "status == 'resolved'" },
      ],
    },
  ],
  steps: [
    { title: { textKey: 'ticket.steps.problem' }, sections: ['problem'] },
    { title: { textKey: 'ticket.steps.details' }, sections: ['details'] },
  ],
}

/** The widget with a required title and a computed number in the first section, and the draft that lists them. */
const requiredWidget: EntityWidgetMetadata = {
  ...widget,
  entity: {
    ...widget.entity,
    fields: [
      { ...field('title', 'text'), required: true },
      ...widget.entity.fields.slice(1),
      { ...field('number', 'integer'), computed: true },
    ],
  },
  form: {
    ...widget.form!,
    sections: [
      {
        ...widget.form!.sections[0],
        fields: [widget.form!.sections[0].fields[0], { name: 'number', readOnly: true, path: '/sections/0/fields/1' }],
      },
      widget.form!.sections[1],
    ],
  },
}

const requiredDraft = {
  ...draft,
  sections: [{ ...draft.sections[0], fields: [{ field: 'title' }, { field: 'number' }] }, draft.sections[1]],
}

function diagnosticAt(path: string): StudioDiagnostic {
  return {
    code: 'AXC0076',
    severity: 'error',
    message: 'The expression does not compile.',
    file: 'forms/ticket-edit.json',
    path,
    resourceId: formId,
  }
}

function respond(answer: EntityWidgetMetadata | null, diagnostics: StudioDiagnostic[] = []) {
  return new Response(JSON.stringify({ widget: answer, diagnostics }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Serves the resource, its references and answers each page-metadata post. */
function stub(
  answer: () => Response = () => respond(widget),
  content: object = draft,
  references: StudioResourceReferences = { uses: [], usedBy: [] },
) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === `${folder}/resources/${formId}/page-metadata` && init?.method === 'POST') {
      return answer()
    }
    if (input === `${folder}/resources/${formId}/references`) {
      return new Response(JSON.stringify(references), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (input === `${folder}/resources/${formId}`) {
      return new Response(JSON.stringify({ ...item, content }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderEditor() {
  render(
    <MemoryRouter initialEntries={['/studio?app=Desk&resource=ticket-edit']}>
      <NoticeProvider>
        <ThemeModeProvider>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <StudioNamesContext.Provider value={names}>
              <StudioEditor
                application="Desk"
                item={item}
                resources={[item]}
                path={null}
                diagnosticPaths={[]}
                addressOf={(id, path) => studioResourceAddress('Desk', id, path)}
                onSaved={vi.fn()}
                onTextsWritten={vi.fn()}
                onDeleted={vi.fn()}
              />
            </StudioNamesContext.Provider>
          </TextProvider>
        </ThemeModeProvider>
      </NoticeProvider>
    </MemoryRouter>,
  )
}

async function openDesign() {
  await screen.findByTestId('studio-editor')
  await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.design') }))
  return screen.findByTestId('studio-form-canvas')
}

/** Picks a step on the canvas's steps bar, as an author does. */
async function pickStep(canvas: HTMLElement, name: string) {
  const bar = await within(canvas).findByTestId('steps-bar')
  await userEvent.click(within(bar).getByRole('button', { name }))
}

/** The CodeMirror view of the expression editor with the given name inside `panel`. */
async function expressionView(panel: HTMLElement, name: string): Promise<EditorView> {
  let view: EditorView | null = null
  // The editor chunk loads after the panel shows a read-only box.
  await waitFor(() => {
    view = EditorView.findFromDOM(within(panel).getByRole('textbox', { name }))
    expect(view).not.toBeNull()
  })
  return view as unknown as EditorView
}

function metadataPosts(fetchMock: ReturnType<typeof vi.fn>): Record<string, any>[] {
  return fetchMock.mock.calls
    .filter(([input, init]) => input === `${folder}/resources/${formId}/page-metadata` && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body as string))
}

function appRequests(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([input]) => String(input).startsWith('/api/apps/'))
}

beforeAll(() => loadKindSchema('form'))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Design tab of a form', () => {
  it('draws the fields with placeholder values and sends no request to the application', async () => {
    const fetchMock = stub()
    renderEditor()

    await screen.findByTestId('studio-editor')
    expect(screen.queryByTestId('studio-form-canvas')).not.toBeInTheDocument()

    const canvas = await openDesign()
    await waitFor(() =>
      expect(within(canvas).getByRole('textbox', { name: 'Ticket subject' })).toHaveValue('Sample title 1'),
    )
    expect(appRequests(fetchMock)).toEqual([])
  })

  it('shows the sections of the step that the steps bar picks', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    const steps = await within(canvas).findByTestId('steps-bar')
    expect(within(steps).getByRole('button', { name: 'Describe the problem' })).toBeInTheDocument()
    await within(canvas).findByRole('textbox', { name: 'Ticket subject' })
    expect(within(canvas).queryByRole('textbox', { name: 'Resolution' })).not.toBeInTheDocument()

    await pickStep(canvas, 'Add details')

    expect(await within(canvas).findByRole('textbox', { name: 'Resolution' })).toBeInTheDocument()
    expect(within(canvas).queryByRole('textbox', { name: 'Ticket subject' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('studio-form-steps')).not.toBeInTheDocument()
  })

  it('shows a step that is selected in the layout outline on the canvas', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    await within(canvas).findByRole('textbox', { name: 'Ticket subject' })
    const row = screen
      .getByTestId('studio-form-outline')
      .querySelector<HTMLElement>('[data-testid="studio-outline-step"][data-path="/steps/1"]')!
    await userEvent.click(row)

    expect(await within(canvas).findByRole('textbox', { name: 'Resolution' })).toBeInTheDocument()
    expect(within(canvas).queryByRole('textbox', { name: 'Ticket subject' })).not.toBeInTheDocument()
  })

  it('shows the text of each condition on the section and the field that has it', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    await pickStep(canvas, 'Add details')

    const field = await within(canvas).findByRole('group', { name: 'resolution' })
    const marks = within(field).getAllByTestId('studio-condition-mark')
    expect(marks.map((mark) => mark.dataset.condition)).toEqual(['visibleWhen', 'requiredWhen'])
    expect(marks[0]).toHaveTextContent("Visible when: status == 'resolved'")
    expect(marks[1]).toHaveTextContent("Required when: status == 'resolved'")
    const section = within(canvas).getByRole('group', { name: 'The details' })
    expect(within(section).getAllByTestId('studio-condition-mark')[0]).toHaveTextContent(
      "Visible when: status != 'closed'",
    )
    expect(
      within(within(canvas).getByRole('group', { name: 'status' })).queryByTestId('studio-condition-mark'),
    ).toBeNull()
  })

  it('marks the field, the section and the step that a diagnostic names', async () => {
    stub(() => respond(widget, [diagnosticAt('/sections/1/fields/1/visibleWhen'), diagnosticAt('/steps/0')]))
    renderEditor()

    const canvas = await openDesign()
    const steps = await within(canvas).findByTestId('steps-bar')
    const marked = await within(canvas).findByRole('group', { name: 'Describe the problem, has problems' })
    expect(marked).toHaveAttribute('data-marked', 'true')
    expect(marked).toHaveAttribute('data-path', '/steps/0')
    expect(marked).toHaveStyle({ borderColor: designTokensFor('light').colour.danger })
    expect(within(canvas).getByRole('group', { name: 'Add details' })).not.toHaveAttribute('data-marked')
    expect(steps.querySelectorAll('[aria-current]')).toHaveLength(1)

    await pickStep(canvas, 'Add details')
    const field = await within(canvas).findByRole('group', { name: 'resolution, has problems' })
    expect(field).toHaveAttribute('data-marked', 'true')
    expect(field).toHaveAttribute('data-path', '/sections/1/fields/1')
    expect(within(canvas).getByRole('group', { name: 'status' })).not.toHaveAttribute('data-marked')
    expect(within(canvas).getByRole('group', { name: 'The details, has problems' })).toHaveAttribute(
      'data-marked',
      'true',
    )
  })

  it('tells that the form cannot be drawn when the answer has no widget', async () => {
    stub(() => respond(null, [diagnosticAt('/entity')]))
    renderEditor()

    await openDesign()

    expect(await screen.findByTestId('studio-canvas-cannot-draw')).toHaveTextContent(
      text('shell.studio.design.formCannotDraw'),
    )
    expect(screen.queryByTestId('steps-bar')).not.toBeInTheDocument()
  })

  it('asks the author to select something while nothing is selected', async () => {
    stub()
    renderEditor()

    await openDesign()

    expect(await screen.findByTestId('studio-design-hint')).toHaveTextContent(
      text('shell.studio.design.selectFormElement'),
    )
  })

  it('edits the visibleWhen of the selected field and posts the new draft', async () => {
    const fetchMock = stub()
    renderEditor()

    const canvas = await openDesign()
    await pickStep(canvas, 'Add details')
    const field = await within(canvas).findByRole('group', { name: 'resolution' })
    await userEvent.click(field)

    expect(field).toHaveAttribute('aria-current', 'true')
    const panel = screen.getByTestId('studio-design-panel')
    const view = await expressionView(panel, 'Visible when')
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "status != 'open'" } }))

    await waitFor(() =>
      expect(metadataPosts(fetchMock).map((body) => body.sections[1].fields[1].visibleWhen)).toContain(
        "status != 'open'",
      ),
    )
  })

  it('posts the unchanged draft again after a save that changes the saved version', async () => {
    const fetchMock = stub()
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
      input === `${folder}/resources/${formId}` && init?.method === 'PATCH'
        ? new Response(JSON.stringify({ version: 'f2', diagnostics: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        : base(input, init),
    )
    renderEditor()

    const canvas = await openDesign()
    await pickStep(canvas, 'Add details')
    await userEvent.click(await within(canvas).findByRole('group', { name: 'resolution' }))
    const view = await expressionView(screen.getByTestId('studio-design-panel'), 'Visible when')
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "status != 'open'" } }))
    await waitFor(() =>
      expect(metadataPosts(fetchMock).map((body) => body.sections[1].fields[1].visibleWhen)).toContain(
        "status != 'open'",
      ),
    )
    const before = metadataPosts(fetchMock)

    await userEvent.click(
      within(screen.getByTestId('studio-save-bar')).getByRole('button', { name: text('shell.studio.save') }),
    )

    await screen.findByTestId('studio-saved')
    await waitFor(() => expect(metadataPosts(fetchMock)).toHaveLength(before.length + 1))
    expect(metadataPosts(fetchMock).at(-1)).toEqual(before.at(-1))
  })

  it('draws the fields side by side in columns of their width and a field without width on the whole row', async () => {
    const form = widget.form!
    const withWidths: EntityWidgetMetadata = {
      ...widget,
      form: {
        ...form,
        sections: [
          {
            ...form.sections[0],
            fields: [{ ...form.sections[0].fields[0], width: 4 }],
          },
          form.sections[1],
        ],
      },
    }
    stub(() => respond(withWidths))
    renderEditor()

    const canvas = await openDesign()
    const title = await within(canvas).findByRole('group', { name: 'title' })

    expect(title.closest('[data-testid^="field-column-"]')).toHaveStyle({ gridColumn: 'span 4' })
    await pickStep(canvas, 'Add details')
    const status = await within(canvas).findByRole('group', { name: 'status' })
    expect(status.closest('[data-testid^="field-column-"]')).toHaveStyle({ gridColumn: 'span 12' })
  })

  it('writes the width of the selected field into the draft and posts it', async () => {
    const fetchMock = stub()
    renderEditor()

    const canvas = await openDesign()
    await userEvent.click(await within(canvas).findByRole('group', { name: 'title' }))
    const width = within(screen.getByTestId('studio-design-panel')).getByRole('spinbutton', {
      name: text('shell.studio.field.form.sections.fields.width'),
    })
    await userEvent.type(width, '8')

    await waitFor(() => expect(metadataPosts(fetchMock).map((body) => body.sections[0].fields[0].width)).toContain(8))
  })

  it('warns above the canvas when the draft has seven steps and still lets the form be saved', async () => {
    const steps = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        title: { textKey: 'ticket.steps.problem' },
        sections: index === 0 ? ['problem', 'details'] : [],
      }))
    stub(() => respond(widget), { ...draft, steps: steps(7) })
    renderEditor()

    const canvas = await openDesign()

    expect(await screen.findByTestId('studio-form-many-steps')).toHaveTextContent('more than six steps')
    await userEvent.click(await within(canvas).findByRole('group', { name: 'title' }))
    await userEvent.type(
      within(screen.getByTestId('studio-design-panel')).getByRole('spinbutton', {
        name: text('shell.studio.field.form.sections.fields.width'),
      }),
      '8',
    )
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
  })

  it('does not warn when the draft has six steps', async () => {
    stub(() => respond(widget), {
      ...draft,
      steps: Array.from({ length: 6 }, () => ({ title: { textKey: 'ticket.steps.problem' }, sections: [] })),
    })
    renderEditor()

    await openDesign()

    expect(screen.queryByTestId('studio-form-many-steps')).not.toBeInTheDocument()
  })

  it('selects a field with Enter', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    const field = await within(canvas).findByRole('group', { name: 'title' })
    field.focus()
    await userEvent.keyboard('{Enter}')

    expect(field).toHaveAttribute('aria-current', 'true')
    expect(
      within(screen.getByTestId('studio-design-panel')).getByRole('checkbox', {
        name: text('shell.studio.field.form.sections.fields.readOnly'),
      }),
    ).toBeEnabled()
  })

  it('has no visibleWhen box for a field that the entity requires', async () => {
    stub(() => respond(requiredWidget), requiredDraft)
    renderEditor()

    const canvas = await openDesign()
    await userEvent.click(await within(canvas).findByRole('group', { name: 'title' }))

    const panel = screen.getByTestId('studio-design-panel')
    expect(
      await within(panel).findByRole('textbox', { name: text('shell.studio.field.form.sections.fields.requiredWhen') }),
    ).toBeInTheDocument()
    expect(
      within(panel).getByRole('textbox', { name: text('shell.studio.field.form.sections.fields.readOnlyWhen') }),
    ).toBeInTheDocument()
    expect(
      within(panel).queryByRole('textbox', { name: text('shell.studio.field.form.sections.fields.visibleWhen') }),
    ).not.toBeInTheDocument()
  })

  it('shows readOnly on and locked for a computed field', async () => {
    stub(() => respond(requiredWidget), requiredDraft)
    renderEditor()

    const canvas = await openDesign()
    await userEvent.click(await within(canvas).findByRole('group', { name: 'number' }))

    const checkbox = within(screen.getByTestId('studio-design-panel')).getByRole('checkbox', {
      name: text('shell.studio.field.form.sections.fields.readOnly'),
    })
    expect(checkbox).toBeChecked()
    expect(checkbox).toBeDisabled()
    expect(screen.getByTestId('studio-design-panel')).toHaveTextContent('This field is filled in automatically')
  })

  it('picks a step on the steps bar, shows its title in the panel and shows its sections', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    const steps = await within(canvas).findByTestId('steps-bar')
    await pickStep(canvas, 'Add details')

    const panel = screen.getByTestId('studio-design-panel')
    const title = within(panel).getByTestId('studio-field-/steps/1/title')
    expect(within(title).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Add details')
    expect(within(title).queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
    expect(steps.querySelectorAll('[aria-current]')).toHaveLength(1)
    expect(steps.querySelectorAll('li')[1]).toHaveAttribute('aria-current', 'step')
    expect(await within(canvas).findByRole('textbox', { name: 'Resolution' })).toBeInTheDocument()
  })

  it('selects the step already shown when its button is clicked', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    const steps = await within(canvas).findByTestId('steps-bar')
    const first = within(steps).getByRole('button', { name: 'Describe the problem' })
    await userEvent.click(first)

    const title = within(screen.getByTestId('studio-design-panel')).getByTestId('studio-field-/steps/0/title')
    expect(within(title).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Describe the problem')

    // A field inside the shown step takes the selection. A click on the step takes it back.
    await userEvent.click(await within(canvas).findByRole('group', { name: 'title' }))
    expect(within(screen.getByTestId('studio-design-panel')).queryByTestId('studio-field-/steps/0/title')).toBeNull()
    await userEvent.click(first)
    expect(
      within(screen.getByTestId('studio-design-panel')).getByTestId('studio-field-/steps/0/title'),
    ).toBeInTheDocument()
    expect(steps.querySelectorAll('[aria-current]')).toHaveLength(1)
  })

  it('selects a section and shows its title and visibleWhen', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    await pickStep(canvas, 'Add details')
    const section = await within(canvas).findByRole('group', { name: 'The details' })
    await userEvent.click(section)

    expect(section).toHaveAttribute('aria-current', 'true')
    const panel = screen.getByTestId('studio-design-panel')
    expect(
      within(within(panel).getByTestId('studio-field-/sections/1/title')).getByRole('textbox', {
        name: languageName('en', 'en'),
      }),
    ).toHaveValue('The details')
    expect(
      await within(panel).findByRole('textbox', { name: text('shell.studio.field.form.sections.visibleWhen') }),
    ).toBeInTheDocument()
  })

  it('keeps the selection across the tabs', async () => {
    stub()
    renderEditor()

    const canvas = await openDesign()
    await userEvent.click(await within(canvas).findByRole('group', { name: 'title' }))
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.form') }))
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.design') }))

    const again = await screen.findByTestId('studio-form-canvas')
    expect(await within(again).findByRole('group', { name: 'title' })).toHaveAttribute('aria-current', 'true')
  })
})

describe('the Used on list of a form', () => {
  const pageUse: StudioReference = {
    relation: 'widget form',
    file: 'pages/tickets.json',
    path: '/widgets/0/form',
    node: { type: 'resource', id: 'tickets-page', kind: 'page', name: 'Tickets', file: 'pages/tickets.json' },
  }
  const processUse: StudioReference = {
    relation: 'task form',
    file: 'processes/triage.json',
    path: '/steps/1/form',
    node: { type: 'resource', id: 'triage-process', kind: 'process', name: 'Triage', file: 'processes/triage.json' },
  }
  const otherUse: StudioReference = {
    relation: 'widget action',
    file: 'pages/tickets.json',
    path: '/widgets/0/actions/0',
    node: { type: 'resource', id: 'tickets-page', kind: 'page', name: 'Tickets', file: 'pages/tickets.json' },
  }
  const entityUse: StudioReference = {
    relation: 'form entity',
    file: 'forms/ticket-edit.json',
    path: '/entity',
    node: { type: 'resource', id: 'ticket', kind: 'entity', name: 'Ticket', file: 'entities/ticket.json' },
  }

  it('lists only the widget form and task form entries', async () => {
    stub(undefined, undefined, { uses: [entityUse], usedBy: [pageUse, otherUse, processUse] })
    renderEditor()

    await openDesign()
    const section = await screen.findByTestId('studio-form-used-on')
    // The list is one part, named by its heading and holding its line.
    expect(screen.getByRole('region', { name: text('shell.studio.design.usedOn') })).toBe(section)
    expect(within(section).getByText(text('shell.studio.design.usedOn.line'))).toBeVisible()
    const entries = await within(section).findAllByTestId('studio-form-used-on-entry')
    expect(entries).toHaveLength(2)
    expect(within(entries[0]).getByRole('link', { name: 'Tickets' })).toBeInTheDocument()
    expect(within(entries[0]).getByText(text('shell.studio.nav.kindOne.page'))).toBeInTheDocument()
    expect(within(entries[0]).getByText(text('shell.studio.relation.widgetForm'))).toBeInTheDocument()
    expect(within(entries[1]).getByRole('link', { name: 'Triage' })).toBeInTheDocument()
    expect(within(entries[1]).getByText(text('shell.studio.nav.kindOne.process'))).toBeInTheDocument()
    expect(within(entries[1]).getByText(text('shell.studio.relation.taskForm'))).toBeInTheDocument()
  })

  it('shows no file and no path for an entry', async () => {
    stub(undefined, undefined, { uses: [], usedBy: [pageUse, processUse] })
    renderEditor()

    await openDesign()
    const section = await screen.findByTestId('studio-form-used-on')
    const entries = await within(section).findAllByTestId('studio-form-used-on-entry')
    expect(within(section).queryByText('pages/tickets.json')).not.toBeInTheDocument()
    expect(within(section).queryByText('processes/triage.json')).not.toBeInTheDocument()
    expect(within(section).queryByText(/Path/)).not.toBeInTheDocument()
    expect(entries[0]).not.toHaveTextContent('/widgets/0/form')
    expect(entries[1]).not.toHaveTextContent('/steps/1/form')
  })

  it('links an entry to the process at the path of its entry', async () => {
    stub(undefined, undefined, { uses: [], usedBy: [processUse] })
    renderEditor()

    await openDesign()
    const section = await screen.findByTestId('studio-form-used-on')
    expect(await within(section).findByRole('link', { name: 'Triage' })).toHaveAttribute(
      'href',
      '/studio?app=Desk&resource=triage-process&path=%2Fsteps%2F1%2Fform',
    )
  })

  it('says that no page or process uses the form when no entry is a widget or task form', async () => {
    stub(undefined, undefined, { uses: [], usedBy: [otherUse] })
    renderEditor()

    await openDesign()
    const section = await screen.findByTestId('studio-form-used-on')
    expect(within(section).getByText(platformEnglish['shell.studio.design.usedOnNone'])).toBeInTheDocument()
    expect(within(section).queryByTestId('studio-form-used-on-entry')).not.toBeInTheDocument()
  })
})
