import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { TextProvider } from '../platform/TextProvider'
import type { StudioMatrixCell, StudioMatrixRole, StudioNames, StudioPolicyMatrix } from '../platform/studio'
import { studioResourceAddress } from '../platform/studioAddress'
import { ThemeModeProvider } from '../platform/theme'
import { buttonVariant, chooseOption, emptyDescription, optionTexts, removeTag } from '../test/antd'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { text } from '../test/texts'
import { StudioPolicyMatrixTable } from './StudioPolicyMatrix'

const sharedPolicyId = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'

function cell(kind: string, target: string, overrides: Partial<StudioMatrixCell> = {}): StudioMatrixCell {
  return { kind, target, actions: [], missingEntityRead: null, grants: [], ...overrides }
}

const entityGrants: StudioMatrixCell['grants'] = [
  {
    policyId: 'p1',
    policy: 'EmployeeAccess',
    index: 0,
    actions: ['read'],
    filter: null,
    fields: null,
    shared: false,
    module: null,
  },
  {
    policyId: sharedPolicyId,
    policy: 'StaffAccess',
    index: 1,
    actions: ['read', 'update'],
    filter: 'record.requester == user.id',
    fields: ['title', 'amount'],
    shared: true,
    module: null,
  },
]

const matrix: StudioPolicyMatrix = {
  targets: [
    {
      kind: 'entity',
      id: 'e1',
      name: 'PurchaseRequest',
      module: null,
      actions: ['read', 'create', 'update', 'delete'],
      entity: null,
    },
    { kind: 'dataSource', id: 'd1', name: 'OpenRequests', module: null, actions: ['read'], entity: 'PurchaseRequest' },
    {
      kind: 'process',
      id: 'pr1',
      name: 'PurchaseApproval',
      module: null,
      actions: ['start', 'inspect', 'cancel', 'retry', 'resolve', 'reassign'],
      entity: null,
    },
    { kind: 'endpoint', id: 'ep1', name: 'Intake', module: null, actions: ['invoke'], entity: null },
  ],
  roles: [
    {
      id: 'r1',
      name: 'employee',
      accessPolicy: { name: 'EmployeeAccess', id: 'p1' },
      editable: true,
      readOnlyReason: null,
      cells: [
        cell('entity', 'PurchaseRequest', {
          actions: ['read', 'update'],
          grants: entityGrants,
        }),
        cell('dataSource', 'OpenRequests', { missingEntityRead: 'PurchaseRequest' }),
        cell('process', 'PurchaseApproval'),
        cell('endpoint', 'Intake'),
      ],
    },
    {
      id: 'r2',
      name: 'manager',
      accessPolicy: { name: 'EmployeeAccess', id: 'p1' },
      editable: false,
      readOnlyReason: 'accessPolicyShared',
      cells: [
        cell('entity', 'PurchaseRequest', { actions: ['read', 'update'], grants: entityGrants }),
        cell('dataSource', 'OpenRequests'),
        cell('process', 'PurchaseApproval'),
        cell('endpoint', 'Intake'),
      ],
    },
  ],
}

const application = 'Shop'
const policyUrl = `/api/studio/apps/${application}/resources/p1`

const policyContent = {
  id: 'p1',
  kind: 'policy',
  name: 'EmployeeAccess',
  formatVersion: 1,
  roles: ['employee'],
  grants: [
    { entity: 'PurchaseRequest', actions: ['read'] },
    { process: 'PurchaseApproval', actions: ['start'] },
    { entity: 'PurchaseRequest', actions: ['update'], fields: ['title'] },
  ],
}

