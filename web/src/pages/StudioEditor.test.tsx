import { forEachDiagnostic, type Diagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import purchaseRequestApproval from '../../../samples/apps/purchase-requests/processes/purchase-request-approval.json'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { TextProvider } from '../platform/TextProvider'
import { languageName, type StudioNames, type StudioResourceItem } from '../platform/studio'
import { colourTokens } from '../platform/designTokens'
import { setAt } from '../platform/jsonPatch'
import { StudioNamesContext } from '../platform/studioNames'
import { ThemeModeProvider } from '../platform/theme'
import { ShellAsideHost } from '../test/shellAsideHost'
import { loadKindSchema } from '../platform/studioSchemas'
import { chooseOption, chooseRowAction, selectRoot } from '../test/antd'
import {
  addEntityField,
  entityFieldAction,
  entityFieldButton,
  entityFieldNames,
  doneEntityField,
  openEntityField,
} from '../test/entityFields'
import { editJson, jsonText, jsonView } from '../test/jsonView'
import { text, textPattern } from '../test/texts'
import { buildProcessGraph } from './processGraph'
import { StudioEditor } from './StudioEditor'
import { withAntdStyles } from '../test/antdStyles'
import { NoticeProvider } from '../platform/NoticeProvider'

// The pointer of each expression editor that draws, in order. The test that counts draws reads it.
const draws = vi.hoisted(() => [] as string[])

vi.mock('./ProcessFields', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ProcessFields')>()
  const { Profiler } = await import('react')
  // A plain function, not a memo, so a draw of its parent always draws it and a skipped parent never does.
  return {
    ...actual,
    Expression: (props: ComponentProps<typeof actual.Expression>) => (
      <Profiler id={props.pointer} onRender={(id) => draws.push(id)}>
        <actual.Expression {...props} />
      </Profiler>
    ),
  }
})

const folder = '/api/studio/apps/Shop'
const seedId = '46e28f6b-ce3b-4a17-829e-92fb3a5930ad'
const entityId = 'ebe6bc20-4772-4d6c-839b-65d426ebeeca'

const resources: StudioResourceItem[] = [
  { id: seedId, kind: 'seed', name: 'Orders', file: 'seeds/orders.json', version: 's1', usedBy: 0 },
  { id: entityId, kind: 'entity', name: 'Order', file: 'entities/order.json', version: 'e1', usedBy: 1 },
]

const entityContent = {
  id: entityId,
  kind: 'entity',
  name: 'Order',
  formatVersion: 1,
  fields: [
    { name: 'code', type: 'text', required: true, maxLength: 20 },
    { name: 'size', type: 'integer' },
    { name: 'active', type: 'boolean' },
    { name: 'lines', type: 'child-collection', target: 'OrderLine' },
  ],
}

function seedContent(entity: string, records: unknown[]) {
  return { id: seedId, kind: 'seed', name: 'Orders', formatVersion: 1, entity, sync: true, records }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stub(seed: unknown, patch: () => Response = () => json({ version: 's2', diagnostics: [] })) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === `${folder}/resources/${seedId}` && init?.method === 'PATCH') {
      return patch()
    }
    if (input === `${folder}/resources/${seedId}`) {
      return json({ ...resources[0], content: seed })
    }
    if (input === `${folder}/resources/${entityId}`) {
      return json({ ...resources[1], content: entityContent })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderEditor(inset?: number) {
  const editor = (
    <StudioEditor
      application="Shop"
      item={resources[0]}
      resources={resources}
      path={null}
      diagnosticPaths={[]}
      addressOf={() => ''}
      onSaved={vi.fn()}
      onTextsWritten={vi.fn()}
      onDeleted={vi.fn()}
    />
  )
  render(
    <MemoryRouter>
      <NoticeProvider>
        <ThemeModeProvider>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <ShellAsideHost>
              {inset === undefined ? (
                editor
              ) : (
                <ContentInsetContext.Provider value={inset}>{editor}</ContentInsetContext.Provider>
              )}
            </ShellAsideHost>
          </TextProvider>
        </ThemeModeProvider>
      </NoticeProvider>
    </MemoryRouter>,
  )
}

async function openFormTab() {
  await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.form') }))
}

/** A part of a Studio page: a region named by its heading, with the block inside and a rule right before it. */
async function expectPart(name: string, testName: string, block: string) {
  const part = await screen.findByRole('region', { name })
  expect(part).toHaveAttribute('data-testid', `studio-section-${testName}`)
  expect(within(part).getByTestId(block)).toBeInTheDocument()
  expect(part.previousElementSibling).toHaveAttribute('role', 'separator')
}

// The schema is a chunk of its own. Loading it here keeps the first test from racing its first lookup.
beforeAll(() =>
  Promise.all([
    loadKindSchema('seed'),
    loadKindSchema('connector'),
    loadKindSchema('endpoint'),
    loadKindSchema('text'),
    loadKindSchema('page'),
    loadKindSchema('entity'),
    loadKindSchema('form'),
    loadKindSchema('site'),
    import('./StudioFormDesign'),
  ]),
)

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('StudioEditor for a seed', () => {
  it('shows no process graph', async () => {
    stub(seedContent('order', []))
    renderEditor()

    await screen.findByTestId('studio-editor')
    expect(screen.queryByTestId('studio-process-graph')).not.toBeInTheDocument()
  })

  const patchCalls = (fetchMock: ReturnType<typeof stub>) =>
    fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')

  it('keeps Save on while an integer cell holds a wrong value, and a click focuses that cell and sends nothing', async () => {
    const fetchMock = stub(seedContent('order', [{ id: 'a', values: { code: 'X1', size: 3 } }]))
    renderEditor()
    const size = await screen.findByRole('textbox', { name: 'size' })
    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()

    await userEvent.clear(size)
    await userEvent.type(size, 'abc')
    expect(size).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await waitFor(() => expect(size).toHaveFocus())
    expect(patchCalls(fetchMock)).toHaveLength(0)

    await userEvent.clear(size)
    await userEvent.type(size, '12')
    expect(size).toHaveAttribute('aria-invalid', 'false')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await screen.findByTestId('studio-saved')
    expect(patchCalls(fetchMock)).toHaveLength(1)
  })

  it('focuses the first wrong cell of the form when a click on Save finds a wrong seed value on the JSON tab', async () => {
    const fetchMock = stub(seedContent('Order', [{ id: 'a', values: { code: 'X1', size: 3 } }]))
    renderEditor()
    await screen.findByRole('textbox', { name: 'size' })
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    await editJson(JSON.stringify(seedContent('Order', [{ id: 'a', values: { code: 5, size: 3 } }])))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'code' })).toHaveFocus())
    expect(patchCalls(fetchMock)).toHaveLength(0)
  })

  it('keeps Save on for a loaded string "5" in an integer field, also for a change made elsewhere', async () => {
    const fetchMock = stub(seedContent('Order', [{ id: 'a', values: { code: 'X1', size: '5' } }]))
    renderEditor()
    const code = await screen.findByRole('textbox', { name: 'code' })

    await userEvent.type(code, '2')

    const size = screen.getByRole('textbox', { name: 'size' })
    expect(size).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await waitFor(() => expect(size).toHaveFocus())
    expect(patchCalls(fetchMock)).toHaveLength(0)
  })

  it('keeps Save on for a wrong value typed in the JSON view, and a click shows the cell in the form', async () => {
    const fetchMock = stub(seedContent('Order', [{ id: 'a', values: { code: 'X1' } }]))
    renderEditor()
    await screen.findByRole('textbox', { name: 'code' })

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    const edited = JSON.stringify(seedContent('Order', [{ id: 'a', values: { code: 5 } }]))
    await editJson(edited)

    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'code' })).toHaveFocus())
    expect(patchCalls(fetchMock)).toHaveLength(0)
  })

  it('keeps Save on for a new row until its required cell is filled, and a click focuses that cell', async () => {
    const fetchMock = stub(seedContent('Order', []))
    renderEditor()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.seed.addRecord') }))
    const save = screen.getByRole('button', { name: text('shell.studio.save') })
    expect(save).toBeEnabled()
    await userEvent.click(save)
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'code' })).toHaveFocus())
    expect(patchCalls(fetchMock)).toHaveLength(0)

    await userEvent.type(screen.getByRole('textbox', { name: 'code' }), 'N1')
    expect(save).toBeEnabled()
    expect(
      within(screen.getByTestId('studio-field-/records/0/values/code')).queryByTestId('studio-seed-problem'),
    ).toBeNull()
  })

  it('counts a new row with an empty required cell on the save bar, and a click focuses that cell', async () => {
    stub(seedContent('Order', []))
    renderEditor()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.seed.addRecord') }))
    const bar = screen.getByTestId('studio-save-bar')
    await userEvent.click(within(bar).getByRole('button', { name: text('shell.studio.jsonView.problem') }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'code' })).toHaveFocus())

    await userEvent.click(within(bar).getByRole('button', { name: text('shell.studio.discard') }))
    await waitFor(() =>
      expect(
        within(screen.getByTestId('studio-save-bar')).queryByRole('button', {
          name: text('shell.studio.jsonView.problem'),
        }),
      ).not.toBeInTheDocument(),
    )
  })

  it('saves a patch that keeps a child collection and an unknown key of the record', async () => {
    const original = { code: 'X1', size: 3, lines: [{ item: 'pen' }], note: 'kept' }
    const fetchMock = stub(seedContent('Order', [{ id: 'a', values: original }]))
    renderEditor()
    const size = await screen.findByRole('textbox', { name: 'size' })

    await userEvent.clear(size)
    await userEvent.type(size, '4')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(JSON.parse(patches[0][1]!.body as string)).toEqual([
      { op: 'replace', path: '/records/0/values/size', value: 4 },
    ])
  })

  it('shows the quota title when a save is refused past the storage quota', async () => {
    stub(
      seedContent('Order', [{ id: 'a', values: { code: 'X1', size: 3 } }]),
      () =>
        new Response(
          JSON.stringify({
            title: 'This tenant has reached its storage quota.',
            status: 403,
            reason: 'quota-exceeded',
            quota: 'storage',
          }),
          { status: 403 },
        ),
    )
    renderEditor()
    const size = await screen.findByRole('textbox', { name: 'size' })

    await userEvent.clear(size)
    await userEvent.type(size, '4')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    expect(await screen.findByTestId('studio-save-error')).toHaveTextContent(
      'This tenant has reached its storage quota.',
    )
  })

  it('keeps a child collection and an unknown key when a record is added', async () => {
    const original = { id: 'a', values: { code: 'X1', lines: [{ item: 'pen' }], note: 'kept' } }
    const fetchMock = stub(seedContent('Order', [original]))
    renderEditor()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.seed.addRecord') }))
    await userEvent.type(screen.getAllByRole('textbox', { name: 'code' })[1], 'N1')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const [, init] = fetchMock.mock.calls.find(([, call]) => call?.method === 'PATCH')!
    const [operation] = JSON.parse(init!.body as string) as { op: string; path: string; value: unknown[] }[]
    expect(operation.path).toBe('/records')
    expect(operation.value[0]).toEqual(original)
    expect(operation.value[1]).toMatchObject({ values: { code: 'N1' } })
  })

  it('keeps an explicit false that the file did not have', async () => {
    const fetchMock = stub(seedContent('Order', [{ id: 'a', values: { code: 'X1' } }]))
    renderEditor()

    await userEvent.click(await screen.findByRole('combobox', { name: 'active' }))
    await userEvent.click(await screen.findByTitle('false'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const [, init] = fetchMock.mock.calls.find(([, call]) => call?.method === 'PATCH')!
    expect(JSON.parse(init!.body as string)).toEqual([{ op: 'add', path: '/records/0/values/active', value: false }])
  })

  it('falls back to the generic form when the entity is not in the folder', async () => {
    stub(seedContent('Missing', [{ id: 'a', values: { code: 'X1' } }]))
    renderEditor()

    expect(await screen.findByTestId('studio-field-/entity')).toBeInTheDocument()
    expect(within(screen.getByTestId('studio-field-/entity')).getByRole('textbox')).toHaveValue('Missing')
    await waitFor(() => expect(screen.queryByTestId('studio-seed-grid')).not.toBeInTheDocument())
  })

  it('draws the records as a part headed Records, with a rule before it', async () => {
    stub(seedContent('order', [{ id: 'a', values: { code: 'X1' } }]))
    renderEditor()

    await expectPart(text('shell.studio.field.seed.records'), 'records', 'studio-field-/records')
  })

  it('draws its tab row with the workspace look, reaching the page inset', async () => {
    stub(seedContent('order', []))
    renderEditor(16)

    const tabBar = (await screen.findByRole('tab', { name: text('shell.studio.form') })).closest('[role="tablist"]')
    expect(tabBar).toHaveStyle({
      height: '40px',
      borderBottom: `1px solid ${colourTokens.borderSubtle.light}`,
      paddingLeft: '16px',
      paddingRight: '16px',
      marginLeft: '-16px',
      marginRight: '-16px',
      marginTop: '-12px',
      marginBottom: '16px',
    })
  })
})

describe('StudioEditor for a scenario', () => {
  const scenarioId = '6f0c1c3e-2a4b-4d7e-9c1f-5b8a7d6e4f21'
  const scenarioItem: StudioResourceItem = {
    id: scenarioId,
    kind: 'scenario',
    name: 'Approve',
    file: 'scenarios/approve.json',
    version: 'c1',
    usedBy: 0,
  }

  it('shows the typed editor and saves an edited step as one operation', async () => {
    const content = {
      id: scenarioId,
      kind: 'scenario',
      name: 'Approve',
      formatVersion: 1,
      users: { author: [] },
      steps: [{ type: 'advanceTime', by: 'PT1H' }],
    }
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === `${folder}/resources/${scenarioId}` && init?.method === 'PATCH') {
        return json({ version: 'c2', diagnostics: [] })
      }
      if (input === `${folder}/resources/${scenarioId}`) {
        return json({ ...scenarioItem, content })
      }
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter>
        <NoticeProvider>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <StudioEditor
              application="Shop"
              item={scenarioItem}
              resources={[scenarioItem]}
              path={null}
              diagnosticPaths={[]}
              addressOf={() => ''}
              onSaved={vi.fn()}
              onTextsWritten={vi.fn()}
              onDeleted={vi.fn()}
            />
          </TextProvider>
        </NoticeProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByTestId('studio-scenario-step')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: text('shell.studio.field.scenario.steps.by') }), '0')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const [, init] = fetchMock.mock.calls.find(([, call]) => call?.method === 'PATCH')!
    expect(JSON.parse(init!.body as string)).toEqual([{ op: 'replace', path: '/steps/0/by', value: 'PT1H0' }])
  })
})

