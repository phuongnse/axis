import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tagOf } from '../test/antd'
import { CanvasActionsContext } from './canvasActions'
import { designTokensFor } from './designTokens'
import { DetailWidget } from './DetailWidget'
import { PageLayout } from './PageLayout'
import { RecordList, type RecordListValue } from './recordList'
import { RecordPagesContext } from './recordPages'
import type { EntityWidgetMetadata, FieldMetadata, FieldType } from './site'
import { TextProvider } from './TextProvider'
import { platformCatalog, text } from '../test/texts'
import { escapeRegExp } from '../test/textPattern'
import { hostileMarkup } from '../test/hostile'
import { NarrowWidthOverride } from './useNarrowWidth'

function field(name: string, type: FieldType, labelKey: string | null): FieldMetadata {
  return {
    name,
    type,
    labelKey,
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

const recordsPath = '/api/apps/E2eApp/entities/Note/records'
const instancesPath = '/api/apps/E2eApp/processes/NoteClose/instances'
const noteId = '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7'
const categoryId = '0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b'

// A detail over an entity with no form, so it shows every field.
const noteWidget: EntityWidgetMetadata = {
  type: 'detail',
  dataSource: null,
  form: null,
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
  detail: { record: 'note' },
  kpi: null,
  chart: null,
  entity: {
    name: 'Note',
    labelKey: 'note.label',
    displayField: null,
    recordsPath,
    fields: [
      field('title', 'text', 'note.title'),
      field('done', 'boolean', 'note.done'),
      field('priority', 'integer', null),
      {
        ...field('category', 'reference', 'note.category'),
        target: { entity: 'Category', displayField: 'name', recordsPath: '/api/apps/E2eApp/entities/Category/records' },
      },
      {
        ...field('lines', 'child-collection', 'note.lines'),
        fields: [
          field('description', 'text', 'noteLine.description'),
          field('quantity', 'integer', 'noteLine.quantity'),
        ],
      },
    ],
  },
}

// The same note laid out by a form in two sections that leave out the priority.
const sectionsWidget: EntityWidgetMetadata = {
  ...noteWidget,
  form: {
    name: 'NoteSections',
    sections: [
      {
        name: 'main',
        titleKey: 'noteSections.main',
        fields: [
          { name: 'title', readOnly: false },
          { name: 'category', readOnly: false },
        ],
      },
      {
        name: 'details',
        titleKey: 'noteSections.details',
        fields: [
          { name: 'done', readOnly: false },
          { name: 'lines', readOnly: false },
        ],
      },
    ],
    steps: [],
  },
}

const closeAction = {
  type: 'startProcess' as const,
  process: 'NoteClose',
  labelKey: 'noteClose.action',
  instancesPath,
  visibleWhen: null,
}
const openAction = {
  type: 'navigate' as const,
  page: 'Notes',
  labelKey: 'note.open',
  parameters: { note: 'id', title: 'title' },
  record: null,
  opensForm: false,
  paths: {},
  visibleWhen: null,
}

function noteJson(title: string, version = 1) {
  return `{"id":"${noteId}","version":${version},"values":{"title":"${title}","done":true,"priority":7,"category":"${categoryId}","lines":[{"description":"Pens","quantity":2}]},"labels":{"category":"Office"}}`
}

const instanceJson = `{"id":"01926b3e-5f40-7c8a-9b1d-2e3f4a5b6c7e","process":"NoteClose","subjectId":"${noteId}","releaseId":"01926b3e-5f40-7c8a-9b1d-2e3f4a5b6c7f","state":"running"}`

const site = {
  'notes.nav': 'Notes',
  'note.label': 'Memo',
  'note.title': 'Headline',
  'note.done': 'Closed',
  'note.category': 'Section',
  'note.receipt': 'Receipt',
  'note.lines': 'Lines',
  'note.software': 'Software',
  'noteLine.description': 'Description',
  'noteLine.file': 'File',
  'noteLine.quantity': 'Quantity',
  'noteSections.main': 'Main',
  'noteSections.details': 'Details',
  'noteClose.action': 'Close note',
  'noteClose.cannotClose': 'Only an open note can be closed.',
  'note.open': 'Open notes',
}
const catalogs = [{ texts: site, fallbackTexts: site }, platformCatalog]

type Answer = { status: number; body: string }

/** Stubs `fetch` with answers in order, and returns the requests made. */
function stubFetch(...answers: Answer[]) {
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => {
    const answer = answers.shift() ?? { status: 500, body: '{}' }
    return new Response(answer.body, { status: answer.status })
  })
  vi.stubGlobal('fetch', fetchMock)
  return () => fetchMock.mock.calls.map(([url, init]) => ({ url, method: init?.method ?? 'GET', body: init?.body }))
}

function CurrentLocation() {
  const location = useLocation()
  const state = location.state as { from?: string } | null
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      <output data-testid="from">{state?.from}</output>
    </>
  )
}

