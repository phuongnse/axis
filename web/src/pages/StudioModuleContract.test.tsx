import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { designTokensFor } from '../platform/designTokens'
import { TextProvider } from '../platform/TextProvider'
import { StudioConnectionContext } from '../platform/studioConnection'
import { ThemeModeProvider } from '../platform/theme'
import { buttonColor, buttonVariant, chooseOption, dialogBox, formItem } from '../test/antd'
import { followLink, renderGuarded } from '../test/leaveGuard'
import { expectSmallTable } from '../test/smallTable'
import { text } from '../test/texts'
import type { StudioDiagnostic, StudioResource } from '../platform/studio'
import { PlatformContext, type Platform } from './context'
import { StudioModuleContract } from './StudioModuleContract'
import { NoticeProvider } from '../platform/NoticeProvider'

afterEach(() => vi.unstubAllGlobals())

const contract = {
  entity: 'Checklist',
  lifecycle: {
    field: 'status',
    states: [{ name: 'open', initial: true, deletable: true }, { name: 'checked' }, { name: 'closed' }],
    transitions: [
      { name: 'check', from: ['open'], to: 'checked', guard: 'accountableUser() != null' },
      { name: 'reopen', from: ['checked'], to: 'open' },
      { name: 'close', from: ['checked'], to: 'closed' },
    ],
  },
  validations: [{ name: 'titleSet', expression: "title != ''", field: 'title' }],
  effects: [{ name: 'followUpCreated', on: 'close', create: { entity: 'Checklist', values: {} } }],
  ceiling: {
    slots: { reviewer: [{ actions: ['read'] }] },
    others: [{ actions: ['read', 'update'], fields: ['status'], filter: "status == 'open'" }],
  },
}

function renderView(response: Response, locale = 'en') {
  const fetchMock = vi.fn(async (_input: string) => response)
  vi.stubGlobal('fetch', fetchMock)
  render(
    <MemoryRouter>
      <NoticeProvider>
        <ThemeModeProvider>
          <PlatformContext.Provider value={{ current: { locale, texts: {} } } as Platform}>
            <TextProvider
              catalogs={[
                { texts: locale === 'vi' ? platformVietnamese : platformEnglish, fallbackTexts: platformEnglish },
              ]}
              development={false}
            >
              <StudioModuleContract application="Checklist App" module="checklists" id="contract-id" />
            </TextProvider>
          </PlatformContext.Provider>
        </ThemeModeProvider>
      </NoticeProvider>
    </MemoryRouter>,
  )
  return fetchMock
}

function rowTexts(table: HTMLElement) {
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent)
}