const connectorId = '409bc638-0aec-4084-ada2-e3baed50057d'
const endpointId = 'bc241668-fe85-45a4-b7cf-d36da8d56b71'

const connectorItem: StudioResourceItem = {
  id: connectorId,
  kind: 'connector',
  name: 'PurchasingSystem',
  file: 'connectors/purchasing-system.json',
  version: 'c1',
  usedBy: 0,
}

const endpointItem: StudioResourceItem = {
  id: endpointId,
  kind: 'endpoint',
  name: 'SubmitPurchaseRequest',
  file: 'endpoints/submit-purchase-request.json',
  version: 'p1',
  usedBy: 0,
}

const connectorContent = {
  id: connectorId,
  kind: 'connector',
  name: 'PurchasingSystem',
  formatVersion: 1,
  baseUrl: { binding: 'PurchasingSystemUrl' },
  auth: { type: 'bearer', token: { binding: 'PurchasingSystemToken' } },
  timeout: 'PT30S',
  idempotency: 'Idempotency-Key',
  operations: [
    {
      name: 'createPurchaseOrder',
      method: 'POST',
      path: '/purchase-orders',
      input: [{ name: 'requestNumber', type: 'text', required: true }],
      output: [{ name: 'orderNumber', type: 'text', required: true }],
      lookup: 'findPurchaseOrder',
    },
    {
      name: 'findPurchaseOrder',
      method: 'GET',
      path: '/purchase-orders/by-key/{idempotencyKey}',
      input: [],
      output: [{ name: 'orderNumber', type: 'text', required: true }],
    },
  ],
}

const endpointContent = {
  id: endpointId,
  kind: 'endpoint',
  name: 'SubmitPurchaseRequest',
  formatVersion: 1,
  entity: 'PurchaseRequest',
  process: 'PurchaseRequestApproval',
  input: [{ name: 'title', type: 'text', required: true }],
  values: { title: 'title', status: "'draft'" },
}

const namesWithEntity = {
  locales: [],
  dataSources: [],
  processes: [],
  rules: [],
  connectors: [],
  events: [],
  roles: [],
  sequences: [],
  forms: [],
  pages: [],
  texts: [],
  entities: [
    {
      id: 'e',
      name: 'PurchaseRequest',
      module: null,
      fields: ['title', 'status', 'department'].map((name) => ({ name, type: 'text', target: null, values: null })),
    },
  ],
} as unknown as StudioNames

/** A fetch stub that serves one resource and answers its PATCH, so the test can read what was sent. */
function stubResource(item: StudioResourceItem, content: unknown) {
  const url = `${folder}/resources/${item.id}`
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === url && init?.method === 'PATCH') {
      return json({ version: 'next', diagnostics: [] })
    }
    if (input === `${folder}/changes` && init?.method === 'POST') {
      return json({
        items: [
          { id: item.id, version: 'next' },
          { id: 'created', version: 'created-version' },
        ],
        diagnostics: [],
      })
    }
    if (input.startsWith(`${folder}/texts/`) && init?.method === 'PUT') {
      return json({ resources: [], diagnostics: [] })
    }
    if (input === url) {
      return json({ ...item, content })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, url }
}

/** The search of the address, as the test reads it. */
function AddressSearch() {
  return <output data-testid="address">{useLocation().search}</output>
}

/** The Label box of the New field panel, once the names have loaded and the box is on. */
async function newFieldLabelBox(): Promise<HTMLElement> {
  const panel = await addEntityField()
  return within(await within(panel).findByTestId(/^studio-field-\/fields\/\d+\/label$/)).findByRole('textbox', {
    name: languageName('en', 'en'),
  })
}

function renderResource(
  item: StudioResourceItem,
  names?: StudioNames,
  onTextsWritten = vi.fn(),
  path: string | null = null,
  diagnosticPaths: readonly string[] = [],
) {
  const editor = (current: string | null) => (
    <MemoryRouter>
      {/* Without motion a closed notice leaves the document at once, as jsdom runs no animations. */}
      <ConfigProvider theme={{ token: { motion: false } }}>
        <NoticeProvider>
          <ThemeModeProvider>
            <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
              <StudioNamesContext.Provider value={names}>
                <ShellAsideHost>
                  <StudioEditor
                    application="Shop"
                    item={item}
                    resources={[item]}
                    path={current}
                    diagnosticPaths={diagnosticPaths}
                    addressOf={() => ''}
                    onSaved={vi.fn()}
                    onTextsWritten={onTextsWritten}
                    onDeleted={vi.fn()}
                  />
                </ShellAsideHost>
              </StudioNamesContext.Provider>
            </TextProvider>
          </ThemeModeProvider>
        </NoticeProvider>
      </ConfigProvider>
    </MemoryRouter>
  )
  const { rerender } = render(editor(path))
  return { setPath: (next: string) => rerender(editor(next)) }
}

type PatchOperation = { op: string; path: string; value?: unknown }

type SentChanges = { changes: ({ create: Record<string, unknown> } | { id: string; patch: PatchOperation[] })[] }

function sentChanges(fetchMock: ReturnType<typeof vi.fn>): SentChanges {
  const [, init] = fetchMock.mock.calls.find(
    ([input, call]) => input === `${folder}/changes` && call?.method === 'POST',
  )!
  return JSON.parse(init!.body as string) as SentChanges
}

/** The requests of a method that change the application. The expression editor's check and scope routes only read. */
function requests(fetchMock: ReturnType<typeof vi.fn>, method: string): number {
  return fetchMock.mock.calls.filter(
    ([input, call]) => call?.method === method && !String(input).includes('/expressions/'),
  ).length
}

function sentPatch(fetchMock: ReturnType<typeof vi.fn>): PatchOperation[] {
  const [, init] = fetchMock.mock.calls.find(([, call]) => call?.method === 'PATCH')!
  return JSON.parse(init!.body as string) as PatchOperation[]
}

const siteId = '3a5c1f0e-6b7d-4e21-9c84-2f1d0a9b7c11'

const siteItem: StudioResourceItem = {
  id: siteId,
  kind: 'site',
  name: 'Purchasing',
  file: 'sites/purchasing.json',
  version: 'si1',
  usedBy: 0,
}

const siteContent = {
  id: siteId,
  kind: 'site',
  name: 'Purchasing',
  formatVersion: 1,
  path: 'purchasing',
  title: { textKey: 'site.title' },
  locales: { default: 'en', fallback: 'en', available: ['en'] },
  navigation: [{ page: 'PurchaseRequests', label: { textKey: 'nav.purchaseRequests' } }],
}

const siteNames = {
  ...namesWithEntity,
  locales: ['en', 'vi'],
  texts: [{ key: 'nav.purchaseRequests', texts: { en: 'Purchase requests', vi: 'Yêu cầu mua' }, usedBy: 1 }],
} as unknown as StudioNames

async function openNavigationEntry() {
  await userEvent.click(await screen.findByRole('link', { name: 'PurchaseRequests' }))
  return screen.findByRole('complementary', {
    name: text('shell.studio.list.editTitle', { name: text('shell.studio.item.site.navigation') }),
  })
}

describe('StudioEditor for a site', () => {
  it('offers the icons of the list for a navigation entry and saves the chosen one', async () => {
    const { fetchMock } = stubResource(siteItem, siteContent)
    renderResource(siteItem)

    const dialog = await openNavigationEntry()
    await chooseOption('tasks', within(dialog).getByTestId('studio-field-/navigation/0/icon'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.sidePanel.done') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([{ op: 'add', path: '/navigation/0/icon', value: 'tasks' }])
  })

  it('undoes Done of a navigation entry, with the texts of its label, as one step', async () => {
    stubResource(siteItem, siteContent)
    renderResource(siteItem, siteNames)

    const dialog = await openNavigationEntry()
    await chooseOption('tasks', within(dialog).getByTestId('studio-field-/navigation/0/icon'))
    const en = within(dialog).getByRole('textbox', { name: languageName('en', 'en') })
    await userEvent.clear(en)
    await userEvent.type(en, 'Requests')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.sidePanel.done') }))

    const list = screen.getByTestId('studio-field-/navigation')
    expect(within(list).getByText('Requests')).toBeVisible()
    expect(within(list).getByText('tasks')).toBeVisible()
    expect(screen.getByTestId('studio-save-bar')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))

    expect(within(list).getByText('Purchase requests')).toBeVisible()
    expect(within(list).queryByText('Requests')).toBeNull()
    expect(within(list).queryByText('tasks')).toBeNull()
    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeDisabled()
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeDisabled()
    expect(screen.getByRole('button', { name: text('shell.studio.redo') })).toBeEnabled()
  })

  it('leaves the item and the texts of its label as they were on Cancel', async () => {
    const fetchMock = stubResource(siteItem, siteContent).fetchMock
    renderResource(siteItem, siteNames)

    const dialog = await openNavigationEntry()
    await userEvent.type(within(dialog).getByRole('textbox', { name: languageName('en', 'en') }), ' list')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.sidePanel.cancel') }))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.sidePanel.discard') }))

    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
    expect(requests(fetchMock, 'PUT')).toBe(0)
    const reopened = await openNavigationEntry()
    expect(within(reopened).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Purchase requests')
  })

  it('draws the sign-in providers as a part headed Sign-in providers, with a rule before it', async () => {
    stubResource(siteItem, siteContent)
    renderResource(siteItem, siteNames)

    await expectPart(text('shell.studio.site.signIn'), 'signIn', 'studio-field-/signIn')
  })
})

describe('StudioEditor for a connector', () => {
  it('shows the binding names and saves only names, reading only the resource route and the binding names', async () => {
    const { fetchMock, url } = stubResource(connectorItem, connectorContent)
    renderResource(connectorItem)

    const baseUrl = text('shell.studio.field.connector.baseUrl')
    const token = text('shell.studio.field.connector.auth.token')
    const urlBinding = await screen.findByRole('textbox', { name: baseUrl })
    expect(urlBinding).toHaveValue('PurchasingSystemUrl')
    expect(screen.getByRole('textbox', { name: token })).toHaveValue('PurchasingSystemToken')

    await userEvent.type(urlBinding, '2')
    await userEvent.type(screen.getByRole('textbox', { name: token }), '2')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const operations = sentPatch(fetchMock)
    expect(operations).toEqual([
      { op: 'replace', path: '/baseUrl/binding', value: 'PurchasingSystemUrl2' },
      { op: 'replace', path: '/auth/token/binding', value: 'PurchasingSystemToken2' },
    ])
    for (const operation of operations) {
      expect(operation.path).not.toMatch(/(Value|Kind)$/)
      const bound =
        typeof operation.value === 'string' ? operation.value : (operation.value as { binding?: unknown })?.binding
      expect(bound, operation.path).toBeDefined()
    }
    expect(new Set(fetchMock.mock.calls.map(([input]) => input))).toEqual(new Set([url, '/api/studio/bindings']))
  })

  it('keeps an unknown key of the file, of an operation and of the auth object', async () => {
    const content = {
      ...connectorContent,
      'x-extra': 1,
      auth: { ...connectorContent.auth, 'x-hint': 'keep' },
      operations: [{ ...connectorContent.operations[0], 'x-note': 'keep' }, connectorContent.operations[1]],
    }
    const { fetchMock } = stubResource(connectorItem, content)
    renderResource(connectorItem)

    const timeout = await screen.findByRole('textbox', { name: text('shell.studio.field.connector.timeout') })
    await userEvent.clear(timeout)
    await userEvent.type(timeout, 'PT10S')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.connector.addOperation') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const operations = sentPatch(fetchMock)
    expect(operations.map((operation) => operation.path).sort()).toEqual(['/operations', '/timeout'])
    const replaced = operations.find((operation) => operation.path === '/operations')!.value as Record<
      string,
      unknown
    >[]
    expect(replaced).toHaveLength(3)
    expect(replaced[0]['x-note']).toBe('keep')
    expect(replaced[2]).toEqual({ name: '', method: 'POST', path: '/' })
  })

  it('removes the keys the new auth type forbids in one patch', async () => {
    const { fetchMock } = stubResource(connectorItem, connectorContent)
    renderResource(connectorItem)

    await userEvent.click(await screen.findByRole('combobox', { name: text('shell.studio.field.connector.auth.type') }))
    await userEvent.click(await screen.findByTitle('header'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      { op: 'replace', path: '/auth/type', value: 'header' },
      { op: 'remove', path: '/auth/token' },
      { op: 'add', path: '/auth/name', value: '' },
      { op: 'add', path: '/auth/value', value: { binding: '' } },
    ])
  })
})