function renderDetail(
  widget: EntityWidgetMetadata = noteWidget,
  list: RecordListValue | null = null,
  recordPages?: Record<string, string>,
) {
  return render(
    <MemoryRouter initialEntries={[`/e2e/notedetail?note=${noteId}`]}>
      <TextProvider catalogs={catalogs} development={false}>
        <RecordPagesContext value={recordPages ? { sitePath: 'e2e', recordPages } : null}>
          <RecordList value={list}>
            <DetailWidget widget={widget} sitePath="e2e" recordId={noteId} locale="en" />
          </RecordList>
        </RecordPagesContext>
      </TextProvider>
      <CurrentLocation />
    </MemoryRouter>,
  )
}

// A detail under a page's title, as a site's page holds it. `namesPage` is the page's record page detail.
function renderTitled(widget: EntityWidgetMetadata, namesPage: boolean, onCanvas = false) {
  return render(
    <MemoryRouter initialEntries={[`/e2e/notedetail?note=${noteId}`]}>
      <TextProvider catalogs={catalogs} development={false}>
        <CanvasActionsContext.Provider value={onCanvas ? { selected: undefined } : null}>
          <PageLayout title="Note page">
            <DetailWidget widget={widget} sitePath="e2e" recordId={noteId} locale="en" namesPage={namesPage} />
          </PageLayout>
        </CanvasActionsContext.Provider>
      </TextProvider>
    </MemoryRouter>,
  )
}

// The same two sections, with the main section's fields one half of the row each.
const widthsWidget: EntityWidgetMetadata = {
  ...sectionsWidget,
  form: {
    ...sectionsWidget.form!,
    sections: [
      {
        ...sectionsWidget.form!.sections[0],
        fields: [
          { name: 'title', readOnly: false, width: 6 },
          { name: 'category', readOnly: false, width: 6 },
        ],
      },
      ...sectionsWidget.form!.sections.slice(1),
    ],
  },
}

/** The field that shows the label `label`: its `dt` and `dd` sit in one wrapper div. */
function fieldItem(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'dt' }).parentElement!
}

afterEach(() => vi.unstubAllGlobals())

const fileId = '3c1d5e7f-9a2b-4c4d-8e6f-0a1b2c3d4e5f'
const receiptField = {
  ...field('receipt', 'file', 'note.receipt'),
  downloadPath: '/api/apps/E2eApp/files',
}
const receiptWidget: EntityWidgetMetadata = {
  ...noteWidget,
  entity: {
    ...noteWidget.entity!,
    fields: [
      field('title', 'text', 'note.title'),
      receiptField,
      {
        ...field('lines', 'child-collection', 'note.lines'),
        fields: [{ ...field('file', 'file', 'noteLine.file'), downloadPath: '/api/apps/E2eApp/files' }],
      },
    ],
  },
}