describe('StudioModuleContract', () => {
  it('shows the add-only notice, every state in the diagram and every edge', async () => {
    const fetchMock = renderView(
      new Response(
        JSON.stringify({ id: 'contract-id', kind: 'contract', name: 'ChecklistContract', content: contract }),
      ),
    )

    expect(await screen.findByTestId('studio-contract-add-only')).toHaveTextContent('add states and transitions')
    expect(screen.queryByTestId('studio-module-read-only')).toBeNull()
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/api/studio/apps/Checklist%20App/modules/checklists/resources/contract-id',
    )

    const lifecycle = await screen.findByTestId('studio-contract-lifecycle')
    expect(lifecycle).toHaveAccessibleName(text('shell.studio.contract.lifecycle'))
    const open = await within(lifecycle).findByTestId('studio-contract-state-open')
    expect(open).toHaveTextContent(text('shell.studio.contract.initial'))
    expect(open).toHaveTextContent(text('shell.studio.contract.deletable'))
    const checked = within(lifecycle).getByTestId('studio-contract-state-checked')
    expect(checked).not.toHaveTextContent(text('shell.studio.contract.initial'))
    expect(checked).not.toHaveTextContent(text('shell.studio.contract.deletable'))
    expect(within(lifecycle).getByTestId('studio-contract-state-closed')).toBeInTheDocument()

    expect(await within(lifecycle).findByLabelText('open to checked, check, Guard')).toBeInTheDocument()
    expect(within(lifecycle).getByLabelText('checked to open, reopen, No guard')).toBeInTheDocument()
    expect(within(lifecycle).getByLabelText('checked to closed, close, No guard')).toBeInTheDocument()
  })

  it('lists the states, transitions, validations, effects and ceiling entries with their named points', async () => {
    renderView(new Response(JSON.stringify({ id: 'contract-id', kind: 'contract', name: 'C', content: contract })))

    const states = await screen.findByTestId('studio-contract-states')
    expect(rowTexts(states)).toEqual([
      'openInitial and Deletable',
      'checkedChecklist/states/checked/initialChecklist/states/checked/deletable',
      'closedChecklist/states/closed/initialChecklist/states/closed/deletable',
    ])

    expect(rowTexts(screen.getByTestId('studio-contract-transitions'))).toEqual([
      'checkopencheckedaccountableUser() != nullChecklist/transitions/check',
      'reopencheckedopenNo guardChecklist/transitions/reopen',
      'closecheckedclosedNo guardChecklist/transitions/close',
    ])
    expect(rowTexts(screen.getByTestId('studio-contract-validations'))).toEqual([
      "titleSettitletitle != ''Checklist/validations/titleSet",
    ])
    expect(rowTexts(screen.getByTestId('studio-contract-effects'))).toEqual([
      'followUpCreatedcloseChecklistChecklist/effects/followUpCreated',
    ])
    expect(rowTexts(screen.getByTestId('studio-contract-ceiling'))).toEqual([
      'reviewerreadAll fieldsChecklist/ceiling/reviewer',
      "Roles mapped to no slotread and updatestatusstatus == 'open'Checklist/ceiling/others",
    ])
    expect(screen.getByText('Checklist/states/closed/initial')).toBeInTheDocument()
  })

  it('joins the marks and the actions in the list words of the Vietnamese locale', async () => {
    renderView(
      new Response(JSON.stringify({ id: 'contract-id', kind: 'contract', name: 'C', content: contract })),
      'vi',
    )

    const states = await screen.findByTestId('studio-contract-states')
    expect(rowTexts(states)[0]).toContain('Ban đầu và Có thể xóa')
    expect(rowTexts(screen.getByTestId('studio-contract-ceiling'))[1]).toContain('read và update')
  })

  it('puts Add state and Add transition on their heading rows, in the main role, and the tables have no view controls', async () => {
    renderView(
      new Response(
        JSON.stringify({ id: 'contract-id', kind: 'contract', name: 'ChecklistContract', content: contract }),
      ),
    )

    for (const [title, name] of [
      [text('shell.studio.contract.states'), 'Add state'],
      [text('shell.studio.contract.transitions'), 'Add transition'],
    ] as const) {
      const region = await screen.findByRole('region', { name: title })
      const heading = within(region).getByRole('heading', { name: title, level: 2 })
      const add = within(region).getByRole('button', { name })
      // The heading's block and the action sit side by side in the heading row, above the table.
      const row = heading.parentElement!.parentElement!
      expect(row).toContainElement(add)
      expect(buttonColor(add)).toBe('primary')
      expect(buttonVariant(add)).toBe('outlined')
      expect(within(region).queryByTestId('axis-table-actions')).toBeNull()
      expectSmallTable(region)
    }
    for (const testId of ['studio-contract-validations', 'studio-contract-effects', 'studio-contract-ceiling']) {
      expectSmallTable(screen.getByTestId(testId))
    }
  })

  it('shows the Transitions table with its empty message and Add transition while it has no rows', async () => {
    renderView(
      new Response(
        JSON.stringify({
          id: 'contract-id',
          kind: 'contract',
          name: 'ChecklistContract',
          content: { ...contract, lifecycle: { ...contract.lifecycle, transitions: [] } },
        }),
      ),
    )

    const transitions = await screen.findByTestId('studio-contract-transitions')

    expect(within(transitions).getByText(text('shell.table.empty'))).toBeInTheDocument()
    expect(within(transitions).getByRole('button', { name: text('shell.studio.contract.addTransition') })).toBeEnabled()
  })

  it('shows no diagram and no table for a contract without a lifecycle', async () => {
    renderView(
      new Response(
        JSON.stringify({
          id: 'contract-id',
          kind: 'contract',
          name: 'C',
          content: { entity: 'Checklist', validations: contract.validations },
        }),
      ),
    )

    expect(await screen.findByTestId('studio-contract-validations')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-contract-lifecycle')).toBeNull()
    expect(screen.queryByTestId('studio-contract-states')).toBeNull()
    expect(screen.queryByTestId('studio-contract-effects')).toBeNull()
  })

  it('shows the load error when the file does not load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderView(new Response(null, { status: 404 }))

    expect(await screen.findByTestId('studio-resource-load-error')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-module-read-only')).toBeNull()
  })

  describe('adding and removing states and transitions', () => {
    const layer = { id: 'layer-id', file: 'customizations/checklists/ChecklistContract.json', version: 'v1' }
    const withHold = {
      ...contract,
      lifecycle: {
        ...contract.lifecycle,
        states: [...contract.lifecycle.states, { name: 'onHold' }],
        transitions: [...contract.lifecycle.transitions, { name: 'hold', from: ['open'], to: 'onHold' }],
      },
    }
    const layered = {
      id: 'contract-id',
      kind: 'contract',
      name: 'ChecklistContract',
      content: withHold,
      layer,
      marks: [
        { path: '/lifecycle/states/3', mark: 'added' },
        { path: '/lifecycle/transitions/3', mark: 'added' },
      ],
      removed: [],
    }

    function renderLayered(diagnostics: StudioDiagnostic[] = [], mount?: typeof renderGuarded) {
      const fetchMock = vi.fn(async (_input: string, init?: RequestInit) =>
        init?.method === 'PUT'
          ? new Response(JSON.stringify({ file: null, version: null, diagnostics: [] }))
          : new Response(JSON.stringify(layered)),
      )
      vi.stubGlobal('fetch', fetchMock)
      const onWritten = vi.fn()
      const ui = (
        <ThemeModeProvider>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <StudioModuleContract
              application="Checklist App"
              module="checklists"
              id="contract-id"
              diagnostics={diagnostics}
              onWritten={onWritten}
            />
          </TextProvider>
        </ThemeModeProvider>
      )
      const router = mount
        ? mount(ui)
        : render(
            <MemoryRouter>
              <NoticeProvider>{ui}</NoticeProvider>
            </MemoryRouter>,
          ) && undefined
      const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
      return { puts, onWritten, router }
    }

    it('marks an added state and transition Added with Delete, and the module rows have no Delete', async () => {
      renderLayered()

      expect(await screen.findByRole('note', { name: 'onHold, added by this application' })).toBeInTheDocument()
      expect(screen.getByRole('note', { name: 'hold, added by this application' })).toBeInTheDocument()
      // Delete is the trash icon of a row action, and the name cell holds no button.
      expect(screen.getByRole('button', { name: 'Delete onHold' }).querySelector('.anticon-delete')).not.toBeNull()
      expect(screen.getByRole('button', { name: 'Delete hold' }).querySelector('.anticon-delete')).not.toBeNull()
      for (const name of ['onHold', 'hold']) {
        const cell = screen.getByRole('note', { name: `${name}, added by this application` }).closest('td')
        expect(cell?.querySelector('button')).toBeNull()
      }
      expect(screen.queryByRole('button', { name: 'Delete open' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Delete check' })).toBeNull()
      expect(screen.queryByRole('note', { name: 'open, added by this application' })).toBeNull()
      expect(screen.queryByText('Checklist/states/onHold/initial')).toBeNull()
      expect(screen.queryByText('Checklist/transitions/hold')).toBeNull()
      expect(screen.getByText('Checklist/transitions/check')).toBeInTheDocument()
      expect(screen.getByTestId('studio-save')).toBeDisabled()
    })

    it.each([
      ['conflict', 'studio-conflict', new Response(null, { status: 409 })],
      ['failed save', 'studio-save-error', new Response(JSON.stringify({ title: 'Refused.' }), { status: 400 })],
    ])('shows the %s before the add-only notice', async (_name, testId, answer) => {
      renderLayered()
      await userEvent.click(await screen.findByRole('button', { name: 'Delete onHold' }))
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: string, init?: RequestInit) =>
          init?.method === 'PUT' ? answer : new Response(JSON.stringify(layered)),
        ),
      )
      await userEvent.click(screen.getByTestId('studio-save'))

      const message = await screen.findByTestId(testId)
      const addOnly = screen.getByTestId('studio-contract-add-only')
      expect(message.compareDocumentPosition(addOnly) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('shows "Saved." as a notice after Save, not as a label beside it', async () => {
      const { puts } = renderLayered()

      await userEvent.click(await screen.findByRole('button', { name: 'Delete onHold' }))
      await userEvent.click(screen.getByTestId('studio-save'))

      await waitFor(() => expect(puts()).toHaveLength(1))
      expect(await screen.findByText(text('shell.studio.saved'))).toBeInTheDocument()
    })

    it('sends the contract without a removed state to the module save route on Save', async () => {
      const { puts, onWritten } = renderLayered()

      await userEvent.click(await screen.findByRole('button', { name: 'Delete onHold' }))
      expect(screen.queryByRole('note', { name: 'onHold, added by this application' })).toBeNull()
      await userEvent.click(screen.getByTestId('studio-save'))

      await waitFor(() => expect(puts()).toHaveLength(1))
      const [url, init] = puts()[0]
      expect(url).toBe('/api/studio/apps/Checklist%20App/modules/checklists/resources/contract-id')
      expect(new Headers(init?.headers).get('If-Match')).toBe('"v1"')
      const body = JSON.parse(String(init?.body))
      expect(body.lifecycle.states.map((state: { name: string }) => state.name)).toEqual(['open', 'checked', 'closed'])
      expect(body.lifecycle.transitions.map((transition: { name: string }) => transition.name)).toContain('hold')
      await waitFor(() => expect(onWritten).toHaveBeenCalledTimes(1))
    })

    it('adds a state and a transition from the dialogs as unsaved Added rows', async () => {
      renderLayered()

      await userEvent.click(await screen.findByTestId('studio-contract-add-state'))
      const stateDialog = await screen.findByRole('dialog')
      const add = within(stateDialog).getByRole('button', { name: text('shell.studio.addItem') })
      const name = within(stateDialog).getByRole('textbox', { name: text('shell.studio.contract.name') })
      expect(add).toBeEnabled()
      await userEvent.click(add)
      expect(await within(stateDialog).findByText(text('shell.studio.contract.nameRequired'))).toBeInTheDocument()
      expect(name).toHaveFocus()
      expect(screen.queryByRole('note', { name: ', added by this application' })).toBeNull()
      await userEvent.type(name, 'ONHOLD')
      await userEvent.click(add)
      expect(await within(stateDialog).findByText(text('shell.studio.contract.stateNameTaken'))).toBeInTheDocument()
      expect(add).toBeEnabled()
      await userEvent.clear(name)
      await userEvent.type(name, 'review')
      await userEvent.click(
        within(stateDialog).getByRole('checkbox', { name: text('shell.studio.contract.deletable') }),
      )
      await userEvent.click(add)

      expect(await screen.findByRole('note', { name: 'review, added by this application' })).toBeInTheDocument()
      expect(screen.getByTestId('studio-save')).toBeEnabled()
      expect(await screen.findByTestId('studio-contract-state-review')).toHaveTextContent(
        text('shell.studio.contract.deletable'),
      )
    })

    it('draws Initial and Deletable as fields with help, and saves the state with the ticked values', async () => {
      const { puts } = renderLayered()

      await userEvent.click(await screen.findByTestId('studio-contract-add-state'))
      const dialog = await screen.findByRole('dialog')
      const initial = within(dialog).getByRole('checkbox', {
        name: text('shell.studio.contract.initial'),
        description: platformEnglish['shell.studio.contract.initial.help'],
      })
      const deletable = within(dialog).getByRole('checkbox', {
        name: text('shell.studio.contract.deletable'),
        description: platformEnglish['shell.studio.contract.deletable.help'],
      })
      await userEvent.type(within(dialog).getByRole('textbox', { name: text('shell.studio.contract.name') }), 'review')
      await userEvent.click(initial)
      await userEvent.click(deletable)
      await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.addItem') }))
      await userEvent.click(await screen.findByTestId('studio-save'))

      await waitFor(() => expect(puts()).toHaveLength(1))
      const body = JSON.parse(String(puts()[0][1]?.body))
      expect(body.lifecycle.states.find((state: { name: string }) => state.name === 'review')).toEqual({
        name: 'review',
        initial: true,
        deletable: true,
      })
    })

    it('keeps Add transition on, and a click with nothing chosen shows what is missing and adds no row', async () => {
      renderLayered()

      await userEvent.click(await screen.findByTestId('studio-contract-add-transition'))
      const dialog = await screen.findByRole('dialog')
      const add = within(dialog).getByRole('button', { name: text('shell.studio.addItem') })
      expect(add).toBeEnabled()
      await userEvent.click(add)

      expect(await within(dialog).findByText(text('shell.studio.contract.nameRequired'))).toBeInTheDocument()
      expect(within(dialog).getByText(text('shell.studio.contract.fromRequired'))).toBeInTheDocument()
      expect(within(dialog).getByText(text('shell.studio.contract.toRequired'))).toBeInTheDocument()
      expect(within(dialog).getByRole('textbox', { name: text('shell.studio.contract.name') })).toHaveFocus()
      expect(screen.getByTestId('studio-save')).toBeDisabled()
    })

    it('rejects a taken transition name and a To state among the From states, then adds the transition', async () => {
      renderLayered()

      await userEvent.click(await screen.findByTestId('studio-contract-add-transition'))
      const dialog = await screen.findByRole('dialog')
      const add = within(dialog).getByRole('button', { name: text('shell.studio.addItem') })
      await userEvent.type(within(dialog).getByRole('textbox', { name: text('shell.studio.contract.name') }), 'HOLD')
      await chooseOption(
        'open',
        formItem(within(dialog).getByRole('combobox', { name: text('shell.studio.contract.from') })),
      )
      await chooseOption(
        'open',
        formItem(within(dialog).getByRole('combobox', { name: text('shell.studio.contract.to') })),
      )
      await userEvent.click(add)

      expect(await within(dialog).findByText(text('shell.studio.contract.transitionNameTaken'))).toBeInTheDocument()
      expect(within(dialog).getByText(text('shell.studio.contract.toInFrom'))).toBeInTheDocument()
      expect(screen.getByTestId('studio-save')).toBeDisabled()
    })

    it('adds a transition once its fields are right', async () => {
      renderLayered()

      await userEvent.click(await screen.findByTestId('studio-contract-add-transition'))
      const dialog = await screen.findByRole('dialog')
      await userEvent.type(within(dialog).getByRole('textbox', { name: text('shell.studio.contract.name') }), 'park')
      await chooseOption(
        'open',
        formItem(within(dialog).getByRole('combobox', { name: text('shell.studio.contract.from') })),
      )
      await chooseOption(
        'onHold',
        formItem(within(dialog).getByRole('combobox', { name: text('shell.studio.contract.to') })),
      )
      await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.addItem') }))

      expect(await screen.findByRole('note', { name: 'park, added by this application' })).toBeInTheDocument()
      expect(screen.getByTestId('studio-save')).toBeEnabled()
    })

    it('asks before a link leaves an edited contract, and not before one leaves an untouched contract', async () => {
      const router = renderLayered([], renderGuarded).router!
      await screen.findByRole('note', { name: 'onHold, added by this application' })

      await followLink()
      expect(router.state.location.pathname).toBe('/elsewhere')
      await act(() => router.navigate('/studio'))

      await userEvent.click(screen.getByRole('button', { name: 'Delete onHold' }))
      await followLink()

      expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/studio')
    })

    it('shows the diagnostics that name the contract layer and no other', async () => {
      const diagnostic = {
        code: 'AXC0370',
        severity: 'error' as const,
        message: 'The transition enters a protected state.',
        file: layer.file,
        path: '/changes/lifecycle/transitions/3/to',
      }
      renderLayered([
        { ...diagnostic, resourceId: 'layer-id' },
        { ...diagnostic, code: 'AXC0999', resourceId: 'other-id' },
      ])

      const list = await screen.findByTestId('studio-contract-diagnostics')
      expect(list).toHaveTextContent('AXC0370')
      expect(list).toHaveTextContent('The transition enters a protected state.')
      expect(list).not.toHaveTextContent('AXC0999')
    })

    it('shows an error as a danger tag reading "Error" and a warning as an attention tag reading "Warning"', async () => {
      const diagnostic = {
        code: 'AXC0370',
        severity: 'error' as const,
        message: 'The transition enters a protected state.',
        file: layer.file,
        path: '/changes/lifecycle/transitions/3/to',
        resourceId: 'layer-id',
      }
      renderLayered([diagnostic, { ...diagnostic, code: 'AXC0371', severity: 'warning' as const }])

      const list = await screen.findByTestId('studio-contract-diagnostics')
      const [errorItem, warningItem] = within(list).getAllByTestId('studio-problem')
      expect(within(errorItem).getByText(text('shell.studio.problems.severity.error'))).toHaveAttribute(
        'data-tone',
        'danger',
      )
      expect(within(warningItem).getByText(text('shell.studio.problems.severity.warning'))).toHaveAttribute(
        'data-tone',
        'attention',
      )
    })

    it('lists an error before a warning, as the Problems panel does', async () => {
      const diagnostic = {
        code: 'AXC0370',
        severity: 'error' as const,
        message: 'The transition enters a protected state.',
        file: layer.file,
        path: '/changes/lifecycle/transitions/3/to',
        resourceId: 'layer-id',
      }
      renderLayered([{ ...diagnostic, code: 'AXC0371', severity: 'warning' as const }, diagnostic])

      const list = await screen.findByTestId('studio-contract-diagnostics')
      const [first, second] = within(list).getAllByTestId('studio-problem')
      expect(first).toHaveTextContent('AXC0370')
      expect(within(first).getByText(text('shell.studio.problems.severity.error'))).toHaveAttribute(
        'data-tone',
        'danger',
      )
      expect(second).toHaveTextContent('AXC0371')
      expect(within(second).getByText(text('shell.studio.problems.severity.warning'))).toHaveAttribute(
        'data-tone',
        'attention',
      )
    })
  })

  describe('relaxing a point', () => {
    const point = 'Checklist/transitions/check'
    const manifestPath = '/api/studio/apps/Checklist%20App/resources/manifest-id'

    function manifestWith(modules: unknown[]): StudioResource {
      return {
        id: 'manifest-id',
        kind: 'application',
        name: null,
        file: 'application.json',
        version: 'v1',
        usedBy: 0,
        content: { modules },
      }
    }

    function renderRelax(
      manifest: StudioResource,
      patch: Response = new Response(JSON.stringify({ version: 'v2', diagnostics: [] })),
    ) {
      const onManifestSaved = vi.fn()
      const onManifestStale = vi.fn()
      const fetchMock = vi.fn(async (_input: string, init?: RequestInit) =>
        init?.method === 'PATCH'
          ? patch
          : new Response(JSON.stringify({ id: 'contract-id', kind: 'contract', name: 'C', content: contract })),
      )
      vi.stubGlobal('fetch', fetchMock)
      render(
        <MemoryRouter>
          <NoticeProvider>
            <ThemeModeProvider>
              <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
                <StudioConnectionContext.Provider value={{ generation: 0, reconnecting: false, lost: () => {} }}>
                  <StudioModuleContract
                    application="Checklist App"
                    module="checklists"
                    id="contract-id"
                    manifest={manifest}
                    onManifestSaved={onManifestSaved}
                    onManifestStale={onManifestStale}
                  />
                </StudioConnectionContext.Provider>
              </TextProvider>
            </ThemeModeProvider>
          </NoticeProvider>
        </MemoryRouter>,
      )
      const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
      return { fetchMock, patches, onManifestSaved, onManifestStale }
    }

    async function openRelax() {
      await userEvent.click(await screen.findByTestId(`studio-contract-relax-${point}`))
      return screen.findByRole('textbox', { name: text('shell.studio.contract.relaxReason') })
    }

    function okButton() {
      return within(screen.getByRole('dialog')).getByRole('button', { name: text('shell.studio.contract.relax') })
    }

    it('opens the relax dialog at the medium width, since it asks for a reason', async () => {
      renderRelax(manifestWith([{ id: 'checklists', version: '^1.0.0' }]))

      await openRelax()

      expect(dialogBox(screen.getByRole('dialog'))).toHaveStyle({
        width: `${designTokensFor('light').size.dialog.medium}px`,
      })
    })

    it('keeps Relax on, and a click with a blank or whitespace-only reason asks for a reason and sends no write', async () => {
      const { patches } = renderRelax(manifestWith([{ id: 'checklists', version: '^1.0.0' }]))
      const reason = await openRelax()

      expect(okButton()).toBeEnabled()
      await userEvent.click(okButton())
      expect(await screen.findByText(text('shell.studio.contract.relaxReasonRequired'))).toBeInTheDocument()
      expect(reason).toHaveFocus()
      await userEvent.type(reason, '   ')
      await userEvent.click(okButton())

      expect(okButton()).toBeEnabled()
      expect(screen.getByText(text('shell.studio.contract.relaxReasonRequired'))).toBeInTheDocument()
      expect(patches()).toHaveLength(0)
    })

    it('adds the whole relax list for a module without one', async () => {
      const { patches, onManifestSaved } = renderRelax(manifestWith([{ id: 'checklists', version: '^1.0.0' }]))
      await userEvent.type(await openRelax(), '  Small team  ')
      await userEvent.click(okButton())

      await waitFor(() => expect(patches()).toHaveLength(1))
      const [url, init] = patches()[0]
      expect(url).toBe(manifestPath)
      expect(new Headers(init?.headers).get('If-Match')).toBe('"v1"')
      expect(JSON.parse(String(init?.body))).toEqual([
        { op: 'add', path: '/modules/0/relax', value: [{ point, reason: 'Small team' }] },
      ])
      await waitFor(() => expect(onManifestSaved).toHaveBeenCalledTimes(1))
      expect(onManifestSaved.mock.calls[0][0]).toMatchObject({
        version: 'v2',
        content: { modules: [{ id: 'checklists', relax: [{ point, reason: 'Small team' }] }] },
      })
    })

    it('adds one item at the end of an existing relax list', async () => {
      const { patches } = renderRelax(
        manifestWith([
          { id: 'other', version: '^1.0.0' },
          { id: 'checklists', version: '^1.0.0', relax: [{ point: 'Checklist/transitions/close', reason: 'Old' }] },
        ]),
      )
      await userEvent.type(await openRelax(), 'Small team')
      await userEvent.click(okButton())

      await waitFor(() => expect(patches()).toHaveLength(1))
      expect(JSON.parse(String(patches()[0][1]?.body))).toEqual([
        { op: 'add', path: '/modules/1/relax/1', value: { point, reason: 'Small team' } },
      ])
    })

    it('shows the reason of a relaxed point and removes its entry with Undo relax', async () => {
      const { patches } = renderRelax(
        manifestWith([
          {
            id: 'checklists',
            version: '^1.0.0',
            relax: [
              { point: 'Checklist/transitions/close', reason: 'Old' },
              { point, reason: 'Small team' },
            ],
          },
        ]),
      )

      expect(await screen.findByTestId(`studio-contract-relaxed-${point}`)).toHaveTextContent('Relaxed: Small team')
      expect(screen.queryByTestId(`studio-contract-relax-${point}`)).toBeNull()
      await userEvent.click(screen.getByTestId(`studio-contract-undo-relax-${point}`))

      await waitFor(() => expect(patches()).toHaveLength(1))
      expect(JSON.parse(String(patches()[0][1]?.body))).toEqual([{ op: 'remove', path: '/modules/0/relax/1' }])
    })

    it('removes the whole relax list when the last entry is undone', async () => {
      const { patches, onManifestSaved } = renderRelax(
        manifestWith([{ id: 'checklists', version: '^1.0.0', relax: [{ point, reason: 'Small team' }] }]),
      )
      await userEvent.click(await screen.findByTestId(`studio-contract-undo-relax-${point}`))

      await waitFor(() => expect(patches()).toHaveLength(1))
      expect(JSON.parse(String(patches()[0][1]?.body))).toEqual([{ op: 'remove', path: '/modules/0/relax' }])
      await waitFor(() => expect(onManifestSaved).toHaveBeenCalledTimes(1))
      expect(onManifestSaved.mock.calls[0][0].content).toEqual({ modules: [{ id: 'checklists', version: '^1.0.0' }] })
    })

    it('shows no Relax button for a module that application.json does not declare directly', async () => {
      renderRelax(manifestWith([{ id: 'other', version: '^1.0.0' }]))

      expect(await screen.findByTestId('studio-contract-states')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: text('shell.studio.contract.relax') })).toBeNull()
    })

    it('says the file changed on a conflict and asks for it to be loaded again', async () => {
      const { onManifestSaved, onManifestStale } = renderRelax(
        manifestWith([{ id: 'checklists', version: '^1.0.0' }]),
        new Response(null, { status: 409 }),
      )
      await userEvent.type(await openRelax(), 'Small team')
      await userEvent.click(okButton())

      expect(await screen.findByTestId('studio-contract-relax-conflict')).toHaveTextContent(
        'application.json changed since Studio loaded it',
      )
      expect(onManifestStale).toHaveBeenCalledTimes(1)
      expect(onManifestSaved).not.toHaveBeenCalled()
    })
  })
})