describe('StudioEditor for an endpoint', () => {
  it('edits a mapping row and keeps an unknown key, patching only that value', async () => {
    const { fetchMock } = stubResource(endpointItem, { ...endpointContent, 'x-extra': { keep: true } })
    renderResource(endpointItem, namesWithEntity)

    const row = await screen.findByTestId('studio-field-/values/title')
    let view: EditorView | null = null
    // The editor chunk loads after the row shows a read-only box.
    await waitFor(() => {
      view = EditorView.findFromDOM(
        within(row).getByRole('textbox', { name: text('shell.studio.endpoint.expression') }),
      )
      expect(view).not.toBeNull()
    })
    const editor = view as unknown as EditorView
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: 'trim(title)' } }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([{ op: 'replace', path: '/values/title', value: 'trim(title)' }])
  })

  it('shows the generic form for the rest of the endpoint and the mapping rows without a duplicate', async () => {
    stubResource(endpointItem, endpointContent)
    renderResource(endpointItem, namesWithEntity)

    expect(await screen.findByTestId('studio-field-/entity')).toBeInTheDocument()
    expect(screen.getAllByTestId('studio-field-/values')).toHaveLength(1)
    expect(screen.getByTestId('studio-field-/values/status')).toBeInTheDocument()
  })

  const namesWithEvent = {
    ...namesWithEntity,
    events: [
      {
        id: 'ev1',
        name: 'PaymentReceived',
        entity: 'PurchaseRequest',
        fields: [
          { name: 'amount', type: 'decimal' },
          { name: 'reference', type: 'text' },
          { name: 'note', type: 'text' },
        ],
      },
    ],
  } as unknown as StudioNames

  it('shows the event of an endpoint on the Form tab with no JSON view', async () => {
    stubResource(endpointItem, { ...endpointContent, event: { name: 'PaymentReceived', fields: { amount: 'amount' } } })
    renderResource(endpointItem, namesWithEvent)

    expect(await screen.findByTestId('studio-field-/entity')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-json-only')).toBeNull()
    expect(screen.getAllByTestId('studio-field-/event/name')).toHaveLength(1)
    expect(screen.getByTestId('studio-field-/event/fields/amount')).toBeInTheDocument()
  })

  it('picks an event, maps its fields and saves the event as one add', async () => {
    const { fetchMock } = stubResource(endpointItem, endpointContent)
    renderResource(endpointItem, namesWithEvent)

    await screen.findByTestId('studio-field-/entity')
    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.process.event') }))
    await chooseOption('PaymentReceived')
    await userEvent.click(
      screen.getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.endpoint.event.fields') }),
      }),
    )
    await chooseOption('amount')
    await userEvent.click(
      screen.getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.endpoint.event.fields') }),
      }),
    )
    await chooseOption('reference')
    await userEvent.click(
      within(screen.getByTestId('studio-field-/event/fields/amount')).getByRole('combobox', {
        name: text('shell.studio.process.eventField'),
      }),
    )
    await chooseOption('note')
    await userEvent.click(
      within(screen.getByTestId('studio-field-/event/fields/reference')).getByRole('button', {
        name: text('shell.studio.process.removeMapping'),
      }),
    )

    const row = screen.getByTestId('studio-field-/event/fields/note')
    let view: EditorView | null = null
    // The editor chunk loads after the row shows a read-only box.
    await waitFor(() => {
      view = EditorView.findFromDOM(within(row).getByRole('textbox', { name: text('shell.studio.process.expression') }))
      expect(view).not.toBeNull()
    })
    const editor = view as unknown as EditorView
    act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: 'trim(title)' } }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      { op: 'add', path: '/event', value: { name: 'PaymentReceived', fields: { note: 'trim(title)' } } },
    ])
  })

  it('draws the values and the event as parts headed Values and Event, each with a rule before it', async () => {
    stubResource(endpointItem, endpointContent)
    renderResource(endpointItem, namesWithEvent)

    await expectPart(text('shell.studio.field.endpoint.values'), 'values', 'studio-field-/values')
    await expectPart(text('shell.studio.field.endpoint.event'), 'event', 'studio-field-/event/name')
  })
})

const processId = purchaseRequestApproval.id

const processItem: StudioResourceItem = {
  id: processId,
  kind: 'process',
  name: 'PurchaseRequestApproval',
  file: 'processes/purchase-request-approval.json',
  version: 'r1',
  usedBy: 0,
}

/** The purchase request process with an unknown key on the operation `submit` and on the decision's first branch. */
const processContent = {
  ...purchaseRequestApproval,
  steps: purchaseRequestApproval.steps.map((step, index) => {
    if (index === 0) {
      return { ...step, 'x-note': 'keep' }
    }
    if (index === 2) {
      return {
        ...step,
        'x-note': 'keep',
        branches: [
          { name: 'branch1', when: 'totalAmount >= FinanceThreshold()', next: 'financeApproval', 'x-note': 'keep' },
          { name: 'branch2', when: 'totalAmount > 0', next: 'markApproved' },
        ],
      }
    }
    return step
  }),
}

/** The CodeMirror view of the expression editor that shows inside `field`. */
async function expressionView(field: HTMLElement): Promise<EditorView> {
  let view: EditorView | null = null
  // The editor chunk loads after the row shows a read-only box.
  await waitFor(() => {
    view = EditorView.findFromDOM(
      within(field).getByRole('textbox', { name: text('shell.studio.field.process.steps.branches.when') }),
    )
    expect(view).not.toBeNull()
  })
  return view as unknown as EditorView
}

function sentSteps(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown>[] {
  return sentPatch(fetchMock).find((operation) => operation.path === '/steps')!.value as Record<string, unknown>[]
}

describe('StudioEditor for a process', () => {
  it('edits a branch and the otherwise of a decision, keeping the unknown keys', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const when = await screen.findByTestId('studio-field-/steps/2/branches/0/when')
    const view = await expressionView(when)
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'totalAmount > 5' } }))
    await chooseOption('markRejected', screen.getByTestId('studio-field-/steps/2/branches/1/next'))
    await chooseOption('markRejected', screen.getByTestId('studio-field-/steps/2/otherwise'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      { op: 'replace', path: '/steps/2/branches/0/when', value: 'totalAmount > 5' },
      { op: 'replace', path: '/steps/2/branches/1/next', value: 'markRejected' },
      { op: 'replace', path: '/steps/2/otherwise', value: 'markRejected' },
    ])
  })

  it('adds a branch, keeping the unknown keys of the others', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const branches = await screen.findByTestId('studio-field-/steps/2/branches')
    await userEvent.click(within(branches).getByRole('button', { name: text('shell.studio.process.addBranch') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      {
        op: 'replace',
        path: '/steps/2/branches',
        value: [...processContent.steps[2].branches!, { name: 'branch3', when: '', next: '' }],
      },
    ])
  })

  it('removes a branch, keeping the unknown keys of the others', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const second = await screen.findByTestId('studio-field-/steps/2/branches/1')
    await chooseRowAction(second, text('shell.studio.process.removeBranch'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      { op: 'replace', path: '/steps/2/branches', value: [processContent.steps[2].branches![0]] },
    ])
  })

  it('renames the end step with a patch of only its name', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const name = within(await screen.findByTestId('studio-step-11')).getByRole('textbox', {
      name: text('shell.studio.field.process.steps.name'),
    })
    await userEvent.type(name, '2')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([{ op: 'replace', path: '/steps/11/name', value: 'done2' }])
  })

  it('adds a step of the chosen type with its required keys empty', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    await userEvent.click(await screen.findByRole('combobox', { name: text('shell.studio.process.addStep') }))
    await chooseOption('decision')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const steps = sentSteps(fetchMock)
    expect(steps).toHaveLength(13)
    expect(steps.slice(0, 12)).toEqual(processContent.steps)
    expect(steps[12]).toEqual({ name: '', type: 'decision', branches: [], otherwise: '' })
  })

  it('removes a step and leaves the transitions that name it', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const card = await screen.findByTestId('studio-step-4')
    expect(card).toHaveTextContent('markApproved')
    await chooseRowAction(screen.getByTestId('studio-step-actions-4'), text('shell.studio.delete'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const steps = sentSteps(fetchMock)
    expect(steps).toEqual(processContent.steps.filter((step) => step.name !== 'markApproved'))
    expect(steps[2].otherwise).toBe('markApproved')
    expect(sentPatch(fetchMock)).toHaveLength(1)
  })

  it('moves a step up and down in file order', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    await screen.findByTestId('studio-step-0')
    const first = screen.getByTestId('studio-step-actions-0')
    expect(within(first).getByRole('button', { name: text('shell.studio.process.moveUp') })).toBeDisabled()
    await userEvent.click(within(first).getByRole('button', { name: text('shell.studio.process.moveDown') }))
    const last = screen.getByTestId('studio-step-actions-11')
    expect(within(last).getByRole('button', { name: text('shell.studio.process.moveDown') })).toBeDisabled()
    await userEvent.click(within(last).getByRole('button', { name: text('shell.studio.process.moveUp') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    // Steps that swap places in an array of the same length are patched item by item, so apply the patch.
    let moved: unknown = processContent
    for (const operation of sentPatch(fetchMock)) {
      moved = setAt(moved, operation.path, operation.op === 'remove' ? undefined : operation.value)
    }
    const steps = (moved as typeof processContent).steps
    const [submit, managerApproval, ...rest] = processContent.steps
    const [markRejected, done] = [rest[rest.length - 2], rest[rest.length - 1]]
    expect(steps).toEqual([managerApproval, submit, ...rest.slice(0, -2), done, markRejected])
  })

  it.each(['/steps/1/outcomes/0/label/textKey', '/steps/1/label/textKey'])(
    'opens the form at the field for the path %s inside a task',
    async (path) => {
      stubResource(processItem, processContent)
      renderResource(processItem, undefined, vi.fn(), path)

      await screen.findByTestId('studio-step-1')
      await waitFor(() =>
        expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true'),
      )
    },
  )

  it('opens the form at the transition of an outcome for its path', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem, undefined, vi.fn(), '/steps/1/outcomes/0/next')

    await screen.findByTestId('studio-step-1')
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true'),
    )
  })

  it('changes a step type: forbidden keys go, required keys are added empty, the others stay', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const card = await screen.findByTestId('studio-step-0')
    await chooseOption('decision', within(card).getByTestId('studio-field-/steps/0/type'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      { op: 'replace', path: '/steps/0/type', value: 'decision' },
      { op: 'remove', path: '/steps/0/operation' },
      { op: 'remove', path: '/steps/0/set' },
      { op: 'remove', path: '/steps/0/next' },
      { op: 'add', path: '/steps/0/branches', value: [] },
      { op: 'add', path: '/steps/0/otherwise', value: '' },
    ])
  })

  it('changes a step to a task with its required keys empty and keeps the unknown key', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)
    await openFormTab()

    const card = await screen.findByTestId('studio-step-0')
    await chooseOption('task', within(card).getByTestId('studio-field-/steps/0/type'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const operations = sentPatch(fetchMock)
    expect(operations.map((operation) => operation.path)).toEqual([
      '/steps/0/type',
      '/steps/0/operation',
      '/steps/0/set',
      '/steps/0/next',
      '/steps/0/label',
      '/steps/0/assignee',
      '/steps/0/form',
      '/steps/0/outcomes',
    ])
    expect(operations.slice(4).map((operation) => operation.value)).toEqual([{ textKey: '' }, {}, '', []])
  })

  it('opens on the Design tab', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    expect(await screen.findByRole('tab', { name: text('shell.studio.design') })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'false')
  })

  it('shows a node for a step added in the JSON view, without saving it', async () => {
    const { fetchMock } = stubResource(processItem, processContent)
    renderResource(processItem)

    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.json') }))
    const withExtraStep = { ...processContent, steps: [...processContent.steps, { name: 'notify', type: 'end' }] }
    await editJson(JSON.stringify(withExtraStep, null, 2))
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.design') }))

    expect(await screen.findByTestId('studio-graph-node-12')).toHaveAccessibleName('notify, end')
    expect(requests(fetchMock, 'PATCH')).toBe(0)
  })

  it.each(['light', 'dark'] as const)(
    'reaches the edges and then the nodes with Tab and opens a step with Enter in %s mode',
    async (mode) => {
      localStorage.setItem('axis.themeMode', mode)
      stubResource(processItem, processContent)
      renderResource(processItem)
      await screen.findByTestId('studio-graph-node-0')
      expect(document.querySelector('.react-flow')).toHaveClass(mode)
      // The Design tab is focused first, then its panel. React Flow puts the edges before the nodes.
      await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.design') }))
      await userEvent.tab()
      expect(screen.getByRole('tabpanel')).toHaveFocus()

      const edges = document.querySelectorAll('[data-testid^="rf__edge-"]')
      expect(edges).toHaveLength(buildProcessGraph(processContent, []).transitions.length)
      for (const edge of edges) {
        await userEvent.tab()
        expect(edge).toHaveFocus()
        expect(edge).toHaveAttribute('tabindex', '0')
      }

      for (const [index, step] of processContent.steps.entries()) {
        await userEvent.tab()
        const node = screen.getByTestId(`studio-graph-node-${index}`)
        expect(node).toHaveFocus()
        expect(node).toHaveAccessibleName(`${step.name}, ${step.type}`)
        await userEvent.keyboard('{Enter}')
        expect(
          within(screen.getByTestId('studio-process-panel')).getByTestId(`studio-step-${index}`),
        ).toBeInTheDocument()
        expect(node).toHaveAttribute('aria-current', 'true')
      }
    },
    // This walks every edge and node with real key presses, which takes longer than 15 s when the suite runs in parallel.
    30_000,
  )

  it('shows a hint in the panel until a step is selected', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    const panel = within(await screen.findByTestId('studio-process-panel'))
    expect(panel.getByText(text('shell.studio.design.selectStep'))).toBeInTheDocument()
    expect(panel.queryByTestId('studio-step-0')).not.toBeInTheDocument()
  })

  it('selects a step when its node is clicked, and no other', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    fireEvent.click(await screen.findByTestId('studio-graph-node-1'))
    expect(screen.getByTestId('studio-graph-node-1')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('studio-graph-node-0')).not.toHaveAttribute('aria-current')
  })

  it('selects the step that a path inside it names, and opens the Form tab', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem, undefined, vi.fn(), '/steps/1/next')

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true'),
    )
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.design') }))
    expect(await screen.findByTestId('studio-graph-node-1')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('studio-graph-node-0')).not.toHaveAttribute('aria-current')
  })

  it('selects the step that an edge leaves when the edge is clicked', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    fireEvent.click(await screen.findByTestId('rf__edge-/steps/2/otherwise'))
    const panel = screen.getByTestId('studio-process-panel')
    expect(within(panel).getByTestId('studio-step-2')).toBeInTheDocument()
    expect(screen.getByTestId('studio-graph-node-2')).toHaveAttribute('aria-current', 'true')
  })

  it('moves the edge when the next step is changed in the panel, and Undo moves it back', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    fireEvent.click(await screen.findByTestId('studio-graph-node-0'))
    const edge = () => screen.getByTestId('rf__edge-/steps/0/next')
    const oldTarget = processContent.steps.findIndex((step) => step.name === processContent.steps[0].next)
    const oldName = `${text('shell.studio.processGraph.to', { source: 'submit', target: processContent.steps[oldTarget].name })}, next`
    expect(edge()).toHaveAccessibleName(oldName)

    const panel = within(screen.getByTestId('studio-process-panel'))
    await chooseOption('done', panel.getByTestId('studio-field-/steps/0/next'))
    expect(edge()).toHaveAccessibleName(
      `${text('shell.studio.processGraph.to', { source: 'submit', target: 'done' })}, next`,
    )

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(edge()).toHaveAccessibleName(oldName)
  })

  it('removes the selected step with Delete, leaves the transitions that named it, and Undo restores both', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    const node = await screen.findByTestId('studio-graph-node-11')
    expect(node).toHaveAccessibleName('done, end')
    for (const source of [8, 9, 10]) {
      expect(screen.getByTestId(`rf__edge-/steps/${source}/next`)).toBeInTheDocument()
    }
    fireEvent.click(node)
    act(() => node.focus())
    await userEvent.keyboard('{Delete}')

    expect(screen.queryByTestId('studio-graph-node-11')).not.toBeInTheDocument()
    for (const source of [8, 9, 10]) {
      expect(screen.queryByTestId(`rf__edge-/steps/${source}/next`)).not.toBeInTheDocument()
    }
    expect(screen.getByTestId('studio-process-announcement')).toHaveTextContent(
      text('shell.studio.process.removedStep', { name: 'done' }),
    )
    expect(screen.getByText(text('shell.studio.design.selectStep'))).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    const named = JSON.parse(await jsonText())
    expect(named.steps).toHaveLength(11)
    expect(named.steps[8].next).toBe('done')
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.design') }))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(await screen.findByTestId('studio-graph-node-11')).toBeInTheDocument()
    for (const source of [8, 9, 10]) {
      expect(screen.getByTestId(`rf__edge-/steps/${source}/next`)).toBeInTheDocument()
    }
  })

  it('selects a focused edge with Enter and clears its transition with Delete, announcing it', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    const edge = await screen.findByTestId('rf__edge-/steps/2/otherwise')
    expect(edge).toHaveAttribute('tabindex', '0')
    expect(edge).toHaveAccessibleName(
      `${text('shell.studio.processGraph.to', { source: 'financeCheck', target: 'markApproved' })}, otherwise`,
    )
    act(() => edge.focus())
    await userEvent.keyboard('{Enter}')

    const design = within(screen.getByTestId('studio-process-design'))
    const panel = within(screen.getByTestId('studio-process-panel'))
    expect(screen.getByTestId('rf__edge-/steps/2/otherwise')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('studio-graph-node-2')).toHaveAttribute('aria-current', 'true')
    expect(panel.getByRole('button', { name: text('shell.studio.process.removeTransition') })).toBeInTheDocument()

    await userEvent.keyboard('{Delete}')

    expect(screen.queryByTestId('rf__edge-/steps/2/otherwise')).not.toBeInTheDocument()
    expect(screen.getByTestId('studio-graph-node-4')).toBeInTheDocument()
    expect(within(panel.getByTestId('studio-field-/steps/2/otherwise')).queryByText('markApproved')).toBeNull()
    expect(panel.queryByRole('button', { name: text('shell.studio.process.removeTransition') })).not.toBeInTheDocument()
    expect(panel.getByTestId('studio-step-2')).toBeInTheDocument()
    expect(design.getByTestId('studio-process-announcement')).toHaveTextContent(
      text('shell.studio.process.removedTransition', {
        name: `${text('shell.studio.processGraph.to', { source: 'financeCheck', target: 'markApproved' })}, otherwise`,
      }),
    )
  })

  it('clears the transition with the Remove line button, and one Undo restores it', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    fireEvent.click(await screen.findByTestId('rf__edge-/steps/1/outcomes/0'))
    const design = within(screen.getByTestId('studio-process-design'))
    await userEvent.click(
      within(screen.getByTestId('studio-process-panel')).getByRole('button', {
        name: text('shell.studio.process.removeTransition'),
      }),
    )

    expect(screen.queryByTestId('rf__edge-/steps/1/outcomes/0')).not.toBeInTheDocument()
    expect(screen.getByTestId('rf__edge-/steps/1/outcomes/1')).toBeInTheDocument()
    expect(design.getByTestId('studio-process-announcement')).toHaveTextContent(
      text('shell.studio.process.removedTransition', {
        name: `${text('shell.studio.processGraph.to', { source: 'managerApproval', target: 'financeCheck' })}, approve`,
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(screen.getByTestId('rf__edge-/steps/1/outcomes/0')).toBeInTheDocument()
  })

  it('removes the selected step with Delete and announces it', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    const node = await screen.findByTestId('studio-graph-node-10')
    fireEvent.click(node)
    act(() => node.focus())
    const design = within(screen.getByTestId('studio-process-design'))
    expect(
      within(screen.getByTestId('studio-process-panel')).queryByRole('button', {
        name: text('shell.studio.process.removeTransition'),
      }),
    ).not.toBeInTheDocument()
    await userEvent.keyboard('{Delete}')

    expect(screen.queryByRole('button', { name: 'markRejected, operation' })).not.toBeInTheDocument()
    expect(screen.getByTestId('studio-graph-node-10')).toHaveAccessibleName('done, end')
    expect(design.getByTestId('studio-process-announcement')).toHaveTextContent(
      text('shell.studio.process.removedStep', { name: 'markRejected' }),
    )
  })

  it('does not remove a step when Delete is pressed outside the canvas', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem)

    fireEvent.click(await screen.findByTestId('studio-graph-node-9'))
    const design = within(screen.getByTestId('studio-process-design'))
    await userEvent.click(
      within(screen.getByTestId('studio-process-panel')).getByRole('textbox', {
        name: text('shell.studio.field.process.steps.name'),
      }),
    )
    await userEvent.keyboard('{Backspace}{Delete}')

    expect(screen.getByTestId('studio-graph-node-9')).toBeInTheDocument()
    expect(design.getByTestId('studio-process-announcement')).toHaveTextContent('')
  })

  it('marks the node of a step that a diagnostic path names', async () => {
    stubResource(processItem, processContent)
    renderResource(processItem, undefined, vi.fn(), null, ['/steps/1/next'])

    const marked = await screen.findByTestId('studio-graph-node-1')
    expect(marked).toHaveAttribute('data-marked', 'true')
    expect(marked).toHaveAccessibleName(
      text('shell.studio.processGraph.hasDiagnostics', {
        step: `${processContent.steps[1].name}, ${processContent.steps[1].type}`,
      }),
    )
    const other = screen.getByTestId('studio-graph-node-0')
    expect(other).not.toHaveAttribute('data-marked')
    expect(other).not.toHaveAccessibleName(textPattern('shell.studio.processGraph.hasDiagnostics'))
  })
})