const names = {
  entities: [{ id: 'e1', name: 'PurchaseRequest', module: null, fields: [{ name: 'title', type: 'text' }] }],
  rules: [],
} as unknown as StudioNames

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Stubs the policy read and the patch. `patchStatus` 409 makes the patch a conflict. */
function stubFetch(content: unknown = policyContent, patchStatus = 200) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === policyUrl && init?.method === 'PATCH') {
      return patchStatus === 409 ? new Response(null, { status: 409 }) : json({ version: 'v2', diagnostics: [] })
    }
    if (input === policyUrl) {
      return json({
        id: 'p1',
        kind: 'policy',
        name: 'EmployeeAccess',
        file: 'policies/employee-access.json',
        version: 'v1',
        usedBy: 0,
        content,
      })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function patches(fetchMock: ReturnType<typeof stubFetch>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
}

function renderMatrix(overrides: Partial<StudioPolicyMatrix> = {}, texts: Record<string, string> = platformEnglish) {
  const onWritten = vi.fn()
  render(
    <MemoryRouter>
      <ThemeModeProvider>
        <TextProvider catalogs={[{ texts, fallbackTexts: platformEnglish }]} development={false}>
          <StudioPolicyMatrixTable
            application={application}
            matrix={{ ...matrix, ...overrides }}
            names={names}
            policyAddressOf={(id) => studioResourceAddress(application, id)}
            onWritten={onWritten}
          />
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
  return { onWritten }
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe.each([
  {
    locale: 'English',
    texts: platformEnglish,
    filter: 'Filter',
    column: 'Column',
    plain: 'Entity',
    moduleHeader: 'Entity, from approvals',
    option: 'Entity PurchaseRequest',
    moduleOption: 'Entity PurchaseRequest, from approvals',
  },
  {
    locale: 'Vietnamese',
    texts: platformVietnamese,
    filter: 'Lọc',
    column: 'Cột',
    plain: 'Đối tượng',
    moduleHeader: 'Đối tượng, từ approvals',
    option: 'Đối tượng PurchaseRequest',
    moduleOption: 'Đối tượng PurchaseRequest, từ approvals',
  },
])('StudioPolicyMatrixTable names a target by its kind in $locale', (labels) => {
  it('names a plain target by its kind alone, and its filter option by kind and name', async () => {
    renderMatrix({}, labels.texts)

    // The table draws a column's header more than once, so take the first match.
    expect(screen.getAllByText(labels.plain)[0]).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: labels.filter }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: labels.column }))
    expect(optionTexts()).toContain(labels.option)
  })

  it('names a module target by its kind and module, in its header and its filter option', async () => {
    renderMatrix({ targets: [{ ...matrix.targets[0], module: 'approvals' }] }, labels.texts)

    expect(screen.getAllByText(labels.moduleHeader)[0]).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: labels.filter }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: labels.column }))
    expect(optionTexts()).toContain(labels.moduleOption)
  })
})