describe('DetailWidget', () => {
  it('shows a value that holds markup as text', async () => {
    const record = {
      id: noteId,
      version: 1,
      values: { title: hostileMarkup, done: true, priority: 7, category: categoryId, lines: [] },
      labels: { category: 'Office' },
    }
    stubFetch({ status: 200, body: JSON.stringify(record) })

    renderDetail()

    expect(await screen.findByText(hostileMarkup)).toBeInTheDocument()
    expect(document.querySelector('img, [onerror]')).toBeNull()
  })

  it('shows a file as a download link, also in a child row', async () => {
    const file = (id: string, name: string) =>
      `{"id":"${id}","name":"${name}","mediaType":"application/pdf","size":2048}`
    stubFetch({
      status: 200,
      body: `{"id":"${noteId}","version":1,"values":{"title":"Buy paper","receipt":${file(fileId, 'paper.pdf')},"lines":[{"file":${file('11111111-1111-4111-8111-111111111111', 'line.pdf')}}]},"labels":{}}`,
    })

    renderDetail(receiptWidget)

    await screen.findByText('Receipt')
    expect(within(fieldItem('Receipt')).getByRole('link', { name: 'paper.pdf' })).toHaveAttribute(
      'href',
      `/api/apps/E2eApp/files/${fileId}`,
    )
    expect(screen.getByRole('link', { name: 'line.pdf' })).toHaveAttribute(
      'href',
      '/api/apps/E2eApp/files/11111111-1111-4111-8111-111111111111',
    )
  })

  it('shows the fields of a form in its titled sections, read-only, and leaves out the others', async () => {
    const requests = stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail(sectionsWidget)

    expect(await screen.findByText('Main')).toBeInTheDocument()
    expect(screen.getByText('Details')).toBeInTheDocument()
    expect(fieldItem('Headline')).toHaveTextContent('Buy paper')
    expect(fieldItem('Section')).toHaveTextContent('Office')
    expect(fieldItem('Closed')).toHaveTextContent(text('shell.table.yes'))
    expect(screen.queryByText('priority')).toBeNull()
    // The detail shows every field as plain text, the child collection's rows included.
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(requests()).toEqual([{ url: `${recordsPath}/${noteId}`, method: 'GET', body: undefined }])
  })

  it('draws the titled sections as parts with level-2 headings and a rule before every one but the first', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail(sectionsWidget)

    const main = await screen.findByRole('region', { name: 'Main' })
    const details = screen.getByRole('region', { name: 'Details' })
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent('Main')
    expect(within(details).getByRole('heading', { level: 2 })).toHaveTextContent('Details')
    expect(main.previousElementSibling).toBeNull()
    expect(details.previousElementSibling).toHaveAttribute('role', 'separator')
  })

  it('shows each section as a description list with its fields in the sections column widths', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail(widthsWidget)

    await screen.findByText('Main')
    const lists = screen.getByTestId('detail').querySelectorAll('dl')
    expect(lists).toHaveLength(2)
    expect(screen.getByText('Headline', { selector: 'dt' }).closest('dl')).toBe(lists[0])
    expect(lists[0]).toHaveStyle({ gridTemplateColumns: 'repeat(12, minmax(0, 1fr))' })
    expect(fieldItem('Headline')).toHaveStyle({ gridColumn: 'span 6' })
    expect(fieldItem('Headline').querySelector('dd')).toHaveTextContent('Buy paper')
    expect(fieldItem('Section')).toHaveStyle({ gridColumn: 'span 6' })
  })

  it('gives every field the whole row at narrow width', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    render(
      <NarrowWidthOverride value={true}>
        <MemoryRouter initialEntries={[`/e2e/notedetail?note=${noteId}`]}>
          <TextProvider catalogs={catalogs} development={false}>
            <DetailWidget widget={widthsWidget} sitePath="e2e" recordId={noteId} locale="en" />
          </TextProvider>
        </MemoryRouter>
      </NarrowWidthOverride>,
    )

    await screen.findByText('Main')
    expect(fieldItem('Headline')).toHaveStyle({ gridColumn: 'span 12' })
    expect(fieldItem('Section')).toHaveStyle({ gridColumn: 'span 12' })
  })

  it('shows every field of the entity without a form, labelled by its label key or its name', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail()

    expect(await screen.findByText('Headline')).toBeInTheDocument()
    expect(fieldItem('priority')).toHaveTextContent('7')
    expect(fieldItem('Section')).toHaveTextContent('Office')
    expect(screen.queryByText('Main')).toBeNull()
  })

  it('shows an empty field as "Not set" in muted italics', async () => {
    const body = `{"id":"${noteId}","version":1,"values":{"title":null,"done":true,"priority":null,"category":null,"lines":[]},"labels":{}}`
    stubFetch({ status: 200, body })

    renderDetail()

    expect(await screen.findByText('Headline')).toBeInTheDocument()
    expect(fieldItem('Headline')).toHaveTextContent(new RegExp(`^Headline${escapeRegExp(text('shell.value.notSet'))}$`))
    expect(screen.getByText('Headline', { selector: 'dt' })).toHaveStyle({ fontWeight: '500' })
    expect(within(fieldItem('Headline')).getByText(text('shell.value.notSet'))).toHaveStyle({ fontStyle: 'italic' })
    expect(fieldItem('priority')).toHaveTextContent(new RegExp(`^priority${escapeRegExp(text('shell.value.notSet'))}$`))
    expect(fieldItem('Section')).toHaveTextContent(new RegExp(`^Section${escapeRegExp(text('shell.value.notSet'))}$`))
    expect(fieldItem('Closed')).toHaveTextContent(text('shell.table.yes'))
  })

  it('shows labels and values at body size, with values in the text colour', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail()

    expect(await screen.findByText('Headline')).toBeInTheDocument()
    const label = screen.getByText('Headline', { selector: 'dt' })
    expect(label).toHaveStyle({ fontSize: '14px', lineHeight: '22px' })
    const value = fieldItem('Headline').querySelector('dd')!
    expect(value).toHaveTextContent('Buy paper')
    expect(value).toHaveStyle({ fontSize: '14px', lineHeight: '22px' })
  })

  it('shows the rows of a child collection in a read-only table', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail()

    expect(await screen.findByTestId('cell-lines-0-description')).toHaveTextContent('Pens')
    expect(screen.getByTestId('cell-lines-0-quantity')).toHaveTextContent('2')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.form.addRow') })).toBeNull()
  })

  it('shows the labels of a references field in order, and the id where a label is missing', async () => {
    const widget: EntityWidgetMetadata = {
      ...noteWidget,
      entity: {
        ...noteWidget.entity,
        fields: [
          field('title', 'text', 'note.title'),
          {
            ...field('software', 'references', 'note.software'),
            target: {
              entity: 'Software',
              displayField: 'name',
              recordsPath: '/api/apps/E2eApp/entities/Software/records',
            },
          },
        ],
      },
    }
    stubFetch({
      status: 200,
      body: `{"id":"${noteId}","version":1,"values":{"title":"Laptop","software":["id-word","id-excel","id-visio"]},"labels":{"software":["Word",null,"Visio"]}}`,
    })

    renderDetail(widget)

    const labels = await screen.findByTestId('detail-references-software')
    expect(fieldItem('Software')).toContainElement(labels)
    expect(labels).toHaveTextContent(/^Word, id-excel, Visio$/)
  })

  it('shows Not set for an empty references field', async () => {
    const widget: EntityWidgetMetadata = {
      ...noteWidget,
      entity: {
        ...noteWidget.entity,
        fields: [
          {
            ...field('software', 'references', 'note.software'),
            target: {
              entity: 'Software',
              displayField: 'name',
              recordsPath: '/api/apps/E2eApp/entities/Software/records',
            },
          },
        ],
      },
    }
    stubFetch({ status: 200, body: `{"id":"${noteId}","version":1,"values":{"software":[]},"labels":{}}` })

    renderDetail(widget)

    expect(await screen.findByText('Software', { selector: 'dt' })).toBeInTheDocument()
    expect(fieldItem('Software')).toHaveTextContent(new RegExp(`^Software${escapeRegExp(text('shell.value.notSet'))}$`))
    expect(screen.queryByTestId('detail-references-software')).toBeNull()
  })

  it('shows a reference as a link to its record page that passes where it came from', async () => {
    stubFetch({ status: 200, body: noteJson('Laptop') })

    renderDetail(noteWidget, null, { Category: '/e2e/categories' })

    const link = await screen.findByRole('link', { name: 'Office' })
    expect(link).toHaveAttribute('href', `/e2e/categories/${categoryId}`)
    await userEvent.click(link)
    expect(screen.getByTestId('location')).toHaveTextContent(`/e2e/categories/${categoryId}`)
    expect(screen.getByTestId('from')).toHaveTextContent(`/e2e/notedetail?note=${noteId}`)
  })

  it('shows a reference as plain text when its entity has no record page or its label is missing', async () => {
    stubFetch(
      { status: 200, body: noteJson('Laptop') },
      {
        status: 200,
        body: `{"id":"${noteId}","version":1,"values":{"title":"Laptop","category":"${categoryId}"},"labels":{}}`,
      },
    )

    const { unmount } = renderDetail(noteWidget, null, { Software: '/e2e/software' })
    expect(await screen.findByText('Office')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Office' })).toBeNull()
    unmount()

    renderDetail(noteWidget, null, { Category: '/e2e/categories' })
    expect(await screen.findByText(categoryId)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: categoryId })).toBeNull()
  })

  it('shows each entry of a references field as a link with no tag round it, and the id as text where a label is missing', async () => {
    const widget: EntityWidgetMetadata = {
      ...noteWidget,
      entity: {
        ...noteWidget.entity,
        fields: [
          {
            ...field('software', 'references', 'note.software'),
            target: {
              entity: 'Software',
              displayField: 'name',
              recordsPath: '/api/apps/E2eApp/entities/Software/records',
            },
          },
        ],
      },
    }
    const body = `{"id":"${noteId}","version":1,"values":{"software":["id-word","id-excel"]},"labels":{"software":["Word",null]}}`
    stubFetch({ status: 200, body }, { status: 200, body })

    const { unmount } = renderDetail(widget, null, { Software: '/e2e/software' })

    const word = await screen.findByRole('link', { name: 'Word' })
    expect(word).toHaveAttribute('href', '/e2e/software/id-word')
    expect(tagOf(word)).toBeNull()
    const labels = screen.getByTestId('detail-references-software')
    expect(labels.textContent).toBe('Word, id-excel')
    expect(within(labels).getByRole('link', { name: 'Word' })).toBe(word)
    expect(tagOf(labels)).toBeNull()
    expect(screen.queryByRole('link', { name: 'id-excel' })).toBeNull()
    unmount()

    renderDetail(widget)
    expect(await screen.findByTestId('detail-references-software')).toHaveTextContent(/^Word, id-excel$/)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('shows the label of a reference in a child row instead of its id', async () => {
    const lines = noteWidget.entity.fields.find((candidate) => candidate.name === 'lines')!
    const widget: EntityWidgetMetadata = {
      ...noteWidget,
      entity: {
        ...noteWidget.entity,
        fields: [
          {
            ...lines,
            fields: [
              ...lines.fields!,
              {
                ...field('product', 'reference', null),
                target: {
                  entity: 'Product',
                  displayField: 'name',
                  recordsPath: '/api/apps/E2eApp/entities/Product/records',
                },
              },
            ],
          },
        ],
      },
    }
    const body = `{"id":"${noteId}","version":1,"values":{"lines":[{"description":"Pens","quantity":2,"product":"${categoryId}"},{"description":"Ink","quantity":1,"product":null}]},"labels":{"lines":[{"product":"Desk"},{}]}}`
    stubFetch({ status: 200, body })

    renderDetail(widget)

    expect(await screen.findByTestId('cell-lines-0-product')).toHaveTextContent('Desk')
    expect(screen.getByTestId('cell-lines-1-product')).toHaveTextContent('—')
  })

  it('heads the page with the record name and the entity label under it, when the page names it', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderTitled({ ...noteWidget, entity: { ...noteWidget.entity, displayField: 'title' } }, true)

    const heading = screen.getByTestId('page-heading')
    expect(await within(heading).findByRole('heading', { level: 1, name: 'Buy paper' })).toBeInTheDocument()
    expect(within(heading).getByText('Memo')).toHaveStyle({ color: designTokensFor('light').colour.textMuted })
  })

  it("keeps the page's title when the page does not name it, or on a designer's canvas", async () => {
    const named = { ...noteWidget, entity: { ...noteWidget.entity, displayField: 'title' } }
    stubFetch({ status: 200, body: noteJson('Buy paper') })
    const { unmount } = renderTitled(named, false)
    expect(await screen.findByText('Buy paper')).toBeInTheDocument()
    expect(screen.getByTestId('page-heading')).toHaveTextContent(/^Note page$/)
    unmount()

    stubFetch({ status: 200, body: noteJson('Buy paper') })
    renderTitled(named, true, true)
    expect(await screen.findByText('Buy paper')).toBeInTheDocument()
    expect(screen.getByTestId('page-heading')).toHaveTextContent(/^Note page$/)
  })

  it('shows the missing-record line with a link to its list when the record API answers 404', async () => {
    stubFetch({ status: 404, body: '{}' })

    renderDetail(noteWidget, { labelKey: 'notes.nav', to: '/e2e' })

    expect(await screen.findByTestId('record-not-found')).toHaveTextContent(
      `${text('shell.record.notFound')} ${text('shell.record.goToList', { page: 'Notes' })}`,
    )
    expect(screen.getByRole('link', { name: text('shell.record.goToList', { page: 'Notes' }) })).toHaveAttribute(
      'href',
      '/e2e',
    )
    expect(screen.queryByTestId('detail')).toBeNull()
    expect(screen.queryByTestId('not-found')).toBeNull()
  })

  it('shows no record action when the record API answers 404', async () => {
    stubFetch({ status: 404, body: '{}' })

    renderDetail({ ...noteWidget, actions: [closeAction, openAction] }, { labelKey: 'notes.nav', to: '/e2e' })

    await screen.findByTestId('record-not-found')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows a load error when the record cannot be loaded', async () => {
    stubFetch({ status: 500, body: '{}' })

    renderDetail()

    expect(await screen.findByTestId('detail-load-error')).toHaveTextContent(text('shell.form.loadFailed'))
  })

  it('is busy while it loads', () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail()

    expect(screen.getByTestId('detail')).toHaveAttribute('aria-busy', 'true')
  })

  it('shows no buttons when the widget lists no actions', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })

    renderDetail()

    await screen.findByText('Headline')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('starts the process once without a save, shows the success message and loads the record again', async () => {
    const requests = stubFetch(
      { status: 200, body: noteJson('Buy paper') },
      { status: 201, body: instanceJson },
      { status: 200, body: noteJson('Closed by the process', 2) },
    )
    renderDetail({ ...noteWidget, actions: [closeAction] })

    await userEvent.click(await screen.findByRole('button', { name: 'Close note' }))

    expect(await screen.findByTestId('detail-started')).toHaveTextContent(text('shell.form.processStarted'))
    expect(await screen.findByText('Closed by the process')).toBeInTheDocument()
    expect(requests()).toEqual([
      { url: `${recordsPath}/${noteId}`, method: 'GET', body: undefined },
      { url: instancesPath, method: 'POST', body: `{"subjectId":"${noteId}","via":"noteClose.action"}` },
      { url: `${recordsPath}/${noteId}`, method: 'GET', body: undefined },
    ])
  })

  it('shows a failed start condition as its text, and a running process and other failures as platform texts', async () => {
    stubFetch(
      { status: 200, body: noteJson('Buy paper') },
      { status: 422, body: '{"errors":{"":["noteClose.cannotClose"]}}' },
      { status: 409, body: '{}' },
      { status: 500, body: '{}' },
    )
    renderDetail({ ...noteWidget, actions: [closeAction] })
    const button = await screen.findByRole('button', { name: 'Close note' })

    await userEvent.click(button)
    expect(await screen.findByText('Only an open note can be closed.')).toBeInTheDocument()
    await userEvent.click(button)
    expect(await screen.findByText(text('shell.form.processRunning'))).toBeInTheDocument()
    await userEvent.click(button)
    expect(await screen.findByText(text('shell.form.startFailed'))).toBeInTheDocument()
    expect(screen.queryByTestId('detail-started')).toBeNull()
  })

  it('opens the target of a navigate button with the record values, and keeps the detail address for going back', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })
    renderDetail({ ...noteWidget, actions: [openAction] })

    await userEvent.click(await screen.findByRole('button', { name: 'Open notes' }))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(`/e2e/notes?note=${noteId}&title=Buy+paper`),
    )
    expect(screen.getByTestId('from')).toHaveTextContent(`/e2e/notedetail?note=${noteId}`)
  })

  it('hides a navigate button whose expression the SPA cannot work out', async () => {
    stubFetch({ status: 200, body: noteJson('Buy paper') })
    renderDetail({ ...noteWidget, actions: [{ ...openAction, parameters: { title: 'concat(title, done)' } }] })

    await screen.findByText('Headline')
    expect(screen.queryByRole('button', { name: 'Open notes' })).toBeNull()
  })

  it('shows one message and stays on the detail when a read along a path is refused', async () => {
    const categoryPath = '/api/apps/E2eApp/entities/Category/records'
    const requests = stubFetch({ status: 200, body: noteJson('Buy paper') }, { status: 403, body: '{}' })
    renderDetail({
      ...noteWidget,
      actions: [{ ...openAction, parameters: { name: 'category.name' }, paths: { category: categoryPath } }],
    })

    await userEvent.click(await screen.findByRole('button', { name: 'Open notes' }))

    expect(await screen.findByTestId('detail-error')).toHaveTextContent(text('shell.navigate.failed'))
    expect(screen.getByTestId('location')).toHaveTextContent(`/e2e/notedetail?note=${noteId}`)
    expect(requests().map((request) => request.url)).toEqual([
      `${recordsPath}/${noteId}`,
      `${categoryPath}/${categoryId}`,
    ])
  })
})