describe('StudioEditor for a text resource', () => {
  const enId = '5b0f8c1e-27d7-4d4e-9d0f-0b1b8d7a1111'
  const viId = '5b0f8c1e-27d7-4d4e-9d0f-0b1b8d7a2222'
  const enItem: StudioResourceItem = {
    id: enId,
    kind: 'text',
    name: 'en',
    file: 'texts/en.json',
    version: 'e1',
    usedBy: 0,
  }
  const viItem: StudioResourceItem = { ...enItem, id: viId, name: 'vi', file: 'texts/vi.json', version: 'v1' }
  const enUrl = `${folder}/resources/${enId}`
  const viUrl = `${folder}/resources/${viId}`

  function textContent(id: string, locale: string, texts: Record<string, string>) {
    return { id, kind: 'text', name: locale, formatVersion: 1, locale, texts }
  }

  function stubTexts() {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === enUrl && init?.method === 'PATCH') {
        return json({ version: 'e3', diagnostics: [] })
      }
      if (input === enUrl) {
        return json({ ...enItem, content: textContent(enId, 'en', { greeting: 'Hello' }) })
      }
      if (input === viUrl) {
        return json({ ...viItem, content: textContent(viId, 'vi', { greeting: 'Xin chào' }) })
      }
      if (input === `${folder}/texts/added` && init?.method === 'PUT') {
        return json({
          resources: [
            { id: enId, locale: 'en', version: 'e2' },
            { id: viId, locale: 'vi', version: 'v2' },
          ],
          diagnostics: [],
        })
      }
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function renderTexts() {
    render(
      <MemoryRouter>
        <NoticeProvider>
          <ThemeModeProvider>
            <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
              <StudioEditor
                application="Shop"
                item={enItem}
                resources={[enItem, viItem]}
                path={null}
                diagnosticPaths={[]}
                addressOf={() => ''}
                onSaved={vi.fn()}
                onTextsWritten={vi.fn()}
                onDeleted={vi.fn()}
              />
            </TextProvider>
          </ThemeModeProvider>
        </NoticeProvider>
      </MemoryRouter>,
    )
  }

  function calls(fetchMock: ReturnType<typeof vi.fn>, method: string) {
    return fetchMock.mock.calls.filter(([, init]) => init?.method === method) as [string, RequestInit][]
  }

  it('does not mount the text table while the Used by tab is open', async () => {
    stubTexts()
    renderTexts()
    await screen.findAllByTestId('studio-text-row')

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.usedBy') }))

    expect(screen.queryByTestId('studio-text-table')).toBeNull()
  })

  it('saves one patch to the open locale only, holding only the edited key', async () => {
    const fetchMock = stubTexts()
    renderTexts()

    const row = (await screen.findAllByTestId('studio-text-row'))[0]
    expect(within(row).getByText('Xin chào')).toBeVisible()
    await userEvent.clear(within(row).getByRole('textbox', { name: 'en' }))
    await userEvent.type(within(row).getByRole('textbox', { name: 'en' }), 'Hi')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await screen.findByTestId('studio-saved')

    const patches = calls(fetchMock, 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0][0]).toBe(enUrl)
    expect(new Headers(patches[0][1].headers).get('If-Match')).toBe('"e1"')
    expect(JSON.parse(patches[0][1].body as string)).toEqual([{ op: 'replace', path: '/texts/greeting', value: 'Hi' }])
    expect(calls(fetchMock, 'PUT')).toHaveLength(0)
    expect(fetchMock.mock.calls.filter(([input, init]) => input === viUrl && init?.method !== undefined)).toEqual([])
  })

  it('sends the version of the texts route answer on the next save, without the added key', async () => {
    const fetchMock = stubTexts()
    renderTexts()

    await screen.findAllByTestId('studio-text-row')
    const add = screen.getByTestId('studio-text-add')
    await userEvent.type(within(add).getByRole('textbox', { name: text('shell.studio.texts.newKey') }), 'added')
    await userEvent.type(within(add).getByRole('textbox', { name: 'en' }), 'A')
    await userEvent.type(within(add).getByRole('textbox', { name: 'vi' }), 'B')
    await userEvent.click(within(add).getByRole('button', { name: text('shell.studio.texts.addKey') }))

    const added = await screen.findAllByTestId('studio-text-row')
    expect(added.map((row) => row.getAttribute('data-key'))).toEqual(['added', 'greeting'])
    const puts = calls(fetchMock, 'PUT')
    expect(puts).toHaveLength(1)
    expect(JSON.parse(puts[0][1].body as string)).toEqual({ texts: { en: 'A', vi: 'B' } })
    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()

    const greeting = within(added[1]).getByRole('textbox', { name: 'en' })
    await userEvent.clear(greeting)
    await userEvent.type(greeting, 'Hi')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await screen.findByTestId('studio-saved')

    const patches = calls(fetchMock, 'PATCH')
    expect(patches).toHaveLength(1)
    expect(new Headers(patches[0][1].headers).get('If-Match')).toBe('"e2"')
    expect(JSON.parse(patches[0][1].body as string)).toEqual([{ op: 'replace', path: '/texts/greeting', value: 'Hi' }])
  })
})

const pageId = 'b5a5f1cb-4f0f-4f3d-9a54-9d6e3a1b7f10'
const pageItem: StudioResourceItem = {
  id: pageId,
  kind: 'page',
  name: 'MyTasks',
  file: 'pages/my-tasks.json',
  version: 'p1',
  usedBy: 0,
}
const pageContent = { id: pageId, kind: 'page', name: 'MyTasks', formatVersion: 1, widgets: [{ type: 'taskInbox' }] }

const namesWithTexts = {
  ...namesWithEntity,
  locales: ['en', 'vi'],
  texts: [{ key: 'pages.home.title', texts: { en: 'Home', vi: 'Trang chủ' }, usedBy: 3 }],
} as unknown as StudioNames

/** `stubResource` that also answers the text write with `textWrite`. */
function stubPage(content: unknown, textWrite: () => Response) {
  const { fetchMock } = stubResource(pageItem, content)
  const base = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
    init?.method === 'PUT' ? textWrite() : base(input, init),
  )
  return fetchMock
}

function sentTexts(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([, call]) => call?.method === 'PUT') as [string, RequestInit][]
}

/** The title of the page, which is one of its two labels. */
async function titleField() {
  return within(await screen.findByTestId('studio-field-/title'))
}

/** The English box of the title, once the names have loaded. */
async function titleEnglish() {
  return (await titleField()).findByRole('textbox', { name: languageName('en', 'en') })
}