describe.each(['light', 'dark'])('StudioPolicyMatrixTable in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('lists the combined actions of a role on a target', () => {
    renderMatrix()

    const actions = within(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))
    expect(actions.getByText('read')).toBeInTheDocument()
    expect(actions.getByText('update')).toBeInTheDocument()
  })

  it('offers the Role and each target by its name and kind, and filters the roles', async () => {
    renderMatrix()
    expect(screen.getByTestId('studio-matrix-cell-manager-entity-PurchaseRequest')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') }))
    expect(optionTexts()).toContain('Role')
    expect(optionTexts()).toContain('Entity PurchaseRequest')
    await chooseOption('Role')
    await pick('Operator', 0, 'is')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') }), 'employee')
    await clickInDialog('Apply')

    expect(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-matrix-cell-manager-entity-PurchaseRequest')).not.toBeInTheDocument()
  })

  it('marks a shared grant and links its Open policy to the policy', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))

    const grants = screen.getAllByTestId('studio-matrix-grant')
    expect(grants).toHaveLength(1)
    expect(within(grants[0]).getByText(text('shell.studio.matrix.shared'))).toBeInTheDocument()
    expect(within(grants[0]).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(grants[0]).getByRole('link', { name: text('shell.studio.matrix.openPolicy') })).toHaveAttribute(
      'href',
      studioResourceAddress(application, sharedPolicyId),
    )
    expect(
      within(grants[0]).queryByRole('button', { name: text('shell.studio.matrix.openPolicy') }),
    ).not.toBeInTheDocument()
  })

  it('tags a module grant with its module and offers no link to open its policy', async () => {
    renderMatrix({
      roles: [
        {
          ...matrix.roles[1],
          cells: [
            cell('entity', 'PurchaseRequest', {
              actions: ['read'],
              grants: [
                {
                  policyId: 'm1',
                  policy: 'approvals/ApproverAccess',
                  index: 0,
                  actions: ['read'],
                  filter: null,
                  fields: null,
                  shared: true,
                  module: 'approvals',
                },
              ],
            }),
            cell('dataSource', 'OpenRequests'),
            cell('process', 'PurchaseApproval'),
            cell('endpoint', 'Intake'),
          ],
        },
      ],
    })

    await userEvent.click(screen.getByTestId('studio-matrix-cell-manager-entity-PurchaseRequest'))

    const grant = screen.getByTestId('studio-matrix-grant')
    expect(within(grant).getByText('approvals/ApproverAccess')).toBeInTheDocument()
    expect(within(grant).getByText(text('shell.studio.matrix.shared'))).toBeInTheDocument()
    expect(within(grant).getByText('approvals')).toBeInTheDocument()
    expect(within(grant).queryByRole('link', { name: text('shell.studio.matrix.openPolicy') })).not.toBeInTheDocument()
  })

  it('shows the filter and the fields of a grant of a read-only row, and all fields when none are listed', async () => {
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-manager-entity-PurchaseRequest'))

    const grants = screen.getAllByTestId('studio-matrix-grant')
    expect(within(grants[0]).getByText(text('shell.studio.matrix.noFilter'))).toBeInTheDocument()
    expect(within(grants[0]).getByText(text('shell.studio.matrix.allFields'))).toBeInTheDocument()
    expect(within(grants[1]).getByText('record.requester == user.id')).toBeInTheDocument()
    expect(within(grants[1]).getByText('title')).toBeInTheDocument()
    expect(within(grants[1]).getByText('amount')).toBeInTheDocument()
    expect(within(grants[1]).queryByText(text('shell.studio.matrix.allFields'))).not.toBeInTheDocument()
  })

  it('draws the record filter of an editable grant as a labelled field with its help', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))

    const grants = screen.getAllByTestId('studio-matrix-own-grant')
    expect(grants).toHaveLength(2)
    for (const grant of grants) {
      expect(within(grant).getByText(text('shell.studio.field.policy.grants.filter')).tagName).toBe('LABEL')
      expect(
        within(grant).getByText(platformEnglish['shell.studio.field.policy.grants.filter.help']),
      ).toBeInTheDocument()
    }
  })

  it('draws the actions of an editable grant as a group named Actions and its fields picker as a Fields field, each with help', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))

    for (const grant of screen.getAllByTestId('studio-matrix-own-grant')) {
      const group = within(grant).getByRole('group', {
        name: text('shell.studio.field.policy.grants.actions'),
        description: platformEnglish['shell.studio.field.policy.grants.actions.help'],
      })
      expect(within(group).getByRole('checkbox', { name: 'read' })).toBeInTheDocument()
      expect(
        within(grant).getByRole('combobox', {
          name: text('shell.studio.field.policy.grants.fields'),
          description: platformEnglish['shell.studio.field.policy.grants.fields.help'],
        }),
      ).toBeInTheDocument()
    }
  })

  it('offers no checkbox and no Add grant on a read-only row', async () => {
    const fetchMock = stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-manager-entity-PurchaseRequest'))

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.studio.matrix.addGrant') })).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('draws Add grant as a secondary button on the title row of the grants panel', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))
    const panel = screen.getByRole('region', { name: 'Grants of employee on PurchaseRequest' })
    const addGrant = await within(panel).findByRole('button', { name: text('shell.studio.matrix.addGrant') })

    expect(buttonVariant(addGrant)).toBe('outlined')
    expect(buttonVariant(addGrant)).not.toBe('text')
  })

  it('says a cell has no grant', async () => {
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-manager-dataSource-OpenRequests'))

    expect(emptyDescription('This role has no grant here.')).toBeInTheDocument()
  })

  it('says an editable role has no own grant on a cell it grants nothing on', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-endpoint-Intake'))

    expect(
      emptyDescription('This role has no grant here.', screen.getByTestId('studio-matrix-own-grants')),
    ).toBeInTheDocument()
  })

  it('shows no own-grant empty text under a shared grant of an editable row', async () => {
    stubFetch()
    renderMatrix({
      roles: [
        {
          ...matrix.roles[0],
          cells: matrix.roles[0].cells.map((item) =>
            item.target === 'Intake'
              ? cell('endpoint', 'Intake', {
                  actions: ['invoke'],
                  grants: [
                    {
                      policyId: sharedPolicyId,
                      policy: 'StaffAccess',
                      index: 0,
                      actions: ['invoke'],
                      filter: null,
                      fields: null,
                      shared: true,
                      module: null,
                    },
                  ],
                })
              : item,
          ),
        },
      ],
    })

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-endpoint-Intake'))

    const own = await screen.findByTestId('studio-matrix-own-grants')
    expect(within(screen.getByTestId('studio-matrix-grant')).getByText('StaffAccess')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('studio-matrix-grant')).getByText(text('shell.studio.matrix.shared')),
    ).toBeInTheDocument()
    expect(within(own).queryByText(text('shell.studio.matrix.noGrants'))).not.toBeInTheDocument()
  })

  it('offers only the actions a process takes', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))

    const group = await screen.findByTestId('studio-matrix-actions')
    expect(
      within(group)
        .getAllByRole('checkbox')
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['start', 'inspect', 'cancel', 'retry', 'resolve', 'reassign'])
    expect(within(group).getByRole('checkbox', { name: 'start' })).toBeChecked()
    expect(within(group).getByRole('checkbox', { name: 'inspect' })).not.toBeChecked()
  })

  it('offers no start on an entity, and only invoke on an endpoint', async () => {
    stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))
    const groups = await screen.findAllByTestId('studio-matrix-actions')

    expect(groups).toHaveLength(2)
    for (const group of groups) {
      expect(
        within(group)
          .getAllByRole('checkbox')
          .map((box) => (box as HTMLInputElement).value),
      ).toEqual(['read', 'create', 'update', 'delete', 'export', 'import'])
      expect(within(group).queryByRole('checkbox', { name: 'start' })).not.toBeInTheDocument()
    }

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-endpoint-Intake'))
    await screen.findByRole('button', { name: text('shell.studio.matrix.addGrant') })
    expect(screen.queryByTestId('studio-matrix-actions')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.addGrant') }))
    expect(screen.getAllByRole('checkbox').map((box) => (box as HTMLInputElement).value)).toEqual(['invoke'])
  })

  it('says that the grants are loading while the access policy loads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string) => (input === policyUrl ? new Promise<Response>(() => {}) : Promise.resolve(json({})))),
    )
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))

    expect(
      within(await screen.findByRole('region', { name: 'Grants of employee on PurchaseRequest' })).getByText(
        text('shell.studio.matrix.grantsLoading'),
      ),
    ).toBeVisible()
  })

  it('sends one patch with the loaded version that changes only the edited grant', async () => {
    const fetchMock = stubFetch()
    const { onWritten } = renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    const group = await screen.findByTestId('studio-matrix-actions')
    await userEvent.click(within(group).getByRole('checkbox', { name: 'inspect' }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    await waitFor(() => expect(onWritten).toHaveBeenCalled())
    expect(onWritten.mock.calls[0]).toEqual([[], undefined])
    const sent = patches(fetchMock)
    expect(sent).toHaveLength(1)
    const [url, init] = sent[0]
    expect(url).toBe(policyUrl)
    expect(new Headers(init!.headers).get('If-Match')).toBe('"v1"')
    expect(JSON.parse(init!.body as string)).toEqual([
      { op: 'replace', path: '/grants/1/actions', value: ['start', 'inspect'] },
    ])
    expect(await screen.findByTestId('studio-matrix-saved')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: text('shell.studio.matrix.save') })).toBeDisabled())
  })

  it('names an added grant with a name no other grant of the policy has, ignoring case', async () => {
    const content = {
      ...policyContent,
      grants: [{ name: 'PurchaseApproval1', process: 'PurchaseApproval', actions: ['start'] }, ...policyContent.grants],
    }
    const fetchMock = stubFetch(content)
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.matrix.addGrant') }))
    const names = screen.getAllByTestId('studio-matrix-grant-name')
    expect(names.map((name) => name.textContent)).toEqual(['PurchaseApproval1', 'purchaseApproval2'])
    expect(within(screen.getAllByTestId('studio-matrix-own-grant')[2]).queryByRole('textbox')).not.toBeInTheDocument()
    const added = screen.getAllByTestId('studio-matrix-own-grant')[2]
    await userEvent.click(within(added).getByRole('checkbox', { name: 'start' }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    const sent = JSON.parse(patches(fetchMock)[0][1]!.body as string)
    expect(sent).toEqual([
      {
        op: 'replace',
        path: '/grants',
        value: [...content.grants, { name: 'purchaseApproval2', process: 'PurchaseApproval', actions: ['start'] }],
      },
    ])
  })

  it('keeps an action the target does not accept and shows a warning for it', async () => {
    const content = { ...policyContent, grants: [{ process: 'PurchaseApproval', actions: ['read', 'start'] }] }
    const fetchMock = stubFetch(content)
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    const group = await screen.findByTestId('studio-matrix-actions')
    expect(screen.getByText('read does not apply here')).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('checkbox', { name: 'cancel' }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(JSON.parse(patches(fetchMock)[0][1]!.body as string)).toEqual([
      { op: 'replace', path: '/grants/0/actions', value: ['start', 'cancel', 'read'] },
    ])
  })

  it('warns on each action the target does not accept', async () => {
    stubFetch({ ...policyContent, grants: [{ process: 'PurchaseApproval', actions: ['read', 'export', 'start'] }] })
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    await screen.findByTestId('studio-matrix-actions')

    expect(screen.getByText('read does not apply here')).toBeInTheDocument()
    expect(screen.getByText('export does not apply here')).toBeInTheDocument()
  })

  it('says that the policy of an editable role could not be loaded, and names the policy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    )
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))

    expect(await screen.findByText('The policy EmployeeAccess could not be loaded.')).toBeVisible()
  })

  it('removes the field list when the last field is cleared', async () => {
    const fetchMock = stubFetch()
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest'))
    await screen.findAllByTestId('studio-matrix-actions')
    const own = screen.getAllByTestId('studio-matrix-own-grant')
    await removeTag(own[1], 'title')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(JSON.parse(patches(fetchMock)[0][1]!.body as string)).toEqual([{ op: 'remove', path: '/grants/2/fields' }])
  })

  it('keeps Save on while a grant has no action, and a click shows what to fix, focuses it and sends nothing', async () => {
    const fetchMock = stubFetch({ ...policyContent, grants: [{ process: 'PurchaseApproval', actions: ['start'] }] })
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    const group = await screen.findByTestId('studio-matrix-actions')
    expect(screen.getByRole('button', { name: text('shell.studio.matrix.removeGrant') })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: text('shell.studio.matrix.removeGrant') }).querySelector('.anticon-delete'),
    ).not.toBeNull()
    expect(screen.queryByTestId('studio-matrix-actions-required')).toBeNull()

    await userEvent.click(within(group).getByRole('checkbox', { name: 'start' }))
    expect(screen.getByRole('button', { name: text('shell.studio.matrix.save') })).toBeEnabled()
    expect(screen.queryByTestId('studio-matrix-actions-required')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    expect(screen.getByTestId('studio-matrix-actions-required')).toHaveTextContent(
      text('shell.studio.matrix.actionsRequired'),
    )
    expect(group).toHaveAttribute('aria-describedby', screen.getByTestId('studio-matrix-actions-required').id)
    expect(within(group).getAllByRole('checkbox')[0]).toHaveFocus()
    expect(patches(fetchMock)).toHaveLength(0)

    await userEvent.click(within(group).getByRole('checkbox', { name: 'retry' }))
    expect(screen.queryByTestId('studio-matrix-actions-required')).toBeNull()
    expect(screen.getByRole('button', { name: text('shell.studio.matrix.save') })).toBeEnabled()
  })

  it('focuses the first grant that has no action, and sends the save once every grant has one', async () => {
    const fetchMock = stubFetch({ ...policyContent, grants: [{ process: 'PurchaseApproval', actions: ['start'] }] })
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    await screen.findByTestId('studio-matrix-actions')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.addGrant') }))
    expect(screen.getByRole('button', { name: text('shell.studio.matrix.save') })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    const grants = screen.getAllByTestId('studio-matrix-own-grant')
    expect(grants).toHaveLength(2)
    expect(within(grants[0]).queryByTestId('studio-matrix-actions-required')).toBeNull()
    expect(within(grants[1]).getByTestId('studio-matrix-actions-required')).toBeVisible()
    expect(within(grants[1]).getAllByRole('checkbox')[0]).toHaveFocus()
    expect(patches(fetchMock)).toHaveLength(0)
    expect(screen.getAllByRole('button', { name: text('shell.studio.matrix.removeGrant') })[0]).toBeEnabled()
    expect(
      screen
        .getAllByRole('button', { name: text('shell.studio.matrix.removeGrant') })[0]
        .querySelector('.anticon-delete'),
    ).not.toBeNull()

    await userEvent.click(within(grants[1]).getAllByRole('checkbox')[0])
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
  })

  it('shows the conflict message on a 409, keeps the draft and reloads on request', async () => {
    const fetchMock = stubFetch(policyContent, 409)
    renderMatrix()

    await userEvent.click(screen.getByTestId('studio-matrix-cell-employee-process-PurchaseApproval'))
    const group = await screen.findByTestId('studio-matrix-actions')
    await userEvent.click(within(group).getByRole('checkbox', { name: 'cancel' }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    expect(await screen.findByTestId('studio-matrix-conflict')).toHaveTextContent('Someone else changed this policy')
    expect(within(screen.getByTestId('studio-matrix-actions')).getByRole('checkbox', { name: 'cancel' })).toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.reload') }))
    await waitFor(() => expect(screen.queryByTestId('studio-matrix-conflict')).not.toBeInTheDocument())
    expect(
      within(await screen.findByTestId('studio-matrix-actions')).getByRole('checkbox', { name: 'cancel' }),
    ).not.toBeChecked()
    expect(fetchMock.mock.calls.filter(([url, init]) => url === policyUrl && init?.method === undefined)).toHaveLength(
      2,
    )
  })

  it('creates the access policy for a role that has none', async () => {
    const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        return json(
          {
            id: body.id,
            kind: 'policy',
            name: body.name,
            file: 'policies/tester-access.json',
            version: 'c1',
            usedBy: 0,
            diagnostics: [],
          },
          201,
        )
      }
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const roles: StudioMatrixRole[] = [
      {
        ...matrix.roles[0],
        id: 'r9',
        name: 'tester',
        accessPolicy: { name: 'TesterAccess', id: null },
        cells: matrix.roles[0].cells.map((item) => ({ ...item, grants: [] })),
      },
    ]
    const { onWritten } = renderMatrix({ roles })

    await userEvent.click(screen.getByTestId('studio-matrix-cell-tester-process-PurchaseApproval'))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.matrix.addGrant') }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'start' }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.matrix.save') }))

    await waitFor(() => expect(onWritten).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string)
    expect(body).toMatchObject({
      kind: 'policy',
      name: 'TesterAccess',
      formatVersion: 1,
      roles: ['tester'],
      grants: [{ name: 'purchaseApproval1', process: 'PurchaseApproval', actions: ['start'] }],
    })
    expect(onWritten.mock.calls[0][1]).toMatchObject({ id: body.id, version: 'c1' })
  })

  it('shows why a row cannot be edited', () => {
    renderMatrix()

    expect(screen.getByTestId('studio-matrix-readonly-manager')).toHaveTextContent(
      "This role's access policy EmployeeAccess also names other roles, so change its grants in that policy.",
    )
    expect(screen.queryByTestId('studio-matrix-readonly-employee')).not.toBeInTheDocument()
  })

  it('warns that a data source cell lacks the read of its entity and names it', () => {
    renderMatrix()

    const warning = within(screen.getByTestId('studio-matrix-cell-employee-dataSource-OpenRequests')).getByTestId(
      'studio-matrix-missing-read',
    )
    expect(warning).toHaveTextContent('Needs read on PurchaseRequest')
  })
})

describe('StudioPolicyMatrixTable reasons', () => {
  it('shows the raw code of a reason it has no text for', () => {
    const roles: StudioMatrixRole[] = [{ ...matrix.roles[1], readOnlyReason: 'somethingNew' }]
    render(
      <MemoryRouter>
        <ThemeModeProvider>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <StudioPolicyMatrixTable
              application={application}
              matrix={{ ...matrix, roles }}
              names={null}
              policyAddressOf={(id) => studioResourceAddress(application, id)}
              onWritten={vi.fn()}
            />
          </TextProvider>
        </ThemeModeProvider>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('studio-matrix-readonly-manager')).toHaveTextContent('somethingNew')
  })
})