/** Opens the Translations… dialog of the title. */
async function openTranslations() {
  await userEvent.click((await titleField()).getByRole('button', { name: text('shell.studio.label.translations') }))
  return await screen.findByRole('dialog')
}

describe('StudioEditor for a label', () => {
  it('writes the texts of every locale in one call before the patch that adds the key', async () => {
    const fetchMock = stubPage(pageContent, () => json({ resources: [], diagnostics: [] }))
    const onTextsWritten = vi.fn()
    renderResource(pageItem, namesWithTexts, onTextsWritten)
    await openFormTab()

    const dialog = await openTranslations()
    expect(screen.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
    await userEvent.type(within(dialog).getByRole('textbox', { name: languageName('en', 'en') }), 'My tasks')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Vietnamese' }), 'Việc của tôi')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.label.done') }))
    expect(screen.getByTestId('studio-save-bar')).toBeInTheDocument()
    expect(sentTexts(fetchMock)).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const writes = sentTexts(fetchMock)
    expect(writes).toHaveLength(1)
    expect(writes[0][0]).toBe(`${folder}/texts/pages.myTasks.title`)
    expect(JSON.parse(writes[0][1].body as string)).toEqual({ texts: { en: 'My tasks', vi: 'Việc của tôi' } })
    expect(onTextsWritten).toHaveBeenCalledWith([])
    const order = fetchMock.mock.calls.map(([, call]) => call?.method)
    expect(order.indexOf('PUT')).toBeLessThan(order.indexOf('PATCH'))
    expect(sentPatch(fetchMock)).toEqual([{ op: 'add', path: '/title', value: { textKey: 'pages.myTasks.title' } }])
  })

  it('writes the texts of a saved label and sends no patch when only the texts changed', async () => {
    const fetchMock = stubPage({ ...pageContent, title: { textKey: 'pages.home.title' } }, () =>
      json({ resources: [], diagnostics: [] }),
    )
    renderResource(pageItem, namesWithTexts)
    await openFormTab()

    await userEvent.type(await titleEnglish(), '!')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const writes = sentTexts(fetchMock)
    expect(writes).toHaveLength(1)
    expect(writes[0][0]).toBe(`${folder}/texts/pages.home.title`)
    expect(JSON.parse(writes[0][1].body as string)).toEqual({ texts: { en: 'Home!', vi: 'Trang chủ' } })
    expect(requests(fetchMock, 'PATCH')).toBe(0)
    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })

  it('undoes and redoes the texts of a label', async () => {
    stubPage(pageContent, () => json({ resources: [], diagnostics: [] }))
    renderResource(pageItem, namesWithTexts)
    await openFormTab()

    const en = await titleEnglish()
    await userEvent.type(en, 'My tasks')
    await userEvent.tab()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect((await titleField()).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.redo') }))
    expect((await titleField()).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('My tasks')
  })

  it('takes an empty key as no key and makes one', async () => {
    const fetchMock = stubPage({ ...pageContent, title: { textKey: '' } }, () =>
      json({ resources: [], diagnostics: [] }),
    )
    renderResource(pageItem, namesWithTexts)
    await openFormTab()

    await userEvent.type(await titleEnglish(), 'My tasks')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentTexts(fetchMock)[0][0]).toBe(`${folder}/texts/pages.myTasks.title`)
    expect(sentPatch(fetchMock)).toEqual([{ op: 'replace', path: '/title/textKey', value: 'pages.myTasks.title' }])
  })

  it('shows how many other labels use the key of a saved label', async () => {
    stubPage({ ...pageContent, title: { textKey: 'pages.home.title' } }, () => json({ resources: [], diagnostics: [] }))
    renderResource(pageItem, namesWithTexts)
    await openFormTab()

    expect(await titleEnglish()).toHaveValue('Home')
    expect(screen.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
    expect(screen.getByTestId('studio-label-used-by')).toHaveTextContent('2')
  })

  it('shows the save error and sends no patch when the text write fails', async () => {
    const fetchMock = stubPage(pageContent, () => new Response(null, { status: 400 }))
    renderResource(pageItem, namesWithTexts)
    await openFormTab()

    await userEvent.type(await titleEnglish(), 'My tasks')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    expect(await screen.findByTestId('studio-save-error')).toHaveTextContent(text('shell.studio.saveFailed'))
    expect(requests(fetchMock, 'PATCH')).toBe(0)
    expect(sentTexts(fetchMock)).toHaveLength(1)
    expect((await titleField()).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('My tasks')
  })
})

const pageNames = {
  ...namesWithTexts,
  dataSources: [
    { id: 'd1', name: 'PurchaseRequestList', module: null, parameters: [], columns: [], groupBy: null },
    { id: 'd2', name: 'SupplierList', module: null, parameters: [], columns: [], groupBy: null },
  ],
  pages: [{ id: 'g1', name: 'ReviewForm', parameters: [] }],
  forms: [{ id: 'f1', name: 'RequestForm' }],
  texts: [{ key: 'pages.home.title', texts: { en: 'Home', vi: 'Trang chủ' }, usedBy: 1 }],
} as unknown as StudioNames

const tablePage = {
  id: pageId,
  kind: 'page',
  name: 'MyTasks',
  formatVersion: 1,
  title: { textKey: 'pages.home.title' },
  widgets: [
    {
      type: 'form',
      entity: 'PurchaseRequest',
      actions: [{ type: 'startProcess', process: 'Approval', label: { textKey: 'pages.home.title' } }],
      'x-note': 'keep',
    },
  ],
  'x-extra': 1,
}

describe('StudioEditor for a page', () => {
  it('opens the page editor with the widget list and the selected widget panel', async () => {
    stubResource(pageItem, tablePage)
    renderResource(pageItem, pageNames)
    await openFormTab()

    expect(await screen.findByTestId('studio-page-editor')).toBeInTheDocument()
    expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('form, PurchaseRequest')
    expect(screen.getByTestId('studio-field-/widgets/0/actions/0/process')).toBeInTheDocument()
  })

  it('opens on the Design tab', async () => {
    stubResource(pageItem, tablePage)
    renderResource(pageItem, pageNames)

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: text('shell.studio.design') })).toHaveAttribute('aria-selected', 'true'),
    )
  })

  describe('save messages and the "Saved." notice', () => {
    /** Whether the message comes before the editor's tab row in the document, as it comes first on the page. */
    function comesFirst(message: HTMLElement) {
      const tabs = screen.getByRole('tab', { name: text('shell.studio.form') })
      return Boolean(message.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING)
    }

    async function editAndSave() {
      await openFormTab()
      await userEvent.type(await screen.findByRole('textbox', { name: text('shell.studio.field.page.name') }), 'abc')
      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    }

    it('shows the conflict, with Reload, before the editor content', async () => {
      const { fetchMock } = stubResource(pageItem, pageContent)
      const base = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
        init?.method === 'PATCH' ? json({ title: 'Conflict.' }, 409) : base(input, init),
      )
      renderResource(pageItem, pageNames)

      await editAndSave()

      const conflict = await screen.findByTestId('studio-conflict')
      expect(within(conflict).getByRole('button', { name: text('shell.studio.reload') })).toBeVisible()
      expect(comesFirst(conflict)).toBe(true)
    })

    it('counts the conflict on the save bar, and a click focuses the conflict message', async () => {
      // A page with a title and a named widget is valid, so the JSON breaks no schema and the count is the conflict alone.
      const { fetchMock } = stubResource(pageItem, {
        ...pageContent,
        title: { textKey: 'pages.home.title' },
        widgets: [{ type: 'taskInbox', name: 'Inbox' }],
      })
      const base = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
        init?.method === 'PATCH' ? json({ title: 'Conflict.' }, 409) : base(input, init),
      )
      renderResource(pageItem, pageNames)

      await editAndSave()
      await screen.findByTestId('studio-conflict')
      await userEvent.click(within(screen.getByTestId('studio-save-bar')).getByTestId('save-bar-problems'))

      await waitFor(() => expect(screen.getByTestId('studio-conflict')).toHaveFocus())
    })

    it('shows a failed save before the editor content', async () => {
      const { fetchMock } = stubResource(pageItem, pageContent)
      const base = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
        init?.method === 'PATCH' ? new Response(null, { status: 500 }) : base(input, init),
      )
      renderResource(pageItem, pageNames)

      await editAndSave()

      const failed = await screen.findByTestId('studio-save-error')
      expect(failed).toHaveTextContent(text('shell.studio.saveFailed'))
      expect(comesFirst(failed)).toBe(true)
    })

    it('shows "Saved." after a save and removes it after three seconds, leaving no label', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        stubResource(pageItem, pageContent)
        renderResource(pageItem, pageNames)

        await editAndSave()
        expect(await screen.findByTestId('studio-saved')).toHaveTextContent(text('shell.studio.saved'))
        expect(screen.getByTestId('studio-editor')).not.toContainElement(screen.getByTestId('studio-saved'))

        act(() => {
          vi.advanceTimersByTime(3500)
        })
        await waitFor(() => expect(screen.queryByTestId('studio-saved')).not.toBeInTheDocument())
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('selects the Form tab and scrolls to a field of a widget on a path', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      stubResource(pageItem, tablePage)
      renderResource(pageItem, pageNames, vi.fn(), '/widgets/0/actions/0/process')

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true'),
      )
      const field = await screen.findByTestId('studio-field-/widgets/0/actions/0/process')
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' }))
      expect(scrollIntoView.mock.contexts).toEqual([field])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('moves from the Design tab to the Form tab for a path opened later', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      stubResource(pageItem, tablePage)
      const { setPath } = renderResource(pageItem, pageNames)
      await waitFor(() =>
        expect(screen.getByRole('tab', { name: text('shell.studio.design') })).toHaveAttribute('aria-selected', 'true'),
      )

      setPath('/widgets/0/actions/0/process')

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true'),
      )
      const field = await screen.findByTestId('studio-field-/widgets/0/actions/0/process')
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' }))
      expect(scrollIntoView.mock.contexts).toEqual([field])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('selects the JSON tab for a path the page editor cannot show', async () => {
    stubResource(pageItem, tablePage)
    renderResource(pageItem, pageNames, vi.fn(), '/x-extra')

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: text('shell.studio.json') })).toHaveAttribute('aria-selected', 'true'),
    )
  })

  it('patches only the edit and keeps the unknown keys on the file and the widget', async () => {
    const content = { ...tablePage, widgets: [{ type: 'table', dataSource: 'PurchaseRequestList', 'x-note': 'keep' }] }
    const { fetchMock } = stubResource(pageItem, content)
    renderResource(pageItem, pageNames)
    await openFormTab()

    const field = await screen.findByTestId('studio-field-/widgets/0/dataSource')
    await userEvent.click(within(field).getByRole('combobox'))
    await userEvent.click(await screen.findByTitle('SupplierList'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([{ op: 'replace', path: '/widgets/0/dataSource', value: 'SupplierList' }])
  })

  it('removes the keys of the old type in one patch and leaves an unknown key alone', async () => {
    const content = {
      ...tablePage,
      widgets: [{ type: 'form', form: 'RequestForm', actions: tablePage.widgets[0].actions, 'x-note': 'keep' }],
    }
    const { fetchMock } = stubResource(pageItem, content)
    renderResource(pageItem, pageNames)
    await openFormTab()

    const field = await screen.findByTestId('studio-field-/widgets/0/type')
    await userEvent.click(within(field).getByRole('combobox'))
    await userEvent.click(await screen.findByTitle('table'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    const operations = sentPatch(fetchMock)
    expect(operations).toEqual([
      { op: 'replace', path: '/widgets/0/type', value: 'table' },
      { op: 'remove', path: '/widgets/0/form' },
      { op: 'remove', path: '/widgets/0/actions' },
    ])
    expect(operations.filter((operation) => operation.path.includes('x-note'))).toEqual([])
  })

  describe('undo and redo', () => {
    const undoButton = () => screen.getByRole('button', { name: text('shell.studio.undo') })
    const redoButton = () => screen.getByRole('button', { name: text('shell.studio.redo') })
    const tableAndInbox = {
      ...pageContent,
      widgets: [{ type: 'taskInbox' }, { type: 'table', dataSource: 'PurchaseRequestList' }],
    }

    it('shows no save bar on a clean draft', async () => {
      stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await screen.findByTestId('studio-page-editor')
      expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
    })

    it('undoes and redoes the typing in one box as one step', async () => {
      stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      const name = await screen.findByRole('textbox', { name: text('shell.studio.field.page.name') })
      await userEvent.type(name, 'abc')
      expect(name).toHaveValue('MyTasksabc')

      await userEvent.click(undoButton())
      expect(name).toHaveValue('MyTasks')
      expect(undoButton()).toBeDisabled()
      expect(redoButton()).toBeEnabled()

      await userEvent.click(redoButton())
      expect(name).toHaveValue('MyTasksabc')
      expect(redoButton()).toBeDisabled()
    })

    it('makes the typing in a box after leaving it a new step', async () => {
      stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      const name = await screen.findByRole('textbox', { name: text('shell.studio.field.page.name') })
      await userEvent.type(name, 'a')
      await userEvent.click(document.body)
      await userEvent.type(name, 'b')
      await userEvent.click(undoButton())

      expect(name).toHaveValue('MyTasksa')
    })

    it('undoes and redoes a data source pick with the buttons and with the keys', async () => {
      stubResource(pageItem, tableAndInbox)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await userEvent.click(await screen.findByTestId('studio-widget-/widgets/1'))
      await userEvent.click(within(screen.getByTestId('studio-field-/widgets/1/dataSource')).getByRole('combobox'))
      await userEvent.click(await screen.findByTitle('SupplierList'))
      expect(screen.getByTestId('studio-field-/widgets/1/dataSource')).toHaveTextContent('SupplierList')

      await userEvent.click(undoButton())
      expect(screen.getByTestId('studio-field-/widgets/1/dataSource')).toHaveTextContent('PurchaseRequestList')
      await userEvent.click(redoButton())
      expect(screen.getByTestId('studio-field-/widgets/1/dataSource')).toHaveTextContent('SupplierList')

      await userEvent.keyboard('{Control>}z{/Control}')
      expect(screen.getByTestId('studio-field-/widgets/1/dataSource')).toHaveTextContent('PurchaseRequestList')
      await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
      expect(screen.getByTestId('studio-field-/widgets/1/dataSource')).toHaveTextContent('SupplierList')
    })

    it('removes a widget without asking and shows a notice whose Undo restores it', async () => {
      stubResource(pageItem, tableAndInbox)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await screen.findByTestId('studio-widget-/widgets/1')
      await userEvent.click(
        within(screen.getByTestId('studio-widget-row-/widgets/1')).getByRole('button', {
          name: text('shell.studio.delete'),
        }),
      )

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByTestId('studio-widget-/widgets/1')).not.toBeInTheDocument()
      expect(await screen.findByText(text('shell.studio.removedRow'))).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undoRemoval') }))

      expect(await screen.findByTestId('studio-widget-/widgets/1')).toHaveTextContent('table')
    })

    it('shows no removal notice when Move to puts a widget into a container', async () => {
      const inColumns = {
        ...pageContent,
        widgets: [
          {
            type: 'columns',
            columns: [
              { width: 6, widgets: [] },
              { width: 6, widgets: [] },
            ],
          },
          { type: 'taskInbox' },
        ],
      }
      stubResource(pageItem, inColumns)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await screen.findByTestId('studio-widget-/widgets/1')
      const picker = within(screen.getByTestId('studio-widget-row-/widgets/1')).getByRole('combobox', {
        name: text('shell.studio.page.moveTo'),
      })
      await chooseOption('Page › columns 1 › Column 1', selectRoot(picker))

      expect(await screen.findByTestId('studio-widget-/widgets/0/columns/0/widgets/0')).toHaveTextContent('taskInbox')
      expect(screen.getByTestId('studio-save-bar')).toBeInTheDocument()
      expect(screen.queryByText(text('shell.studio.removedRow'))).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: text('shell.studio.undoRemoval') })).not.toBeInTheDocument()
    })

    it('undoes and redoes a move of a widget', async () => {
      stubResource(pageItem, tableAndInbox)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await screen.findByTestId('studio-widget-/widgets/1')
      await userEvent.click(
        within(screen.getByTestId('studio-widget-row-/widgets/1')).getByRole('button', {
          name: text('shell.studio.page.moveUp'),
        }),
      )
      expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('table')

      await userEvent.click(undoButton())
      expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('taskInbox')
      await userEvent.click(redoButton())
      expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('table')

      await userEvent.keyboard('{Meta>}z{/Meta}')
      expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('taskInbox')
      await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')
      expect(screen.getByTestId('studio-widget-/widgets/0')).toHaveTextContent('table')
    })

    it('undoes and redoes an edit in the JSON view with the keys', async () => {
      stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await screen.findByTestId('studio-page-editor')
      await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
      const original = await jsonText()
      await editJson(original.replace('MyTasks', 'Renamed'))
      expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()

      await userEvent.keyboard('{Control>}z{/Control}')
      expect(await jsonText()).toBe(original)
      expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeDisabled()

      await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
      expect(await jsonText()).toBe(original.replace('MyTasks', 'Renamed'))
      expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
    })

    it('keeps Save on for an invalid edit in the JSON view, and off again after undoing it', async () => {
      stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      await screen.findByTestId('studio-page-editor')
      await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
      await editJson('{')
      expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
      expect(
        await within(screen.getByRole('tablist')).findByRole('button', { name: text('shell.studio.jsonView.problem') }),
      ).toBeInTheDocument()

      await userEvent.click(undoButton())
      expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeDisabled()
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: text('shell.studio.jsonView.problem') })).not.toBeInTheDocument(),
      )
    })

    it('keeps the history after a save, and the next save sends the patch that reverts the edit', async () => {
      const { fetchMock } = stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      const name = await screen.findByRole('textbox', { name: text('shell.studio.field.page.name') })
      await userEvent.type(name, 'abc')
      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
      await screen.findByTestId('studio-saved')
      expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()

      await userEvent.keyboard('{Control>}z{/Control}')
      expect(name).toHaveValue('MyTasks')
      expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

      await waitFor(() => expect(requests(fetchMock, 'PATCH')).toBe(2))
      const [, init] = fetchMock.mock.calls.filter(([, call]) => call?.method === 'PATCH')[1]
      expect(JSON.parse(init!.body as string)).toEqual([{ op: 'replace', path: '/name', value: 'MyTasks' }])
    })

    it('clears the history when the author reloads after a conflict', async () => {
      const { fetchMock } = stubResource(pageItem, pageContent)
      const base = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
        init?.method === 'PATCH' ? json({ title: 'Conflict.' }, 409) : base(input, init),
      )
      renderResource(pageItem, pageNames)
      await openFormTab()

      const name = await screen.findByRole('textbox', { name: text('shell.studio.field.page.name') })
      await userEvent.type(name, 'abc')
      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
      await screen.findByTestId('studio-conflict')
      expect(undoButton()).toBeEnabled()

      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.reload') }))

      await waitFor(() => expect(screen.queryByTestId('studio-conflict')).not.toBeInTheDocument())
      expect(screen.getByRole('textbox', { name: text('shell.studio.field.page.name') })).toHaveValue('MyTasks')
      expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
    })

    it('leaves the keys to the browser when the focus is outside the editor', async () => {
      stubResource(pageItem, pageContent)
      renderResource(pageItem, pageNames)
      await openFormTab()

      const name = await screen.findByRole('textbox', { name: text('shell.studio.field.page.name') })
      await userEvent.type(name, 'abc')
      const outside = document.createElement('input')
      document.body.append(outside)
      outside.focus()

      await userEvent.keyboard('{Control>}z{/Control}')

      expect(name).toHaveValue('MyTasksabc')
      outside.remove()
    })
  })
})

describe('StudioEditor for a form', () => {
  const formId = '1db765b0-483d-456b-9939-17e2a36de3b6'
  const formItem: StudioResourceItem = {
    id: formId,
    kind: 'form',
    name: 'TicketEdit',
    file: 'forms/ticket-edit.json',
    version: 'f1',
    usedBy: 0,
  }
  const formContent = {
    id: formId,
    kind: 'form',
    name: 'TicketEdit',
    formatVersion: 1,
    entity: 'Ticket',
    sections: [{ name: 'problem', title: { textKey: 'ticket.sections.problem' }, fields: [{ field: 'title' }] }],
  }
  const formNames = {
    ...namesWithEntity,
    entities: [
      {
        id: 'e1',
        name: 'Ticket',
        module: null,
        fields: [
          { name: 'title', type: 'text', target: null, values: null },
          { name: 'resolution', type: 'text', target: null, values: null },
        ],
      },
    ],
  } as unknown as StudioNames

  const steppedContent = {
    ...formContent,
    sections: [
      { name: 'problem', title: { textKey: 'ticket.sections.problem' }, fields: [{ field: 'title' }] },
      { name: 'details', title: { textKey: 'ticket.sections.details' }, fields: [{ field: 'resolution' }] },
    ],
    steps: [
      { name: 'step1', title: { textKey: 'ticket.steps.problem' }, sections: ['problem'] },
      { name: 'step2', title: { textKey: 'ticket.steps.details' }, sections: ['details'] },
    ],
  }

  function stubForm(content: unknown = formContent) {
    const { fetchMock } = stubResource(formItem, content)
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
      input === `${folder}/resources/${formId}/references` ? json({ usedBy: [] }) : base(input, init),
    )
  }

  function renderForm() {
    render(
      <MemoryRouter>
        <NoticeProvider>
          <ThemeModeProvider>
            <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
              <StudioNamesContext.Provider value={formNames}>
                <StudioEditor
                  application="Shop"
                  item={formItem}
                  resources={[formItem]}
                  path={null}
                  diagnosticPaths={[]}
                  addressOf={() => ''}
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

  it('opens on the Design tab', async () => {
    stubForm()
    renderForm()

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: text('shell.studio.design') })).toHaveAttribute('aria-selected', 'true'),
    )
  })

  it('draws the steps as a part headed Steps, with a rule before it', async () => {
    stubForm(steppedContent)
    renderForm()
    await openFormTab()

    await expectPart(text('shell.studio.formSteps.title'), 'steps', 'studio-field-/steps')
  })

  it('undoes and redoes the insert of a palette field', async () => {
    stubForm()
    renderForm()

    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.design') }))
    await userEvent.click(await screen.findByTestId('studio-form-palette-resolution'))
    expect(screen.queryByTestId('studio-form-palette-resolution')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(screen.getByTestId('studio-form-palette-resolution')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.redo') }))
    expect(screen.queryByTestId('studio-form-palette-resolution')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    expect(JSON.parse(await jsonText()).sections[0].fields).toEqual([{ field: 'title' }, { field: 'resolution' }])
  })

  it('undoes an Add step in one step, restoring sections and steps', async () => {
    stubForm()
    renderForm()

    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.design') }))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.design.addStep') }))
    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeDisabled()

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    const draft = JSON.parse(await jsonText())
    expect(draft.sections).toEqual(formContent.sections)
    expect(draft.steps).toBeUndefined()
  })

  it('undoes an Add section in one step', async () => {
    stubForm()
    renderForm()

    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.design') }))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.design.addSection') }))
    expect(screen.getAllByTestId('studio-outline-section')).toHaveLength(2)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(screen.getAllByTestId('studio-outline-section')).toHaveLength(1)
    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeDisabled()
  })

  it('undoes a Delete section in one step, restoring sections and steps and returning the fields to the palette', async () => {
    stubForm(steppedContent)
    renderForm()

    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.design') }))
    await userEvent.click(screen.getAllByTestId('studio-outline-section')[0])
    await userEvent.click(
      within(screen.getByTestId('studio-design-panel')).getByRole('button', {
        name: text('shell.studio.design.removeSection'),
      }),
    )
    expect(screen.getAllByTestId('studio-outline-section')).toHaveLength(1)
    expect(screen.getByTestId('studio-form-palette-title')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    const draft = JSON.parse(await jsonText())
    expect(draft.sections).toEqual(steppedContent.sections)
    expect(draft.steps).toEqual(steppedContent.steps)
  })

  it('undoes a Delete step in one step, restoring the step', async () => {
    stubForm(steppedContent)
    renderForm()

    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.design') }))
    await userEvent.click(screen.getAllByTestId('studio-outline-step')[1])
    await userEvent.click(
      within(screen.getByTestId('studio-design-panel')).getByRole('button', {
        name: text('shell.studio.design.removeStep'),
      }),
    )
    expect(screen.getAllByTestId('studio-outline-step')).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    expect(screen.getAllByTestId('studio-outline-step')).toHaveLength(2)
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    const draft = JSON.parse(await jsonText())
    expect(draft.sections).toEqual(steppedContent.sections)
    expect(draft.steps).toEqual(steppedContent.steps)
  })
})

describe('StudioEditor for an entity', () => {
  beforeEach(() => {
    draws.length = 0
  })

  const designedItem: StudioResourceItem = { ...resources[1], id: 'a4e6d3a1-77a0-4b0d-8b0c-5c1d6f0a9b01' }
  const designed = {
    id: designedItem.id,
    kind: 'entity',
    name: 'Invoice',
    formatVersion: 1,
    label: { textKey: 'entity.invoice' },
    fields: [
      { name: 'total', type: 'decimal', unique: true, precision: 18, scale: 2, label: { textKey: 'invoice.total' } },
      { name: 'code', type: 'text', maxLength: 20, label: { textKey: 'invoice.code' } },
      { name: 'note', type: 'text', label: { textKey: 'invoice.note' } },
    ],
  }

  function sentFields(fetchMock: ReturnType<typeof vi.fn>): unknown {
    return sentPatch(fetchMock).find((operation) => operation.path === '/fields')!.value
  }

  it('opens on the Form tab', async () => {
    stubResource(resources[1], entityContent)
    renderResource(resources[1])

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: text('shell.studio.form') })).toHaveAttribute('aria-selected', 'true'),
    )
  })

  it('clears the fields search from the address when the author opens Used by, and leaves its search empty', async () => {
    const { fetchMock } = stubResource(resources[1], entityContent)
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) =>
      input === `${folder}/resources/${entityId}/references` ? json({ usedBy: [] }) : base(input, init),
    )
    render(
      <MemoryRouter initialEntries={[`/studio?app=Shop&resource=${entityId}&fields.search=code`]}>
        <NoticeProvider>
          <ThemeModeProvider>
            <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
              <StudioEditor
                application="Shop"
                item={resources[1]}
                resources={[resources[1]]}
                path={null}
                diagnosticPaths={[]}
                addressOf={() => ''}
                onSaved={vi.fn()}
                onTextsWritten={vi.fn()}
                onDeleted={vi.fn()}
              />
              <AddressSearch />
            </TextProvider>
          </ThemeModeProvider>
        </NoticeProvider>
      </MemoryRouter>,
    )
    await screen.findByTestId('studio-field-/fields/0')
    expect(screen.getByTestId('address')).toHaveTextContent('fields.search=code')

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.usedBy') }))

    expect(screen.getByTestId('address').textContent).not.toContain('fields.search')
    const usedBy = await screen.findByTestId('studio-used-by')
    expect(within(usedBy).getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('')
  })

  it('holds a key typed into a validation expression in its panel, and turns Save on only with Done', async () => {
    const validation = (name: string) => ({
      name,
      expression: "code = 'a'",
      message: { textKey: 'validation.code' },
      field: 'code',
    })
    const content = {
      ...entityContent,
      fields: [{ name: 'code', type: 'text' }],
      validations: [validation('first'), validation('second')],
    }
    const { fetchMock } = stubResource(resources[1], content)
    // The expression editors ask for the scope and the check of their place, which the resource stub does not know.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) =>
        input.includes('/expressions/')
          ? json(
              input.endsWith('/scope') ? { type: 'text', fields: [], functions: [] } : { type: null, diagnostics: [] },
            )
          : fetchMock(input, init),
      ),
    )
    renderResource(resources[1])

    // The validation's expression is in its side panel, and the field's default and expression are in its drawer, closed.
    await userEvent.click(await screen.findByRole('link', { name: 'first' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('studio-expression-type')).toHaveLength(1)
      for (const editor of document.querySelectorAll('.cm-editor')) {
        expect(editor.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
      }
    })
    expect(screen.queryByRole('button', { name: text('shell.studio.save') })).toBeNull()
    draws.length = 0

    const editor = screen.getByTestId('studio-field-/validations/0/expression').querySelector('.cm-editor')!
    const view = EditorView.findFromDOM(editor as HTMLElement)!
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: 'x' } }))

    // The panel holds the key, so the draft has no change until Done.
    await waitFor(() =>
      expect(
        screen.getByTestId('studio-field-/validations/0/expression').querySelector('.cm-content'),
      ).toHaveTextContent("code = 'a'x"),
    )
    expect(screen.queryByRole('button', { name: text('shell.studio.save') })).toBeNull()
    expect(draws).not.toContain('/validations/1/expression')
    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.done') }))

    expect(await screen.findByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
  })

  it('opens in the designer and keeps the JSON tab with the draft', async () => {
    stubResource(designedItem, designed)
    renderResource(designedItem)

    const designer = await screen.findByTestId('studio-entity-designer')
    expect(designer).toBeVisible()
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))

    expect(JSON.parse(await jsonText())).toEqual(designed)
  })

  it('changes a decimal field to enum: the type changes, precision and scale go and unique stays', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(0)
    await chooseOption(text('shell.studio.entity.type.enum'), screen.getByTestId('studio-field-/fields/0/type'))
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([
      { op: 'replace', path: '/fields/0/type', value: 'enum' },
      { op: 'remove', path: '/fields/0/precision' },
      { op: 'remove', path: '/fields/0/scale' },
    ])
  })

  it('adds a field', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem, siteNames)

    await userEvent.type(await newFieldLabelBox(), 'Memo')
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentFields(fetchMock)).toEqual([
      ...designed.fields,
      { name: 'memo', type: 'text', label: { textKey: expect.stringMatching(/\.fields\.3\.label$/) } },
    ])
  })

  it('removes a field and, on Drop data, saves the entity and a dropField migration in one changes call', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await entityFieldAction(1, text('shell.studio.entity.removeField'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    expect(screen.getByTestId('studio-migration-field')).toHaveTextContent('code')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.dropData') }))

    await screen.findByTestId('studio-saved')
    expect(requests(fetchMock, 'PATCH')).toBe(0)
    const [entity, migration] = sentChanges(fetchMock).changes
    expect(entity).toEqual({
      id: designedItem.id,
      version: designedItem.version,
      patch: [{ op: 'replace', path: '/fields', value: [designed.fields[0], designed.fields[2]] }],
    })
    expect(migration).toEqual({
      create: {
        id: expect.any(String),
        kind: 'migration',
        name: expect.stringMatching(/^InvoiceChange\d{14}$/),
        formatVersion: 1,
        entity: 'Invoice',
        changes: [{ type: 'dropField', field: 'code' }],
      },
    })
  })

  it('keeps a removed field when the answer is Keep field and then saves nothing', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await entityFieldAction(2, text('shell.studio.entity.removeField'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.keepField') }))

    await waitFor(() => expect(screen.queryByTestId('studio-migration-question')).not.toBeInTheDocument())
    expect(requests(fetchMock, 'PATCH') + requests(fetchMock, 'POST')).toBe(0)
    expect(entityFieldNames()).toEqual(['total', 'code', 'note'])
    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })

  it('saves one patch and no changes call for a field added in the same session and then renamed', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem, siteNames)

    await userEvent.type(await newFieldLabelBox(), 'Notes')
    await doneEntityField()
    await openEntityField(3)
    await userEvent.type(within(screen.getByTestId('studio-field-/fields/3/name')).getByRole('textbox'), 'ab')
    await userEvent.clear(within(screen.getByTestId('studio-field-/fields/3/name')).getByRole('textbox'))
    await userEvent.type(within(screen.getByTestId('studio-field-/fields/3/name')).getByRole('textbox'), 'memo')
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(screen.queryByTestId('studio-migration-question')).not.toBeInTheDocument()
    expect(requests(fetchMock, 'PATCH')).toBe(1)
    expect(requests(fetchMock, 'POST')).toBe(0)
    expect((sentFields(fetchMock) as { name: string }[]).map((field) => field.name)).toEqual([
      'total',
      'code',
      'note',
      'memo',
    ])
  })

  it('asks Keep data for a renamed field, counts a chain of renames as one and adds renameField', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(1)
    const name = within(screen.getByTestId('studio-field-/fields/1/name')).getByRole('textbox')
    await userEvent.clear(name)
    await userEvent.type(name, 'abc')
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    expect(screen.getByTestId('studio-migration-field')).toHaveTextContent('code → abc')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.keepData') }))

    await screen.findByTestId('studio-saved')
    const [, migration] = sentChanges(fetchMock).changes
    expect((migration as { create: { changes: unknown } }).create.changes).toEqual([
      { type: 'renameField', from: 'code', to: 'abc' },
    ])
  })

  function migrationChanges(fetchMock: ReturnType<typeof vi.fn>): unknown {
    const [, migration] = sentChanges(fetchMock).changes
    return (migration as { create: { changes: unknown } }).create.changes
  }

  it('asks for a convert expression for a retyped field and adds convert', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(2)
    await chooseOption(text('shell.studio.entity.type.integer'), screen.getByTestId('studio-field-/fields/2/type'))
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    expect(screen.getByTestId('studio-migration-field')).toHaveTextContent('note')
    expect(screen.getByRole('button', { name: text('shell.studio.entity.migration.addConvert') })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.addConvert') }))
    expect(await screen.findByText(text('shell.studio.entity.migration.expressionRequired'))).toBeInTheDocument()
    expect(requests(fetchMock, 'PATCH') + requests(fetchMock, 'POST')).toBe(0)
    await userEvent.type(
      screen.getByRole('textbox', { name: text('shell.studio.entity.migration.convertExpression') }),
      'length(note)',
    )
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.addConvert') }))

    await screen.findByTestId('studio-saved')
    expect(migrationChanges(fetchMock)).toEqual([{ type: 'convert', field: 'note', value: 'length(note)' }])
  })

  it('asks for a fill expression for a field made required and adds fill', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    const row = await openEntityField(2)
    await userEvent.click(
      within(row).getByRole('checkbox', { name: text('shell.studio.field.entity.fields.required') }),
    )
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await userEvent.type(
      screen.getByRole('textbox', { name: text('shell.studio.entity.migration.fillExpression') }),
      "'none'",
    )
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.fillNulls') }))

    await screen.findByTestId('studio-saved')
    expect(migrationChanges(fetchMock)).toEqual([{ type: 'fill', field: 'note', value: "'none'" }])
  })

  it('adds nothing for a skipped convert and keeps the draft on Cancel', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(2)
    await chooseOption(text('shell.studio.entity.type.integer'), screen.getByTestId('studio-field-/fields/2/type'))
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.cancel') }))
    await waitFor(() => expect(screen.queryByTestId('studio-migration-question')).not.toBeInTheDocument())
    expect(requests(fetchMock, 'PATCH') + requests(fetchMock, 'POST')).toBe(0)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.skip') }))

    await screen.findByTestId('studio-saved')
    expect(requests(fetchMock, 'PATCH')).toBe(1)
    expect(requests(fetchMock, 'POST')).toBe(0)
  })

  it('warns in the row of a field switched to enum and saves one patch and no changes call', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(2)
    await chooseOption(text('shell.studio.entity.type.enum'), screen.getByTestId('studio-field-/fields/2/type'))
    // The warning reads the draft, so it shows once Done has put the type there.
    await doneEntityField()
    await openEntityField(2)
    expect(screen.getByTestId('studio-migration-warning-/fields/2')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-migration-warning-/fields/1')).not.toBeInTheDocument()
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(screen.queryByTestId('studio-migration-question')).not.toBeInTheDocument()
    expect(requests(fetchMock, 'PATCH')).toBe(1)
    expect(requests(fetchMock, 'POST')).toBe(0)
  })

  it('puts convert after renameField and uses the new name', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(2)
    const name = within(screen.getByTestId('studio-field-/fields/2/name')).getByRole('textbox')
    await userEvent.clear(name)
    await userEvent.type(name, 'remark')
    await chooseOption(text('shell.studio.entity.type.integer'), screen.getByTestId('studio-field-/fields/2/type'))
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    expect(screen.getByTestId('studio-migration-field')).toHaveTextContent('note → remark')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.keepData') }))
    expect(screen.getByTestId('studio-migration-field')).toHaveTextContent('remark')
    await userEvent.type(
      screen.getByRole('textbox', { name: text('shell.studio.entity.migration.convertExpression') }),
      'length(remark)',
    )
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.migration.addConvert') }))

    await screen.findByTestId('studio-saved')
    expect(migrationChanges(fetchMock)).toEqual([
      { type: 'renameField', from: 'note', to: 'remark' },
      { type: 'convert', field: 'remark', value: 'length(remark)' },
    ])
  })

  it('asks nothing for a child-collection field', async () => {
    const withCollection = {
      ...designed,
      fields: [...designed.fields, { name: 'lines', type: 'child-collection', target: 'InvoiceLine' }],
    }
    const { fetchMock } = stubResource(designedItem, withCollection)
    renderResource(designedItem)

    await entityFieldAction(3, text('shell.studio.entity.removeField'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(requests(fetchMock, 'PATCH')).toBe(1)
    expect(requests(fetchMock, 'POST')).toBe(0)
  })

  it('sends nothing and keeps the draft when the answer to a rename is Cancel', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    await openEntityField(2)
    const name = within(screen.getByTestId('studio-field-/fields/2/name')).getByRole('textbox')
    await userEvent.type(name, 's')
    await doneEntityField()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.cancel') }))

    await waitFor(() => expect(screen.queryByTestId('studio-migration-question')).not.toBeInTheDocument())
    expect(requests(fetchMock, 'PATCH') + requests(fetchMock, 'POST')).toBe(0)
    expect(entityFieldNames()).toEqual(['total', 'code', 'notes'])
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
  })

  it('moves a field up and down', async () => {
    const { fetchMock } = stubResource(designedItem, designed)
    renderResource(designedItem)

    expect(await entityFieldButton(0, text('shell.studio.entity.moveUp'))).toBeDisabled()
    await entityFieldAction(1, text('shell.studio.entity.moveUp'))
    await entityFieldAction(1, text('shell.studio.entity.moveDown'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    // Fields that swap places in an array of the same length are patched item by item, so apply the patch.
    let moved: unknown = designed
    for (const operation of sentPatch(fetchMock)) {
      moved = setAt(moved, operation.path, operation.op === 'remove' ? undefined : operation.value)
    }
    // The first move puts `code` first, the second moves `total` below `note`.
    expect((moved as typeof designed).fields).toEqual([designed.fields[1], designed.fields[2], designed.fields[0]])
  })
})

describe.each(['light', 'dark'] as const)('The JSON view in %s mode', (mode) => {
  describe('with antd styles', () => {
    withAntdStyles()

    it('draws each kind of token in its token colour', async () => {
      localStorage.setItem('axis.themeMode', mode)
      stubResource(pageItem, { ...pageContent, count: 5, visible: true, owner: null })
      renderResource(pageItem, pageNames)
      await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.json') }))
      const view = await jsonView()

      const span = (text: string) =>
        within(view.contentDOM)
          .getAllByText(text, { selector: 'span' })
          .find((element) => element.className !== '')!
      expect(span('"name"')).toHaveStyle({ color: colourTokens.primaryText[mode] })
      expect(span('"MyTasks"')).toHaveStyle({ color: colourTokens.text[mode] })
      expect(span('5')).toHaveStyle({ color: colourTokens.infoText[mode] })
      expect(span('true')).toHaveStyle({ color: colourTokens.warningText[mode] })
      expect(span('null')).toHaveStyle({ color: colourTokens.warningText[mode] })
      expect(span(':')).toHaveStyle({ color: colourTokens.textMuted[mode] })
    })
  })
})

describe('StudioEditor JSON view actions', () => {
  const content = seedContent('Order', [{ id: 'a', values: { code: 'X1', size: 3 } }])

  async function openJsonTab() {
    await screen.findByRole('textbox', { name: 'code' })
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    await jsonView()
  }

  it('shows Find, Format and Copy on the JSON tab only', async () => {
    stub(content)
    renderEditor()
    await screen.findByRole('textbox', { name: 'code' })
    const names = [text('shell.studio.json.find'), text('shell.studio.json.format'), text('shell.copy.copy')]

    for (const name of names) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    await openJsonTab()
    for (const name of names) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    await openFormTab()
    for (const name of names) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('opens the find bar from Find', async () => {
    stub(content)
    renderEditor()
    await openJsonTab()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.json.find') }))

    expect(await screen.findByRole('textbox', { name: text('shell.studio.json.findField') })).toBeInTheDocument()
  })

  it('formats compact JSON on two-space indents and shows no save bar when the data is the same', async () => {
    stub(content)
    renderEditor()
    await openJsonTab()
    const loaded: unknown = JSON.parse(await jsonText())
    await editJson(JSON.stringify(loaded))
    expect(await jsonText()).toBe(JSON.stringify(loaded))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.json.format') }))

    expect(await jsonText()).toBe(JSON.stringify(loaded, null, 2))
    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })

  it('turns Format off while the text is not JSON', async () => {
    stub(content)
    renderEditor()
    await openJsonTab()
    expect(screen.getByRole('button', { name: text('shell.studio.json.format') })).toBeEnabled()

    await editJson('{')

    expect(screen.getByRole('button', { name: text('shell.studio.json.format') })).toBeDisabled()
  })

  it('copies the whole text and says so', async () => {
    stub(content)
    renderEditor()
    await openJsonTab()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    fireEvent.click(screen.getByRole('button', { name: text('shell.copy.copy') }))

    expect(await screen.findByText(text('shell.studio.json.copied'))).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(await jsonText())
  })

  it('says so when the clipboard refuses the copy', async () => {
    stub(content)
    renderEditor()
    await openJsonTab()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    fireEvent.click(screen.getByRole('button', { name: text('shell.copy.copy') }))

    expect(await screen.findByText(text('shell.studio.json.copyFailed'))).toBeInTheDocument()
    warn.mockRestore()
  })
})

describe('StudioEditor problems in the JSON view', () => {
  const roleItem: StudioResourceItem = {
    id: '33333333-3333-4333-8333-333333333333',
    kind: 'role',
    name: 'approver',
    file: 'roles/approver.json',
    version: 'r1',
    usedBy: 0,
  }
  const roleContent = {
    id: roleItem.id,
    kind: 'role',
    name: 'approver',
    formatVersion: 1,
    label: { textKey: 'roles.approver' },
  }

  async function openJsonTab() {
    stubResource(roleItem, roleContent)
    renderResource(roleItem)
    await userEvent.click(await screen.findByRole('tab', { name: text('shell.studio.json') }))
    await jsonView()
  }

  /** The problems the view marks, in text order. */
  function marked(view: EditorView): (Diagnostic & { from: number; to: number })[] {
    const found: (Diagnostic & { from: number; to: number })[] = []
    forEachDiagnostic(view.state, (diagnostic, from, to) => found.push({ ...diagnostic, from, to }))
    return found.sort((a, b) => a.from - b.from)
  }

  /**
   * The JSON view's own count, which is in the tab row. The save bar draws the same count with the same name, so a lookup
   * is kept to the tab row, see docs/reference/studio-resource-form.md#save-bar.
   */
  const problemButton = (name: string) => within(screen.getByRole('tablist')).findByRole('button', { name })

  /** No problem button is in the tab row, whether it counts one problem in words or several by number. */
  const noProblemButton = () => {
    const tabs = within(screen.getByRole('tablist'))
    expect(tabs.queryByRole('button', { name: textPattern('shell.studio.jsonView.problem') })).not.toBeInTheDocument()
    expect(tabs.queryByRole('button', { name: textPattern('shell.studio.jsonView.problems') })).not.toBeInTheDocument()
  }

  /** The JSON view's count, in the tab row, with its number of problems. */
  const problemCount = (count: number) =>
    within(screen.getByRole('tablist')).getByRole('button', { name: text('shell.studio.jsonView.problems', { count }) })

  it('draws the JSON tools all as text, each named by its text', async () => {
    await openJsonTab()
    await editJson('{')
    await problemButton(text('shell.studio.jsonView.problem'))

    for (const name of [
      text('shell.studio.jsonView.problem'),
      text('shell.studio.json.find'),
      text('shell.studio.json.format'),
      text('shell.copy.copy'),
    ]) {
      const button = within(screen.getByRole('tablist')).getByRole('button', { name })
      expect(button.textContent).toBe(name)
      expect(button.querySelector('.anticon')).toBeNull()
    }
  })

  it('counts a syntax error and marks it in words, and shows no count once the text is fixed', async () => {
    await openJsonTab()
    noProblemButton()

    await editJson('{')
    await problemButton(text('shell.studio.jsonView.problem'))
    expect(marked(await jsonView()).map((diagnostic) => diagnostic.message)).toEqual([
      text('shell.studio.jsonView.syntax'),
    ])

    await editJson(JSON.stringify(roleContent, null, 2))
    await waitFor(() => noProblemButton())
  })

  it('keeps Save on for JSON that does not parse, and a click opens the JSON tab at the problem and sends nothing', async () => {
    const fetchMock = stubResource(roleItem, roleContent).fetchMock
    renderResource(roleItem)
    await screen.findByTestId('studio-field-/name')
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    const view = await jsonView()
    await editJson('{')
    await problemButton(text('shell.studio.jsonView.problem'))
    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.form') }))
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    expect(screen.getByRole('tab', { name: text('shell.studio.json') })).toHaveAttribute('aria-selected', 'true')
    const [problem] = marked(view)
    expect(problem.message).toBe(text('shell.studio.jsonView.syntax'))
    await waitFor(() => expect(view.state.selection.main).toMatchObject({ from: problem.from, to: problem.to }))
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(0)
  })

  it('counts a missing required property and words it as an addition', async () => {
    await openJsonTab()
    const { label: _label, ...withoutLabel } = roleContent

    await editJson(JSON.stringify(withoutLabel, null, 2))

    await problemButton(text('shell.studio.jsonView.problem'))
    const [problem] = marked(await jsonView())
    expect(problem.message).toBe(text('shell.studio.jsonView.schema.required', { property: 'label' }))
    // The object has no key, so its opening brace is marked.
    expect([problem.from, problem.to]).toEqual([0, 1])
    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
  })

  it('selects each problem in turn when the count is clicked, and wraps to the first', async () => {
    await openJsonTab()

    await editJson(JSON.stringify({ ...roleContent, name: 5, formatVersion: 2 }, null, 2))

    await userEvent.click(await problemButton(text('shell.studio.jsonView.problems', { count: 2 })))
    const view = await jsonView()
    const [first, second] = marked(view)
    expect(first.message).toBe(text('shell.studio.jsonView.schema.type', { type: 'string' }))
    expect(second.message).toBe(text('shell.studio.jsonView.schema.const', { value: 1 }))
    expect(view.state.selection.main).toMatchObject({ from: first.from, to: first.to })

    await userEvent.click(problemCount(2))
    expect(view.state.selection.main).toMatchObject({ from: second.from, to: second.to })

    await userEvent.click(problemCount(2))
    expect(view.state.selection.main).toMatchObject({ from: first.from, to: first.to })
  })

  it('shows the count on the JSON tab only', async () => {
    await openJsonTab()
    await editJson('{')
    await problemButton(text('shell.studio.jsonView.problem'))

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.form') }))
    noProblemButton()

    await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.json') }))
    await problemButton(text('shell.studio.jsonView.problem'))
  })

  describe('and the save bar', () => {
    const bar = () => screen.getByTestId('studio-save-bar')
    const nameBox = () => within(screen.getByTestId('studio-field-/name')).getByRole('textbox')

    it('counts the JSON problem on the bar, and a click from the Form tab opens the JSON view at it', async () => {
      await openJsonTab()
      await editJson('{')
      await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.form') }))

      await userEvent.click(within(bar()).getByRole('button', { name: text('shell.studio.jsonView.problem') }))

      expect(screen.getByRole('tab', { name: text('shell.studio.json') })).toHaveAttribute('aria-selected', 'true')
      const view = await jsonView()
      await waitFor(() => expect(marked(view)).toHaveLength(1))
      const [problem] = marked(view)
      await waitFor(() => expect(view.state.selection.main).toMatchObject({ from: problem.from, to: problem.to }))
    })

    it('shows the bar for JSON that does not parse, with Undo, Discard and Save on', async () => {
      await openJsonTab()
      expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()

      await editJson('{')

      expect(await screen.findByTestId('studio-save-bar')).toBeInTheDocument()
      expect(within(bar()).getByRole('button', { name: text('shell.studio.undo') })).toBeEnabled()
      expect(within(bar()).getByRole('button', { name: text('shell.studio.discard') })).toBeEnabled()
      expect(within(bar()).getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
    })

    it('keeps Redo on and drops Discard after an edit and Undo', async () => {
      stubResource(roleItem, roleContent)
      renderResource(roleItem)
      await screen.findByTestId('studio-field-/name')
      await userEvent.type(nameBox(), 'x')
      expect(within(bar()).getByRole('button', { name: text('shell.studio.discard') })).toBeEnabled()

      await userEvent.click(within(bar()).getByRole('button', { name: text('shell.studio.undo') }))

      expect(within(bar()).getByRole('button', { name: text('shell.studio.redo') })).toBeEnabled()
      expect(within(bar()).queryByRole('button', { name: text('shell.studio.discard') })).not.toBeInTheDocument()
      expect(within(bar()).getByRole('button', { name: text('shell.studio.save') })).toBeDisabled()
    })

    it('turns the form read-only under a warning while the JSON has an error, and editable once it is fixed', async () => {
      await openJsonTab()
      await editJson('{')

      await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.form') }))
      const warning = await screen.findByTestId('studio-form-read-only')
      expect(warning).toHaveTextContent(text('shell.studio.jsonError.readOnly'))
      expect(nameBox()).toBeDisabled()

      await userEvent.click(within(warning).getByRole('button', { name: text('shell.studio.goToJson') }))
      await editJson(JSON.stringify(roleContent, null, 2))
      await userEvent.click(screen.getByRole('tab', { name: text('shell.studio.form') }))

      expect(screen.queryByTestId('studio-form-read-only')).not.toBeInTheDocument()
      expect(nameBox()).toBeEnabled()
    })

    it('brings the bar for a field edit, Undo restores the field, and Discard puts the loaded data back at once', async () => {
      stubResource(roleItem, roleContent)
      renderResource(roleItem)
      await screen.findByTestId('studio-field-/name')
      const name = nameBox()

      await userEvent.type(name, 'x')
      expect(name).toHaveValue('approverx')
      expect(bar()).toBeInTheDocument()
      await userEvent.click(within(bar()).getByRole('button', { name: text('shell.studio.undo') }))
      expect(name).toHaveValue('approver')

      await userEvent.type(name, 'y')
      await userEvent.click(within(bar()).getByRole('button', { name: text('shell.studio.discard') }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(nameBox()).toHaveValue('approver')
      expect(await screen.findByText(text('shell.studio.discarded'))).toBeInTheDocument()
    })

    it("brings the discarded draft back with the notice's Undo", async () => {
      stubResource(roleItem, roleContent)
      renderResource(roleItem)
      await screen.findByTestId('studio-field-/name')
      const name = nameBox()

      await userEvent.type(name, 'y')
      await userEvent.click(within(bar()).getByRole('button', { name: text('shell.studio.discard') }))
      expect(nameBox()).toHaveValue('approver')

      await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undoDiscard') }))

      expect(nameBox()).toHaveValue('approvery')
      expect(within(bar()).getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
    })

    it('brings the discarded draft back with Ctrl+Z', async () => {
      stubResource(roleItem, roleContent)
      renderResource(roleItem)
      await screen.findByTestId('studio-field-/name')
      const name = nameBox()

      await userEvent.type(name, 'y')
      await userEvent.click(within(bar()).getByRole('button', { name: text('shell.studio.discard') }))
      expect(nameBox()).toHaveValue('approver')

      fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })

      expect(nameBox()).toHaveValue('approvery')
    })
  })
})

const applicationItem: StudioResourceItem = {
  id: '5b0e7d1a-2c3f-4a68-8d9e-1f2a3b4c5d6e',
  kind: 'application',
  name: 'Shop',
  file: 'application.json',
  version: 'a1',
  usedBy: 0,
}

const applicationContent = { id: applicationItem.id, kind: 'application', name: 'Shop', formatVersion: 1 }

/** Serves the application's resource, and answers the catalog route with `catalog`, or with a failure when it is `null`. */
function stubApplication(catalog: unknown) {
  const { fetchMock } = stubResource(applicationItem, applicationContent)
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    input === '/api/studio/catalog'
      ? Promise.resolve(catalog === null ? new Response(null, { status: 500 }) : json(catalog))
      : input.endsWith('/relaxed')
        ? Promise.resolve(json({ items: [] }))
        : input === `${folder}/settings`
          ? Promise.resolve(json({ autoAccept: false }))
          : fetchMock(input, init),
  )
  return fetchMock
}

describe('StudioEditor for the application settings', () => {
  it('draws the auto-accept switch as the last part of the Form tab, after File storage, with no panel', async () => {
    stubApplication({ modules: [], packages: [], timeZones: [] })
    renderResource(applicationItem)

    const part = await screen.findByTestId('studio-section-autoAccept')
    expect(within(part).getByRole('switch', { name: text('shell.studio.autoAccept.label') })).toBeInTheDocument()
    expect(part.previousElementSibling).toHaveAttribute('role', 'separator')
    expect(part.nextElementSibling).toBeNull()
    const fileStorage = screen.getByTestId('studio-section-fileStorage')
    expect(fileStorage.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const element of [part, within(part).getByTestId('studio-auto-accept')]) {
      for (const property of ['background', 'border', 'border-radius', 'padding']) {
        expect(element.style.getPropertyValue(property)).toBe('')
      }
    }
  })

  it('chooses the time zone from the catalog and saves its id', async () => {
    const fetchMock = stubApplication({
      modules: [],
      packages: [],
      timeZones: [{ id: 'Asia/Ho_Chi_Minh', offset: 420 }],
    })
    renderResource(applicationItem)

    const field = await screen.findByTestId('studio-field-/timeZone')
    await waitFor(() => expect(within(field).getByRole('combobox')).toBeVisible())
    await chooseOption('(UTC+07:00) Asia/Ho Chi Minh', field)
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    await screen.findByTestId('studio-saved')
    expect(sentPatch(fetchMock)).toEqual([{ op: 'add', path: '/timeZone', value: 'Asia/Ho_Chi_Minh' }])
  })

  it('keeps the time zone as a text input when the catalog does not load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stubApplication(null)
    renderResource(applicationItem)

    const field = await screen.findByTestId('studio-field-/timeZone')

    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(within(field).getByRole('textbox')).toBeVisible()
    warn.mockRestore()
  })
})
