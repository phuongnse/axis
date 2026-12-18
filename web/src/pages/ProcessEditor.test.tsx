import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ConfigProvider } from 'antd'
import { useEffect, useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { designTokensFor } from '../platform/designTokens'
import { TextProvider } from '../platform/TextProvider'
import { setAt } from '../platform/jsonPatch'
import type { StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { loadKindSchema, type JsonSchema } from '../platform/studioSchemas'
import { ThemeModeProvider } from '../platform/theme'
import { useThemeMode } from '../platform/themeMode'
import {
  buttonVariant,
  cards,
  chooseOption,
  chooseRowAction,
  emptyDescription,
  isVerticalFlex,
  openDropdown,
  optionTexts,
  selectRoot,
} from '../test/antd'
import { escapeRegExp } from '../test/textPattern'
import { platformCatalog, text } from '../test/texts'
import { ExpressionCheckContext } from './expressionCheckContext'
import { ProcessEditor } from './ProcessEditor'

const english: Record<string, string> = platformEnglish
const vietnamese: Record<string, string> = platformVietnamese

/** The label and the help of a process field, by the path of its property. */
const label = (path: string) => english[`shell.studio.field.process.${path}`]
const help = (path: string) => english[`shell.studio.field.process.${path}.help`]

/**
 * A pattern for the start of a text. A radio's name also holds its help, so a radio is matched by the start of its label.
 */
function startsWith(value: string): RegExp {
  return new RegExp(`^${escapeRegExp(value)}`)
}

/** Every path of the process file that the editor draws a field or a group for, see docs/reference/studio-resource-form.md#fields. */
const drawnPaths = [
  'name',
  'title',
  'description',
  'startCondition',
  'startCondition.expression',
  'startCondition.message',
  'subject',
  'subject.entity',
  'subject.parameters',
  'entity',
  'parameters',
  'parameters.name',
  'parameters.type',
  'variables',
  'variables.name',
  'variables.type',
  'variables.list',
  'start',
  'steps.name',
  'steps.type',
  'steps.variables',
  'steps.next',
  'steps.otherwise',
  'steps.branches',
  'steps.branches.when',
  'steps.branches.next',
  'steps.branches.label',
  'steps.label',
  'steps.assignee',
  'steps.assignee.mode',
  'steps.assignee.mode.user',
  'steps.assignee.mode.role',
  'steps.assignee.user',
  'steps.assignee.role',
  'steps.form',
  'steps.dueIn',
  'steps.deadline',
  'steps.deadline.after',
  'steps.deadline.next',
  'steps.escalations',
  'steps.escalations.after',
  'steps.escalations.reassign',
  'steps.escalations.reassign.user',
  'steps.escalations.reassign.role',
  'steps.escalations.reassign.mode',
  'steps.escalations.reassign.mode.user',
  'steps.escalations.reassign.mode.role',
  'steps.escalations.notify',
  'steps.escalations.notify.message.values',
  'steps.escalations.notify.open.parameters',
  'steps.escalations.notify.to',
  'steps.escalations.notify.to.kind',
  'steps.escalations.notify.to.kind.user',
  'steps.escalations.notify.to.kind.role',
  'steps.escalations.notify.to.kind.email',
  'steps.escalations.notify.to.user',
  'steps.escalations.notify.to.role',
  'steps.escalations.notify.to.email',
  'steps.escalations.notify.channels',
  'steps.escalations.notify.kind',
  'steps.escalations.notify.kind.info',
  'steps.escalations.notify.kind.warning',
  'steps.escalations.notify.kind.action',
  'steps.escalations.notify.message.subject',
  'steps.escalations.notify.message.body',
  'steps.escalations.notify.open',
  'steps.escalations.notify.open.page',
  'steps.timer',
  'steps.timer.mode',
  'steps.timer.mode.wait',
  'steps.timer.mode.until',
  'steps.wait',
  'steps.until',
  'steps.event',
  'steps.when',
  'steps.timeout',
  'steps.timeout.after',
  'steps.timeout.next',
  'steps.process',
  'steps.subject',
  'steps.outcomes',
  'steps.outcomes.name',
  'steps.outcomes.label',
  'steps.outcomes.next',
  'steps.operation',
  'steps.packageOperation',
  'steps.connector',
  'steps.connector.name',
  'steps.connector.operation',
  'steps.set',
  'steps.fields',
  'steps.entity',
  'steps.input',
  'steps.input.name',
  'steps.input.kind',
  'steps.input.kind.value',
  'steps.input.kind.object',
  'steps.input.kind.list',
  'steps.input.value',
  'steps.input.fields',
  'steps.input.from',
  'steps.output',
  'steps.retry',
  'steps.retry.attempts',
  'steps.retry.backoff',
  'steps.parameters',
  'steps.message.values',
  'steps.open.parameters',
  'steps.to',
  'steps.to.kind',
  'steps.to.kind.user',
  'steps.to.kind.role',
  'steps.to.kind.email',
  'steps.to.user',
  'steps.to.role',
  'steps.to.email',
  'steps.channels',
  'steps.kind',
  'steps.kind.info',
  'steps.kind.warning',
  'steps.kind.action',
  'steps.message.subject',
  'steps.message.body',
  'steps.open',
  'steps.open.page',
]

// The expression editor is CodeMirror. The mock shows the names it is offered, which is what these tests check.
vi.mock('./ExpressionEditor', () => ({
  default: ({ name, options }: { name: string; options: () => { label: string }[] }) => (
    <div
      role="group"
      aria-label={name}
      data-options={options()
        .map((option) => option.label)
        .join(',')}
    />
  ),
}))

const process = {
  id: '4b60c03e-02d0-4329-80c6-75f972190399',
  kind: 'process',
  name: 'PurchaseRequestApproval',
  formatVersion: 1,
  entity: 'PurchaseRequest',
  start: 'submit',
  steps: [
    {
      name: 'submit',
      type: 'operation',
      operation: 'updateRecord',
      set: { status: "'submitted'" },
      next: 'managerApproval',
    },
    {
      name: 'managerApproval',
      type: 'task',
      label: { textKey: 'purchaseRequest.managerApproval' },
      assignee: { user: 'department.manager' },
      form: 'PurchaseRequestReview',
      dueIn: 'P3D',
      hint: 1,
      outcomes: [
        { name: 'approve', label: { textKey: 'task.approve' }, next: 'financeCheck', note: 'x' },
        { name: 'reject', label: { textKey: 'task.reject' }, next: 'gone' },
      ],
    },
    {
      name: 'financeCheck',
      type: 'decision',
      branches: [{ name: 'branch1', when: 'totalAmount >= FinanceThreshold()', next: 'done' }],
      otherwise: 'missing',
    },
    { name: 'done', type: 'end' },
    { name: 'pause', type: 'timer', wait: 'PT1H', next: 'done' },
  ],
}

const names = {
  locales: ['en'],
  entities: [
    {
      id: 'e1',
      name: 'PurchaseRequest',
      module: null,
      fields: [{ name: 'totalAmount', type: 'decimal', target: null, values: null }],
    },
  ],
  dataSources: [],
  processes: [
    { id: 'p1', name: 'OrderFulfilment', entity: 'PurchaseRequest', parameters: [], steps: [] },
    {
      id: 'p2',
      name: 'DailyReminder',
      entity: null,
      parameters: [
        { name: 'daysOverdue', type: 'integer' },
        { name: 'region', type: 'text' },
      ],
      steps: [],
    },
  ],
  rules: [],
  connectors: [],
  events: [
    { id: 'ev1', name: 'PaymentReceived', entity: 'PurchaseRequest', fields: [{ name: 'amount', type: 'decimal' }] },
    { id: 'ev2', name: 'LeaveApproved', entity: 'LeaveRequest', fields: [] },
  ],
  roles: [{ id: 'r1', name: 'finance-reviewer' }],
  sequences: [],
  forms: [
    { id: 'f1', name: 'PurchaseRequestReview' },
    { id: 'f2', name: 'OtherForm' },
  ],
  pages: [],
  texts: ['purchaseRequest.managerApproval', 'task.approve', 'task.reject', 'task.return'].map((key) => ({
    key,
    texts: { en: key },
    usedBy: 1,
  })),
} as unknown as StudioNames

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

let schema: JsonSchema

/** Applies each change to its own copy of the value, as the Studio editor does, and exposes the latest value. */
function renderEditor(value: Record<string, unknown> = process, checked = false, readOnly = false) {
  const latest = { value }
  function Harness() {
    const [draft, setDraft] = useState(value)
    useEffect(() => {
      latest.value = draft
    })
    const editor = (
      <ProcessEditor
        schema={schema}
        value={draft}
        onChange={(pointer, next) => setDraft((current) => setAt(current, pointer, next) as Record<string, unknown>)}
      />
    )
    return checked ? (
      <ExpressionCheckContext.Provider
        value={{ application: 'Shop', resourceId: '4b60c03e', kind: 'process', draft: () => draft, names }}
      >
        {editor}
      </ExpressionCheckContext.Provider>
    ) : (
      editor
    )
  }
  render(
    <MemoryRouter>
      <ThemeModeProvider>
        <ThemeRoot>
          <TextProvider catalogs={[platformCatalog]} development={false}>
            <StudioNamesContext.Provider value={names}>
              <ConfigProvider componentDisabled={readOnly}>
                <Harness />
              </ConfigProvider>
            </StudioNamesContext.Provider>
          </TextProvider>
        </ThemeRoot>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
  return latest
}

function stepOf(latest: { value: Record<string, unknown> }, index: number) {
  return (latest.value.steps as Record<string, unknown>[])[index]
}

beforeAll(async () => {
  const full = (await loadKindSchema('process'))!
  const { start: _start, steps: _steps, ...properties } = full.properties ?? {}
  schema = { ...full, properties, required: full.required?.filter((name) => name !== 'start' && name !== 'steps') }
})

beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ type: 'boolean', diagnostics: [] }), { status: 200 })),
  ),
)

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe.each(['light', 'dark'])('ProcessEditor in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('renders inside the theme root with a block per step and the Add step choice', () => {
    renderEditor()

    const editor = screen.getByTestId('studio-process-editor')
    expect(editor.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    expect(editor).toBeVisible()
    expect(screen.getByRole('textbox', { name: label('name') })).toHaveValue('PurchaseRequestApproval')
    expect(selectRoot(screen.getByRole('combobox', { name: label('start') }))).toBeVisible()
    for (let index = 0; index < process.steps.length; index++) {
      expect(screen.getByTestId(`studio-step-${index}`)).toBeVisible()
    }
    expect(screen.getByTestId('studio-step-2')).toHaveTextContent('financeCheck, decision')
    expect(selectRoot(screen.getByRole('combobox', { name: text('shell.studio.process.addStep') }))).toBeVisible()
  })

  it('tags a transition that names no step as unknown', () => {
    renderEditor()

    const otherwise = screen.getByTestId('studio-field-/steps/2/otherwise')
    expect(within(otherwise).getByTestId('studio-reference-unknown')).toHaveTextContent('missing')
    expect(
      within(screen.getByTestId('studio-field-/steps/2/branches/0/next')).queryByTestId('studio-reference-unknown'),
    ).toBeNull()
    const outcome = screen.getByTestId('studio-field-/steps/1/outcomes/1/next')
    expect(within(outcome).getByTestId('studio-reference-unknown')).toHaveTextContent('gone')
  })

  it('shows the operation panel and points to the JSON view for no property of an operation or a task', () => {
    renderEditor()

    const set = screen.getByTestId('studio-field-/steps/0/set')
    expect(within(set).queryByTestId('studio-json-only')).toBeNull()
    expect(
      within(screen.getByTestId('studio-field-/steps/0/set/status')).getByRole('textbox', {
        name: text('shell.studio.process.expression'),
      }),
    ).toHaveValue("'submitted'")
    expect(screen.getByTestId('studio-field-/steps/0/next')).toBeVisible()
    expect(within(screen.getByTestId('studio-step-1')).queryByTestId('studio-json-only')).toBeNull()
  })

  it('renders the task panel inside the theme root with its fields visible', () => {
    renderEditor()

    const card = screen.getByTestId('studio-step-1')
    expect(card.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    for (const field of [
      '/steps/1/label/textKey',
      '/steps/1/assignee',
      '/steps/1/assignee/user',
      '/steps/1/form',
      '/steps/1/dueIn',
      '/steps/1/outcomes/0/name',
      '/steps/1/outcomes/0/label/textKey',
      '/steps/1/outcomes/0/next',
    ]) {
      expect(within(card).getByTestId(`studio-field-${field}`)).toBeVisible()
    }
    expect(within(card).getByRole('textbox', { name: label('steps.dueIn') })).toHaveValue('P3D')
    expect(
      within(card).getByRole('radio', {
        name: startsWith(text('shell.studio.field.process.steps.assignee.mode.user')),
      }),
    ).toBeChecked()
    expect(within(card).getByRole('button', { name: text('shell.studio.process.addOutcome') })).toBeVisible()
  })

  it('edits a task through its own fields and keeps the keys the panel does not show', async () => {
    const latest = renderEditor()
    const field = (pointer: string) => screen.getByTestId(`studio-field-${pointer}`)

    await chooseOption('task.return', field('/steps/1/label/textKey'))
    await chooseOption('OtherForm', field('/steps/1/form'))
    await userEvent.clear(within(field('/steps/1/outcomes/0/name')).getByRole('textbox'))
    await userEvent.type(within(field('/steps/1/outcomes/0/name')).getByRole('textbox'), 'accept')
    await chooseOption('task.return', field('/steps/1/outcomes/0/label/textKey'))
    await chooseOption('done', field('/steps/1/outcomes/0/next'))
    await userEvent.click(
      within(screen.getByTestId('studio-step-1')).getByRole('button', {
        name: text('shell.studio.process.addOutcome'),
      }),
    )
    expect((stepOf(latest, 1).outcomes as unknown[]).length).toBe(3)
    await chooseRowAction(field('/steps/1/outcomes/1'), text('shell.studio.process.removeOutcome'))
    expect((stepOf(latest, 1).outcomes as unknown[])[1]).toEqual({ name: '', label: { textKey: '' }, next: '' })
    await chooseRowAction(field('/steps/1/outcomes/1'), text('shell.studio.process.removeOutcome'))

    expect(stepOf(latest, 1)).toEqual({
      name: 'managerApproval',
      type: 'task',
      label: { textKey: 'task.return' },
      assignee: { user: 'department.manager' },
      form: 'OtherForm',
      dueIn: 'P3D',
      hint: 1,
      outcomes: [{ name: 'accept', label: { textKey: 'task.return' }, next: 'done', note: 'x' }],
    })

    await userEvent.type(within(field('/steps/1/dueIn')).getByRole('textbox'), 'X')
    expect(stepOf(latest, 1).dueIn).toBe('P3DX')
    await userEvent.clear(within(field('/steps/1/dueIn')).getByRole('textbox'))
    expect(stepOf(latest, 1)).not.toHaveProperty('dueIn')
  })

  it('switches the assignee between a user and a role and keeps only the chosen key', async () => {
    const latest = renderEditor()
    const card = screen.getByTestId('studio-step-1')

    const switchTo = (name: string) =>
      userEvent.click(within(card).getByRole('radio', { name: new RegExp(`^${escapeRegExp(name)}`) }))

    await switchTo(text('shell.studio.field.process.steps.assignee.mode.role'))
    expect(stepOf(latest, 1).assignee).toEqual({ role: '' })
    await chooseOption('finance-reviewer', screen.getByTestId('studio-field-/steps/1/assignee/role'))
    expect(stepOf(latest, 1).assignee).toEqual({ role: 'finance-reviewer' })
    expect(screen.queryByTestId('studio-field-/steps/1/assignee/user')).toBeNull()

    await switchTo(text('shell.studio.field.process.steps.assignee.mode.user'))
    expect(stepOf(latest, 1).assignee).toEqual({ user: '' })
    expect(screen.queryByTestId('studio-field-/steps/1/assignee/role')).toBeNull()
    await userEvent.type(within(screen.getByTestId('studio-field-/steps/1/assignee/user')).getByRole('textbox'), 'a')
    expect(stepOf(latest, 1).assignee).toEqual({ user: 'a' })
  })

  it('describes the assignee role picker by its label and help', () => {
    renderEditor({
      ...process,
      steps: process.steps.map((step, index) =>
        index === 1 ? { ...step, assignee: { role: 'finance-reviewer' } } : step,
      ),
    })

    expect(
      within(screen.getByTestId('studio-field-/steps/1/assignee/role')).getByRole('combobox', {
        name: label('steps.assignee.role'),
      }),
    ).toHaveAccessibleDescription(help('steps.assignee.role'))
  })

  it('adds an escalation with a notify and writes to, channels and message without next', async () => {
    const latest = renderEditor()
    const field = (pointer: string) => within(screen.getByTestId(`studio-field-${pointer}`))

    await userEvent.click(
      field('/steps/1/escalations').getByRole('button', { name: text('shell.studio.process.addEscalation') }),
    )
    expect(stepOf(latest, 1).escalations).toEqual([{ name: 'escalation1', after: '' }])
    await userEvent.type(field('/steps/1/escalations/0/after').getByRole('textbox'), 'P1D')
    await userEvent.click(
      field('/steps/1/escalations/0').getByRole('switch', { name: label('steps.escalations.notify') }),
    )
    expect((stepOf(latest, 1).escalations as Record<string, unknown>[])[0].notify).toEqual({
      to: [],
      channels: [],
      message: { subject: { textKey: '' }, body: { textKey: '' } },
    })

    const notify = '/steps/1/escalations/0/notify'
    await userEvent.click(
      field(`${notify}/to`).getByRole('button', { name: text('shell.studio.process.addRecipient') }),
    )
    // The radio input of a button group has no pointer events, so the click goes to its label.
    await userEvent.click(
      field(`${notify}/to/0`)
        .getByRole('radio', {
          name: startsWith(text('shell.studio.field.process.steps.escalations.notify.to.kind.role')),
        })
        .closest('label')!,
    )
    await chooseOption('finance-reviewer', screen.getByTestId(`studio-field-${notify}/to/0/role`))
    await userEvent.click(
      field(`${notify}/channels`).getByRole('checkbox', { name: text('shell.studio.process.channelInApp') }),
    )
    await userEvent.type(
      field(`${notify}/message/subject`).getByRole('textbox', { name: text('shell.studio.labelKey') }),
      'task.approve',
    )
    await userEvent.type(
      field(`${notify}/message/body`).getByRole('textbox', { name: text('shell.studio.labelKey') }),
      'task.reject',
    )

    expect(stepOf(latest, 1).escalations).toEqual([
      {
        name: 'escalation1',
        after: 'P1D',
        notify: {
          to: [{ role: 'finance-reviewer' }],
          channels: ['inApp'],
          message: { subject: { textKey: 'task.approve' }, body: { textKey: 'task.reject' } },
        },
      },
    ])
    expect((stepOf(latest, 1).escalations as Record<string, unknown>[])[0].notify).not.toHaveProperty('next')

    await userEvent.click(
      field('/steps/1/escalations/0').getByRole('switch', { name: label('steps.escalations.notify') }),
    )
    expect(stepOf(latest, 1).escalations).toEqual([{ name: 'escalation1', after: 'P1D' }])
  })

  it('turns on reassign for an escalation with its own assignee editor and removes the key when off', async () => {
    const latest = renderEditor()
    const field = (pointer: string) => within(screen.getByTestId(`studio-field-${pointer}`))

    await userEvent.click(
      field('/steps/1/escalations').getByRole('button', { name: text('shell.studio.process.addEscalation') }),
    )
    await userEvent.click(
      field('/steps/1/escalations/0').getByRole('switch', { name: label('steps.escalations.reassign') }),
    )
    expect((stepOf(latest, 1).escalations as Record<string, unknown>[])[0].reassign).toEqual({ user: '' })

    // The task's own assignee stays a user while the escalation's group switches.
    const reassign = field('/steps/1/escalations/0/reassign')
    await userEvent.click(
      reassign.getByRole('radio', {
        name: startsWith(text('shell.studio.field.process.steps.escalations.reassign.mode.role')),
      }),
    )
    await chooseOption('finance-reviewer', screen.getByTestId('studio-field-/steps/1/escalations/0/reassign/role'))
    expect((stepOf(latest, 1).escalations as Record<string, unknown>[])[0].reassign).toEqual({
      role: 'finance-reviewer',
    })
    expect(stepOf(latest, 1).assignee).toEqual({ user: 'department.manager' })

    await userEvent.click(
      field('/steps/1/escalations/0').getByRole('switch', { name: label('steps.escalations.reassign') }),
    )
    expect(stepOf(latest, 1).escalations).toEqual([{ name: 'escalation1', after: '' }])
  })

  it('adds a deadline and removes the key when it is removed', async () => {
    const latest = renderEditor()
    const field = (pointer: string) => within(screen.getByTestId(`studio-field-${pointer}`))

    const add = field('/steps/1/deadline').getByRole('button', { name: text('shell.studio.process.addDeadline') })
    expect(buttonVariant(add)).toBe('outlined')
    expect(add.closest('legend')).not.toBeNull()
    await userEvent.click(add)
    expect(stepOf(latest, 1).deadline).toEqual({ after: '', next: '' })
    await userEvent.type(field('/steps/1/deadline/after').getByRole('textbox'), 'P5D')
    await chooseOption('submit', screen.getByTestId('studio-field-/steps/1/deadline/next'))
    expect(stepOf(latest, 1).deadline).toEqual({ after: 'P5D', next: 'submit' })

    const remove = field('/steps/1/deadline').getByRole('button', { name: text('shell.studio.process.removeDeadline') })
    expect(buttonVariant(remove)).toBe('outlined')
    expect(remove.closest('legend')).not.toBeNull()
    await userEvent.click(remove)
    expect(stepOf(latest, 1)).not.toHaveProperty('deadline')
    expect(
      field('/steps/1/deadline').getByRole('button', { name: text('shell.studio.process.addDeadline') }),
    ).toBeInTheDocument()
  })

  it('removes the escalations key when the only escalation is removed, and only the row otherwise', async () => {
    const latest = renderEditor()
    const field = (pointer: string) => within(screen.getByTestId(`studio-field-${pointer}`))
    const add = () =>
      userEvent.click(
        field('/steps/1/escalations').getByRole('button', { name: text('shell.studio.process.addEscalation') }),
      )

    await add()
    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/1/escalations/0'),
      text('shell.studio.process.removeEscalation'),
    )
    expect(stepOf(latest, 1)).not.toHaveProperty('escalations')

    await add()
    await add()
    await userEvent.type(field('/steps/1/escalations/1/after').getByRole('textbox'), 'P2D')
    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/1/escalations/0'),
      text('shell.studio.process.removeEscalation'),
    )
    expect(stepOf(latest, 1).escalations).toEqual([{ name: 'escalation2', after: 'P2D' }])
  })

  it('names a new escalation with the first free name, ignoring letter case', async () => {
    const latest = renderEditor({
      ...process,
      steps: (process.steps as Record<string, unknown>[]).map((step, index) =>
        index === 1
          ? { ...step, escalations: [{ name: 'Escalation1', after: 'PT1H', reassign: { user: 'a' } }] }
          : step,
      ),
    })

    await userEvent.click(
      within(screen.getByTestId('studio-field-/steps/1/escalations')).getByRole('button', {
        name: text('shell.studio.process.addEscalation'),
      }),
    )

    expect(stepOf(latest, 1).escalations).toEqual([
      { name: 'Escalation1', after: 'PT1H', reassign: { user: 'a' } },
      { name: 'escalation2', after: '' },
    ])
  })

  it('switches the subject between an entity and parameters and keeps only the chosen key', async () => {
    const latest = renderEditor(process, true)
    const offered = async () =>
      (
        (await screen.findByRole('group', { name: label('steps.branches.when') })).getAttribute('data-options') ?? ''
      ).split(',')
    const switchTo = (name: string) =>
      userEvent.click(screen.getByRole('radio', { name: new RegExp(`^${escapeRegExp(name)}`) }))

    expect(
      screen.getByRole('radio', {
        name: new RegExp(`^${escapeRegExp(text('shell.studio.field.process.subject.entity'))}`),
      }),
    ).toBeChecked()
    expect(await offered()).toContain('totalAmount')

    await switchTo(text('shell.studio.field.process.subject.parameters'))
    expect(latest.value).not.toHaveProperty('entity')
    expect(latest.value.parameters).toEqual([])
    expect(Object.keys(latest.value)).toEqual(['id', 'kind', 'name', 'formatVersion', 'parameters', 'start', 'steps'])
    expect(screen.queryByTestId('studio-field-/entity')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.process.addParameter') }))
    expect(latest.value.parameters).toEqual([{ name: '', type: 'text' }])
    await userEvent.type(screen.getByRole('textbox', { name: label('parameters.name') }), 'daysOverdue')
    await chooseOption('integer', screen.getByTestId('studio-field-/parameters/0/type'))
    expect(latest.value.parameters).toEqual([{ name: 'daysOverdue', type: 'integer' }])
    const parameterOptions = await offered()
    expect(parameterOptions).toContain('daysOverdue')
    expect(parameterOptions).not.toContain('totalAmount')
    expect(parameterOptions).not.toContain('id')

    await chooseRowAction(
      screen.getByTestId('studio-field-/parameters/0'),
      text('shell.studio.process.removeParameter'),
    )
    expect(latest.value.parameters).toEqual([])

    await switchTo(text('shell.studio.field.process.subject.entity'))
    expect(latest.value).not.toHaveProperty('parameters')
    expect(latest.value.entity).toBe('')
    expect(Object.keys(latest.value)).toEqual(['id', 'kind', 'name', 'formatVersion', 'entity', 'start', 'steps'])
    await chooseOption('PurchaseRequest', screen.getByTestId('studio-field-/entity'))
    expect(latest.value.entity).toBe('PurchaseRequest')
    expect(await offered()).toEqual(expect.arrayContaining(['id', 'totalAmount']))
  })

  it('shows a process without a subject in parameters mode', () => {
    renderEditor({ ...process, entity: undefined, parameters: [{ name: 'daysOverdue', type: 'integer' }] })

    expect(
      screen.getByRole('radio', { name: startsWith(text('shell.studio.field.process.subject.parameters')) }),
    ).toBeChecked()
    expect(screen.getByRole('textbox', { name: label('parameters.name') })).toHaveValue('daysOverdue')
    expect(screen.getByTestId('studio-field-/parameters')).toBeVisible()
  })

  it('shows an end step as its name and type only', () => {
    renderEditor()

    const end = screen.getByTestId('studio-step-3')
    expect(within(end).getByRole('textbox', { name: label('steps.name') })).toHaveValue('done')
    expect(within(end).queryByTestId('studio-json-only')).toBeNull()
    expect(within(end).queryByRole('combobox', { name: label('steps.next') })).toBeNull()
  })

  it('offers every step type of the process schema in the type picker and the Add step choice', async () => {
    const types = schema.$defs!.step.properties!.type.enum as string[]
    renderEditor()

    await userEvent.click(within(screen.getByTestId('studio-field-/steps/0/type')).getByRole('combobox'))
    expect(optionTexts(await openDropdown())).toEqual(types)
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.process.addStep') }))
    const dropdown = await openDropdown(types[0])
    expect(types).toContain('timer')
    expect(types).toContain('subProcess')
    expect(optionTexts(dropdown)).toEqual(types)
  })

  it('changes a task to a timer by removing the keys the schema forbids and adding the required keys', async () => {
    const latest = renderEditor()

    await chooseOption('timer', screen.getByTestId('studio-field-/steps/1/type'))

    expect(stepOf(latest, 1)).toEqual({
      name: 'managerApproval',
      type: 'timer',
      hint: 1,
      label: { textKey: 'purchaseRequest.managerApproval' },
      wait: '',
      next: '',
    })
  })

  it('shows the keys of a step type without a panel as markers for the JSON view', async () => {
    renderEditor({
      ...process,
      steps: [{ name: 'later', type: 'futureStep', event: 'x', next: 'later' }],
    })

    const card = screen.getByTestId('studio-step-0')
    expect(within(card).getByTestId('studio-field-/steps/0/event')).toBeVisible()
    expect(within(card).getByTestId('studio-field-/steps/0/next')).toBeVisible()
    expect(within(card).getAllByTestId('studio-json-only')).toHaveLength(2)
  })

  it('marks the onError of a step with a panel for the JSON view, and has none for a step without one', async () => {
    renderEditor({
      ...process,
      steps: [
        { name: 'wait', type: 'timer', wait: 'P1D', next: 'wait', onError: [{ error: 'any', next: 'wait' }] },
        { name: 'plain', type: 'timer', wait: 'P1D', next: 'wait' },
      ],
    })

    expect(within(screen.getByTestId('studio-step-0')).getByTestId('studio-field-/steps/0/onError')).toBeVisible()
    expect(within(screen.getByTestId('studio-step-0')).getByTestId('studio-json-only')).toBeVisible()
    expect(screen.queryByTestId('studio-field-/steps/1/onError')).toBeNull()
  })

  it('lists only the events about the subject entity in the event picker of a wait for event step', async () => {
    renderEditor({ ...process, steps: [{ name: 'wait', type: 'waitEvent', event: '', next: 'wait' }] })

    await userEvent.click(within(screen.getByTestId('studio-field-/steps/0/event')).getByRole('combobox'))

    expect(optionTexts(await openDropdown())).toEqual(['PaymentReceived'])
  })

  it('offers an event picker with no event to a process without a subject', async () => {
    renderEditor({
      ...process,
      entity: undefined,
      parameters: [],
      steps: [{ name: 'wait', type: 'waitEvent', event: '', next: 'wait' }],
    })

    await userEvent.click(within(screen.getByTestId('studio-field-/steps/0/event')).getByRole('combobox'))

    expect(optionTexts(await openDropdown())).toEqual([])
  })

  it('writes the event, when, timeout and next step of a wait for event step', async () => {
    const latest = renderEditor({
      ...process,
      steps: [
        { name: 'wait', type: 'waitEvent', event: '', next: '' },
        { name: 'chase', type: 'timer', wait: 'PT1H', next: 'done' },
        { name: 'done', type: 'end' },
      ],
    })
    const card = screen.getByTestId('studio-step-0')

    await chooseOption('PaymentReceived', screen.getByTestId('studio-field-/steps/0/event'))
    await userEvent.type(within(screen.getByTestId('studio-field-/steps/0/when')).getByRole('textbox'), 'amount > 0')
    await userEvent.click(within(card).getByRole('button', { name: text('shell.studio.process.addTimeout') }))
    expect(stepOf(latest, 0).timeout).toEqual({ after: '', next: '' })
    await userEvent.type(within(card).getByRole('textbox', { name: label('steps.timeout.after') }), 'P2D')
    await chooseOption('chase', screen.getByTestId('studio-field-/steps/0/timeout/next'))
    await chooseOption('done', screen.getByTestId('studio-field-/steps/0/next'))

    expect(stepOf(latest, 0)).toEqual({
      name: 'wait',
      type: 'waitEvent',
      event: 'PaymentReceived',
      when: 'amount > 0',
      timeout: { after: 'P2D', next: 'chase' },
      next: 'done',
    })
    expect(within(card).queryByTestId('studio-json-only')).toBeNull()
  })

  it('removes the whole timeout of a wait for event step and brings it back empty', async () => {
    const latest = renderEditor({
      ...process,
      steps: [
        {
          name: 'wait',
          type: 'waitEvent',
          event: 'PaymentReceived',
          timeout: { after: 'P2D', next: 'wait' },
          next: 'wait',
        },
      ],
    })
    const card = screen.getByTestId('studio-step-0')
    expect(within(card).getByRole('textbox', { name: label('steps.timeout.after') })).toHaveValue('P2D')

    const remove = within(card).getByRole('button', { name: text('shell.studio.process.removeTimeout') })
    expect(buttonVariant(remove)).toBe('outlined')
    expect(remove.closest('legend')).not.toBeNull()
    await userEvent.click(remove)

    expect(stepOf(latest, 0)).not.toHaveProperty('timeout')
    expect(within(card).queryByRole('textbox', { name: label('steps.timeout.after') })).toBeNull()
    const add = within(card).getByRole('button', { name: text('shell.studio.process.addTimeout') })
    expect(buttonVariant(add)).toBe('outlined')
    expect(add.closest('legend')).not.toBeNull()
    await userEvent.click(add)
    expect(stepOf(latest, 0).timeout).toEqual({ after: '', next: '' })
  })

  it('removes the when of a wait for event step when its box is cleared', async () => {
    const latest = renderEditor({
      ...process,
      steps: [{ name: 'wait', type: 'waitEvent', event: 'PaymentReceived', when: 'amount > 0', next: 'wait' }],
    })

    await userEvent.clear(within(screen.getByTestId('studio-field-/steps/0/when')).getByRole('textbox'))

    expect(stepOf(latest, 0)).not.toHaveProperty('when')
  })

  it('offers the when of a wait for event step the payload fields of its event', async () => {
    renderEditor(
      { ...process, steps: [{ name: 'wait', type: 'waitEvent', event: 'PaymentReceived', next: 'wait' }] },
      true,
    )

    const group = await within(screen.getByTestId('studio-field-/steps/0/when')).findByRole('group', {
      name: label('steps.when'),
    })

    const offered = (group.getAttribute('data-options') ?? '').split(',')
    expect(offered).toContain('amount')
    expect(offered).not.toContain('totalAmount')
  })

  it('writes the process, subject and next step of a sub-process whose child has a subject', async () => {
    const latest = renderEditor({
      ...process,
      steps: [
        { name: 'fulfil', type: 'subProcess', process: '', next: '' },
        { name: 'done', type: 'end' },
      ],
    })
    const card = screen.getByTestId('studio-step-0')

    await chooseOption('OrderFulfilment', screen.getByTestId('studio-field-/steps/0/process'))
    await userEvent.type(within(screen.getByTestId('studio-field-/steps/0/subject')).getByRole('textbox'), 'request')
    await chooseOption('done', screen.getByTestId('studio-field-/steps/0/next'))

    expect(stepOf(latest, 0)).toEqual({
      name: 'fulfil',
      type: 'subProcess',
      process: 'OrderFulfilment',
      subject: 'request',
      next: 'done',
    })
    expect(within(card).queryByTestId('studio-json-only')).toBeNull()
    await userEvent.clear(within(screen.getByTestId('studio-field-/steps/0/subject')).getByRole('textbox'))
    expect(stepOf(latest, 0)).not.toHaveProperty('subject')
  })

  it('shows one row per parameter of a sub-process whose child has no subject and removes the subject', async () => {
    const latest = renderEditor({
      ...process,
      steps: [
        { name: 'fulfil', type: 'subProcess', process: 'OrderFulfilment', subject: 'x', next: 'done' },
        { name: 'done', type: 'end' },
      ],
    })

    await chooseOption('DailyReminder', screen.getByTestId('studio-field-/steps/0/process'))

    expect(stepOf(latest, 0)).toEqual({
      name: 'fulfil',
      type: 'subProcess',
      process: 'DailyReminder',
      parameters: { daysOverdue: '', region: '' },
      next: 'done',
    })
    expect(Object.keys(stepOf(latest, 0))).toEqual(['name', 'type', 'process', 'parameters', 'next'])
    expect(screen.getByTestId('studio-field-/steps/0/parameters/daysOverdue')).toBeVisible()
    expect(screen.getByTestId('studio-field-/steps/0/parameters/region')).toBeVisible()
    expect(screen.queryByTestId('studio-field-/steps/0/subject')).toBeNull()
    expect(within(screen.getByTestId('studio-step-0')).queryByTestId('studio-json-only')).toBeNull()

    await chooseOption('OrderFulfilment', screen.getByTestId('studio-field-/steps/0/process'))
    expect(stepOf(latest, 0)).toEqual({ name: 'fulfil', type: 'subProcess', process: 'OrderFulfilment', next: 'done' })
  })

  it('describes the parameters of a sub-process whose child has no subject by their help', async () => {
    renderEditor({
      ...process,
      steps: [
        { name: 'fulfil', type: 'subProcess', process: '', next: 'done' },
        { name: 'done', type: 'end' },
      ],
    })

    await chooseOption('DailyReminder', screen.getByTestId('studio-field-/steps/0/process'))

    const parameters = within(screen.getByTestId('studio-field-/steps/0/parameters'))
    expect(parameters.getByRole('group', { name: label('steps.parameters') })).toHaveAccessibleDescription(
      help('steps.parameters'),
    )
  })

  describe('an escalation notify', () => {
    const escalation = (path: string) => english[`shell.studio.field.process.steps.escalations.notify.${path}`]
    const at = (pointer: string) => within(screen.getByTestId(`studio-field-/steps/0/escalations/0/notify/${pointer}`))

    beforeEach(() => {
      renderEditor({
        ...complete,
        steps: [
          {
            ...complete.steps[0],
            escalations: [
              {
                name: 'late',
                after: 'PT4H',
                notify: {
                  to: [{ user: 'u' }, { role: 'r' }, { email: 'e' }],
                  channels: ['inApp', 'email'],
                  message: { subject: { textKey: 's' }, body: { textKey: 'b' }, values: { n: 'number' } },
                  open: { page: 'P', parameters: {} },
                },
              },
            ],
          },
          ...complete.steps.slice(1),
        ],
      })
    })

    it.each([
      ['to/0/user', 'textbox', 'to.user'],
      ['to/1/role', 'combobox', 'to.role'],
      ['to/2/email', 'textbox', 'to.email'],
      ['open', 'checkbox', 'open'],
      ['open/page', 'combobox', 'open.page'],
    ])('describes its %s field by its label and help', (pointer, role, path) => {
      expect(at(pointer).getByRole(role, { name: escalation(path) })).toHaveAccessibleDescription(
        escalation(`${path}.help`),
      )
    })

    it.each([
      ['to', 'to'],
      ['channels', 'channels'],
      ['message/subject', 'message.subject'],
      ['message/body', 'message.body'],
      ['message/values', 'message.values'],
      ['open/parameters', 'open.parameters'],
    ])('describes its %s group by its title and help', (pointer, path) => {
      expect(at(pointer).getByRole('group', { name: escalation(path) })).toHaveAccessibleDescription(
        escalation(`${path}.help`),
      )
    })

    it('draws the recipient type of each recipient as a radio group, each option with its help', () => {
      for (const row of ['to/0', 'to/1', 'to/2']) {
        const group = at(row).getByRole('radiogroup', { name: escalation('to.kind') })
        expect(group).toHaveAccessibleDescription(escalation('to.kind.help'))
        for (const option of ['user', 'role', 'email']) {
          const radio = within(group).getByRole('radio', {
            name: new RegExp(`^${escapeRegExp(escalation(`to.kind.${option}`))}`),
          })
          expect(radio).toHaveAccessibleDescription(escalation(`to.kind.${option}.help`))
        }
      }
    })
  })

  it('changes only the process of a sub-process whose child is not in the names list', async () => {
    const latest = renderEditor({
      ...process,
      steps: [{ name: 'fulfil', type: 'subProcess', process: 'Gone', parameters: { a: 'x' }, next: 'fulfil' }],
    })

    expect(screen.getByTestId('studio-field-/steps/0/parameters/a')).toBeVisible()
    await userEvent.clear(within(screen.getByTestId('studio-field-/steps/0/process')).getByRole('combobox'))
    expect(stepOf(latest, 0).parameters).toEqual({ a: 'x' })
  })

  it('edits a timer through its own fields and switches between Wait and Until', async () => {
    const latest = renderEditor()
    const card = screen.getByTestId('studio-step-4')
    const switchTo = (name: string) =>
      userEvent.click(within(card).getByRole('radio', { name: new RegExp(`^${escapeRegExp(name)}`) }))

    expect(
      within(card).getByRole('radio', {
        name: new RegExp(`^${escapeRegExp(text('shell.studio.field.process.steps.timer.mode.wait'))}`),
      }),
    ).toBeChecked()
    expect(within(card).getByRole('textbox', { name: label('steps.wait') })).toHaveValue('PT1H')
    await userEvent.type(within(card).getByRole('textbox', { name: label('steps.wait') }), '2')
    expect(stepOf(latest, 4).wait).toBe('PT1H2')
    await userEvent.clear(within(card).getByRole('textbox', { name: label('steps.wait') }))
    expect(stepOf(latest, 4).wait).toBe('')
    await userEvent.type(within(card).getByRole('textbox', { name: label('steps.wait') }), 'PT2H')
    await chooseOption('financeCheck', screen.getByTestId('studio-field-/steps/4/next'))
    expect(stepOf(latest, 4)).toEqual({ name: 'pause', type: 'timer', wait: 'PT2H', next: 'financeCheck' })

    await switchTo(text('shell.studio.field.process.steps.timer.mode.until'))
    expect(stepOf(latest, 4)).toEqual({ name: 'pause', type: 'timer', until: '', next: 'financeCheck' })
    expect(Object.keys(stepOf(latest, 4))).toEqual(['name', 'type', 'until', 'next'])
    expect(screen.queryByTestId('studio-field-/steps/4/wait')).toBeNull()
    await userEvent.type(within(screen.getByTestId('studio-field-/steps/4/until')).getByRole('textbox'), 'dueDate')
    expect(stepOf(latest, 4).until).toBe('dueDate')

    await switchTo(text('shell.studio.field.process.steps.timer.mode.wait'))
    expect(stepOf(latest, 4)).toEqual({ name: 'pause', type: 'timer', wait: '', next: 'financeCheck' })
    expect(stepOf(latest, 4)).not.toHaveProperty('until')
    expect(screen.queryByTestId('studio-field-/steps/4/until')).toBeNull()
  })

  it('opens a timer with only until in Until mode and keeps the value of a key that a switch finds', async () => {
    const latest = renderEditor({
      ...process,
      steps: [
        { name: 'a', type: 'timer', until: 'dueDate', next: 'b' },
        { name: 'b', type: 'timer', wait: 'PT1H', until: 'x', next: 'a' },
        { name: 'c', type: 'timer', next: 'a' },
      ],
    })

    const until = startsWith(text('shell.studio.field.process.steps.timer.mode.until'))
    const wait = startsWith(text('shell.studio.field.process.steps.timer.mode.wait'))
    expect(within(screen.getByTestId('studio-step-0')).getByRole('radio', { name: until })).toBeChecked()
    expect(within(screen.getByTestId('studio-step-1')).getByRole('radio', { name: wait })).toBeChecked()
    expect(within(screen.getByTestId('studio-step-2')).getByRole('radio', { name: wait })).toBeChecked()

    await userEvent.click(within(screen.getByTestId('studio-step-1')).getByRole('radio', { name: until }))
    expect(stepOf(latest, 1)).toEqual({ name: 'b', type: 'timer', until: 'x', next: 'a' })
  })

  it('shows the expression editor for until when the draft can check expressions', async () => {
    renderEditor({ ...process, steps: [{ name: 'a', type: 'timer', until: 'dueDate', next: 'a' }] }, true)

    expect(await screen.findByRole('group', { name: label('steps.until') })).toBeVisible()
  })
})

/** A process with each step type that has a panel, and every optional part of a task and a wait for event step. */
const complete = {
  ...process,
  steps: [
    {
      name: 'review',
      type: 'task',
      label: { textKey: 'purchaseRequest.managerApproval' },
      assignee: { user: 'department.manager' },
      form: 'PurchaseRequestReview',
      dueIn: 'P3D',
      deadline: { after: 'P5D', next: 'choose' },
      escalations: [
        {
          name: 'late',
          after: 'PT4H',
          reassign: { user: 'department.head' },
          notify: { to: [], channels: [], message: { subject: { textKey: '' }, body: { textKey: '' } } },
        },
        { name: 'later', after: 'P1D', reassign: { role: 'finance-reviewer' } },
      ],
      outcomes: [{ name: 'approve', label: { textKey: 'task.approve' }, next: 'choose' }],
    },
    {
      name: 'choose',
      type: 'decision',
      branches: [{ name: 'branch1', when: 'totalAmount > 0', next: 'rest' }],
      otherwise: 'rest',
    },
    { name: 'rest', type: 'timer', wait: 'PT1H', next: 'until' },
    { name: 'until', type: 'timer', until: 'dueDate', next: 'listen' },
    {
      name: 'listen',
      type: 'waitEvent',
      event: 'PaymentReceived',
      when: 'amount > 0',
      timeout: { after: 'P2D', next: 'child' },
      next: 'child',
    },
    { name: 'child', type: 'subProcess', process: 'OrderFulfilment', subject: 'request', next: 'done' },
    { name: 'done', type: 'end' },
  ],
}

describe('ProcessEditor fields', () => {
  /** What each field is, as the step block or the form draws it: where it sits, what it is and its path. */
  const single: [string, 'textbox' | 'combobox' | 'switch', string][] = [
    ['studio-field-/name', 'textbox', 'name'],
    ['studio-field-/entity', 'combobox', 'entity'],
    ['studio-field-/start', 'combobox', 'start'],
    ['studio-field-/steps/0/name', 'textbox', 'steps.name'],
    ['studio-field-/steps/0/type', 'combobox', 'steps.type'],
    ['studio-field-/steps/0/label/textKey', 'combobox', 'steps.label'],
    ['studio-field-/steps/0/assignee/user', 'textbox', 'steps.assignee.user'],
    ['studio-field-/steps/0/form', 'combobox', 'steps.form'],
    ['studio-field-/steps/0/dueIn', 'textbox', 'steps.dueIn'],
    ['studio-field-/steps/0/deadline/after', 'textbox', 'steps.deadline.after'],
    ['studio-field-/steps/0/deadline/next', 'combobox', 'steps.deadline.next'],
    ['studio-field-/steps/0/escalations/0/after', 'textbox', 'steps.escalations.after'],
    ['studio-field-/steps/0/escalations/0', 'switch', 'steps.escalations.reassign'],
    ['studio-field-/steps/0/escalations/0/reassign/user', 'textbox', 'steps.escalations.reassign.user'],
    ['studio-field-/steps/0/escalations/1/reassign/role', 'combobox', 'steps.escalations.reassign.role'],
    ['studio-field-/steps/0/escalations/0', 'switch', 'steps.escalations.notify'],
    ['studio-field-/steps/0/outcomes/0/name', 'textbox', 'steps.outcomes.name'],
    ['studio-field-/steps/0/outcomes/0/label/textKey', 'combobox', 'steps.outcomes.label'],
    ['studio-field-/steps/0/outcomes/0/next', 'combobox', 'steps.outcomes.next'],
    ['studio-field-/steps/1/branches/0/when', 'textbox', 'steps.branches.when'],
    ['studio-field-/steps/1/label/textKey', 'combobox', 'steps.label'],
    ['studio-field-/steps/1/branches/0/label/textKey', 'combobox', 'steps.branches.label'],
    ['studio-field-/steps/1/branches/0/next', 'combobox', 'steps.branches.next'],
    ['studio-field-/steps/1/otherwise', 'combobox', 'steps.otherwise'],
    ['studio-field-/steps/2/label/textKey', 'combobox', 'steps.label'],
    ['studio-field-/steps/2/wait', 'textbox', 'steps.wait'],
    ['studio-field-/steps/2/next', 'combobox', 'steps.next'],
    ['studio-field-/steps/3/until', 'textbox', 'steps.until'],
    ['studio-field-/steps/4/event', 'combobox', 'steps.event'],
    ['studio-field-/steps/4/when', 'textbox', 'steps.when'],
    ['studio-field-/steps/4/timeout/after', 'textbox', 'steps.timeout.after'],
    ['studio-field-/steps/4/timeout/next', 'combobox', 'steps.timeout.next'],
    ['studio-field-/steps/5/process', 'combobox', 'steps.process'],
    ['studio-field-/steps/5/subject', 'textbox', 'steps.subject'],
  ]

  it.each(single)('names %s by its label and describes it by its help', (testId, role, path) => {
    renderEditor(complete)

    const input = within(screen.getByTestId(testId)).getByRole(role, { name: label(path) })

    expect(input).toHaveAccessibleDescription(help(path))
    expect(screen.getAllByText(help(path))[0]).toBeVisible()
  })

  const groups: [string, string][] = [
    ['studio-field-/title', 'title'],
    ['studio-field-/description', 'description'],
    ['studio-field-/steps/0/assignee', 'steps.assignee'],
    ['studio-field-/steps/0/deadline', 'steps.deadline'],
    ['studio-field-/steps/0/escalations', 'steps.escalations'],
    ['studio-field-/steps/0/outcomes', 'steps.outcomes'],
    ['studio-field-/steps/1/branches', 'steps.branches'],
    ['studio-field-/steps/2/timer', 'steps.timer'],
    ['studio-field-/steps/4/timeout', 'steps.timeout'],
  ]

  it.each(groups)('announces %s as a named group described by its help', (testId, path) => {
    renderEditor(complete)

    const group = within(screen.getByTestId(testId)).getAllByRole('group', { name: label(path) })[0]

    expect(group).toHaveAccessibleDescription(help(path))
  })

  it('names the parameters of a process without an entity as a group, and each of their fields by its label', () => {
    renderEditor({ ...process, entity: undefined, parameters: [{ name: 'daysOverdue', type: 'integer' }] })

    expect(screen.getByRole('group', { name: label('parameters') })).toHaveAccessibleDescription(help('parameters'))
    expect(screen.getByRole('textbox', { name: label('parameters.name') })).toHaveAccessibleDescription(
      help('parameters.name'),
    )
    expect(
      within(screen.getByTestId('studio-field-/parameters/0/type')).getByRole('combobox', {
        name: label('parameters.type'),
      }),
    ).toHaveAccessibleDescription(help('parameters.type'))
  })

  it('draws the variables of a process in the Variables section and keeps them in the draft', async () => {
    const variables = [{ name: 'reviewNotes', type: 'text' }]
    const latest = renderEditor({ ...complete, variables })

    const section = screen.getByTestId('studio-section-variables')
    expect(within(section).getByTestId('studio-field-/variables')).toHaveTextContent('reviewNotes')
    await userEvent.type(within(screen.getByTestId('studio-field-/name')).getByRole('textbox'), 'X')

    expect(latest.value.variables).toEqual(variables)
  })

  it('shows no text key of the catalogue anywhere', () => {
    renderEditor({ ...complete, steps: [process.steps[0], ...complete.steps] })

    expect(screen.queryByText(/^shell\.studio\./)).toBeNull()
  })

  it.each(drawnPaths)('has a label and a help for %s in English and Vietnamese', (path) => {
    for (const catalogue of [english, vietnamese]) {
      expect(catalogue[`shell.studio.field.process.${path}`]).toBeTruthy()
      expect(catalogue[`shell.studio.field.process.${path}.help`]).toBeTruthy()
    }
  })
})

describe('ProcessEditor sections', () => {
  it('puts the Form tab in General, Variables, Subject and Steps sections, each with its heading and line', () => {
    renderEditor()

    const sections = screen.getAllByTestId(/^studio-section-/)
    expect(sections.map((section) => section.dataset.testid)).toEqual([
      'studio-section-general',
      'studio-section-variables',
      'studio-section-subject',
      'studio-section-steps',
    ])
    sections.forEach((section, index) => {
      const key = `shell.studio.section.process.${['general', 'variables', 'subject', 'steps'][index]}`
      expect(within(section).getByRole('heading', { name: english[key] })).toBeVisible()
      expect(within(section).getByText(english[`${key}.line`])).toBeVisible()
    })
    expect(within(sections[0]).getByTestId('studio-field-/name')).toBeVisible()
    expect(within(sections[0]).getByTestId('studio-field-/title')).toBeVisible()
    expect(within(sections[0]).getByTestId('studio-field-/description')).toBeVisible()
    expect(within(sections[0]).getByTestId('studio-field-/startCondition')).toBeVisible()
    expect(
      within(sections[2]).getByRole('radio', {
        name: new RegExp(`^${escapeRegExp(text('shell.studio.field.process.subject.entity'))}`),
      }),
    ).toBeChecked()
    expect(within(sections[2]).getByTestId('studio-field-/entity')).toBeVisible()
    expect(within(sections[3]).getByTestId('studio-field-/start')).toBeVisible()
    expect(within(sections[3]).getByTestId('studio-step-0')).toBeVisible()
    expect(within(sections[3]).getByRole('combobox', { name: text('shell.studio.process.addStep') })).toBeVisible()
    expect(screen.queryByTestId('studio-section-rest')).toBeNull()
  })

  it('names the subject choice by its label', () => {
    renderEditor()

    expect(
      within(screen.getByTestId('studio-section-subject')).getByRole('radiogroup', { name: label('subject') }),
    ).toBeInTheDocument()
  })
})

describe('ProcessEditor choices, rows and required fields', () => {
  it.each([
    ['subject', 'studio-section-subject', ['subject.entity', 'subject.parameters']],
    ['steps.assignee.mode', 'studio-field-/steps/0/assignee', ['steps.assignee.mode.user', 'steps.assignee.mode.role']],
    [
      'steps.escalations.reassign.mode',
      'studio-field-/steps/0/escalations/0/reassign',
      ['steps.escalations.reassign.mode.user', 'steps.escalations.reassign.mode.role'],
    ],
    ['steps.timer.mode', 'studio-field-/steps/2/timer', ['steps.timer.mode.wait', 'steps.timer.mode.until']],
  ])('names the %s choice by its label and describes each option by its own help', (path, container, options) => {
    renderEditor(complete)

    const group = within(screen.getByTestId(container)).getByRole('radiogroup', { name: label(path) })

    expect(group).toHaveAccessibleDescription(help(path))
    for (const option of options) {
      const radio = within(group).getByRole('radio', { name: new RegExp(`^${escapeRegExp(label(option))}`) })
      const text = within(group).getByText(help(option))
      expect(radio).toHaveAttribute('aria-describedby', text.id)
      expect(radio).toHaveAccessibleDescription(help(option))
    }
  })

  it('puts each field of a deadline on its own line, with Remove deadline on the group title row', () => {
    renderEditor({ ...complete, entity: undefined, parameters: [{ name: 'daysOverdue', type: 'integer' }] })

    const column = screen.getByTestId('studio-field-/steps/0/deadline/after').parentElement!
    expect(isVerticalFlex(column)).toBe(true)
    for (const field of ['/steps/0/deadline/after', '/steps/0/deadline/next']) {
      expect(screen.getByTestId(`studio-field-${field}`).parentElement).toBe(column)
    }
    const remove = within(screen.getByTestId('studio-field-/steps/0/deadline')).getByRole('button', {
      name: text('shell.studio.process.removeDeadline'),
    })
    expect(remove.closest('legend')).not.toBeNull()
    expect(column).not.toContainElement(remove)
  })

  it('puts the fields of a parameter, branch and outcome row in one column, with its trash icon beside them', () => {
    renderEditor({ ...complete, entity: undefined, parameters: [{ name: 'daysOverdue', type: 'integer' }] })

    const rows: [HTMLElement, string, string[]][] = [
      [
        screen.getByTestId('studio-field-/parameters/0'),
        text('shell.studio.process.removeParameter'),
        ['/parameters/0/name', '/parameters/0/type'],
      ],
      [
        screen.getByTestId('studio-field-/steps/1/branches/0'),
        text('shell.studio.process.removeBranch'),
        ['/steps/1/branches/0/when', '/steps/1/branches/0/label/textKey', '/steps/1/branches/0/next'],
      ],
      [
        screen.getByTestId('studio-field-/steps/0/outcomes/0'),
        text('shell.studio.process.removeOutcome'),
        ['/steps/0/outcomes/0/name', '/steps/0/outcomes/0/label/textKey', '/steps/0/outcomes/0/next'],
      ],
    ]
    for (const [row, name, fields] of rows) {
      expect(isVerticalFlex(row)).toBe(false)
      const column = row.firstElementChild as HTMLElement
      expect(isVerticalFlex(column)).toBe(true)
      for (const field of fields) {
        expect(screen.getByTestId(`studio-field-${field}`).parentElement).toBe(column)
      }
      const remove = within(row).getByRole('button', { name })
      expect(row.lastElementChild).toContainElement(remove)
      expect(remove.querySelector('.anticon-delete')).not.toBeNull()
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
  })

  it('marks the fields the schema requires with * and aria-required, and no optional field', () => {
    renderEditor(complete)

    const required: [string, 'textbox' | 'combobox'][] = [
      ['studio-field-/start', 'combobox'],
      ['studio-field-/steps/0/name', 'textbox'],
      ['studio-field-/steps/0/type', 'combobox'],
      ['studio-field-/steps/0/label/textKey', 'combobox'],
      ['studio-field-/steps/0/form', 'combobox'],
      ['studio-field-/steps/0/deadline/after', 'textbox'],
      ['studio-field-/steps/0/deadline/next', 'combobox'],
      ['studio-field-/steps/0/escalations/0/after', 'textbox'],
      ['studio-field-/steps/0/outcomes/0/name', 'textbox'],
      ['studio-field-/steps/0/outcomes/0/label/textKey', 'combobox'],
      ['studio-field-/steps/1/branches/0/when', 'textbox'],
      ['studio-field-/steps/2/next', 'combobox'],
      ['studio-field-/steps/4/event', 'combobox'],
      ['studio-field-/steps/4/timeout/after', 'textbox'],
      ['studio-field-/steps/5/process', 'combobox'],
    ]
    const optional: [string, 'textbox' | 'combobox'][] = [
      ['studio-field-/entity', 'combobox'],
      ['studio-field-/steps/0/dueIn', 'textbox'],
      ['studio-field-/steps/0/assignee/user', 'textbox'],
      ['studio-field-/steps/2/wait', 'textbox'],
      ['studio-field-/steps/4/when', 'textbox'],
      ['studio-field-/steps/5/subject', 'textbox'],
    ]
    for (const [testId, role] of required) {
      const field = within(screen.getByTestId(testId))
      expect(field.getByRole(role)).toHaveAttribute('aria-required', 'true')
      expect(field.getByText('*')).toBeInTheDocument()
    }
    for (const [testId, role] of optional) {
      const field = within(screen.getByTestId(testId))
      expect(field.getByRole(role)).not.toHaveAttribute('aria-required')
      expect(field.queryByText('*')).toBeNull()
    }
  })
})

describe('ProcessEditor step actions', () => {
  it("shows a step's Move up, Move down and Delete as three icon buttons with no Actions menu", () => {
    renderEditor()
    const buttons = screen.getByTestId('studio-step-actions-0')

    expect(
      within(buttons)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([text('shell.studio.process.moveUp'), text('shell.studio.process.moveDown'), text('shell.studio.delete')])
    expect(
      within(buttons)
        .getByRole('button', { name: text('shell.studio.process.moveUp') })
        .querySelector('.anticon-arrow-up'),
    ).not.toBeNull()
    expect(
      within(buttons)
        .getByRole('button', { name: text('shell.studio.process.moveDown') })
        .querySelector('.anticon-arrow-down'),
    ).not.toBeNull()
    expect(
      within(buttons)
        .getByRole('button', { name: text('shell.studio.delete') })
        .querySelector('.anticon-delete'),
    ).not.toBeNull()
    expect(within(buttons).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('disables Move up on the first step and Move down on the last', () => {
    renderEditor()

    expect(
      within(screen.getByTestId('studio-step-actions-0')).getByRole('button', {
        name: text('shell.studio.process.moveUp'),
      }),
    ).toBeDisabled()
    expect(
      within(screen.getByTestId('studio-step-actions-0')).getByRole('button', {
        name: text('shell.studio.process.moveDown'),
      }),
    ).toBeEnabled()
    expect(
      within(screen.getByTestId('studio-step-actions-4')).getByRole('button', {
        name: text('shell.studio.process.moveUp'),
      }),
    ).toBeEnabled()
    expect(
      within(screen.getByTestId('studio-step-actions-4')).getByRole('button', {
        name: text('shell.studio.process.moveDown'),
      }),
    ).toBeDisabled()
  })

  it("removes that step when Delete is chosen in the step's menu", async () => {
    const latest = renderEditor()
    await chooseRowAction(screen.getByTestId('studio-step-actions-1'), text('shell.studio.delete'))

    expect((latest.value.steps as Record<string, unknown>[]).map((step) => step.name)).toEqual([
      'submit',
      'financeCheck',
      'done',
      'pause',
    ])
  })

  it('shows no step buttons while the editor is read-only', () => {
    renderEditor(process, false, true)

    expect(screen.queryAllByTestId(/^studio-step-actions-/)).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.table.rowActions') })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.studio.process.moveUp') })).toHaveLength(0)
  })
})

describe('ProcessEditor lists', () => {
  it('puts Add outcome on the outcomes title row as a secondary button, and removes an outcome by its trash icon', async () => {
    const latest = renderEditor()
    const outcomes = screen.getByTestId('studio-field-/steps/1/outcomes')
    const add = within(outcomes).getByRole('button', { name: text('shell.studio.process.addOutcome') })

    expect(buttonVariant(add)).toBe('outlined')
    expect(add.closest('legend')).not.toBeNull()

    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/1/outcomes/1'),
      text('shell.studio.process.removeOutcome'),
    )
    expect(stepOf(latest, 1).outcomes).toEqual([
      { name: 'approve', label: { textKey: 'task.approve' }, next: 'financeCheck', note: 'x' },
    ])
  })

  it('shows no Add deadline, Add timeout, Add escalation or row menu while the editor is read-only', () => {
    renderEditor(
      {
        ...process,
        steps: [
          { ...process.steps[1], escalations: [{ name: 'late', after: 'PT4H' }] },
          { name: 'wait', type: 'waitEvent', event: 'PaymentReceived', next: 'wait' },
        ],
      },
      false,
      true,
    )

    for (const name of [
      text('shell.studio.process.addDeadline'),
      text('shell.studio.process.addTimeout'),
      text('shell.studio.process.addEscalation'),
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryAllByRole('button', { name: text('shell.table.rowActions') })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.studio.process.moveUp') })).toHaveLength(0)
    expect(screen.getByRole('group', { name: label('steps.timeout') })).toBeInTheDocument()
  })

  it('shows no Remove deadline, Remove timeout or Remove escalation while the editor is read-only', () => {
    renderEditor(complete, false, true)

    for (const name of [
      text('shell.studio.process.removeDeadline'),
      text('shell.studio.process.removeTimeout'),
      text('shell.studio.process.removeEscalation'),
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryAllByRole('button', { name: text('shell.table.rowActions') })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.studio.process.moveUp') })).toHaveLength(0)
    expect(screen.getByTestId('studio-field-/steps/0/escalations/0')).toBeInTheDocument()
  })

  it('shows no Add and no row menu on its lists while the editor is read-only', () => {
    renderEditor(
      { ...complete, entity: undefined, parameters: [{ name: 'daysOverdue', type: 'integer' }] },
      false,
      true,
    )

    for (const name of [
      text('shell.studio.process.addParameter'),
      text('shell.studio.process.addBranch'),
      text('shell.studio.process.addOutcome'),
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    for (const name of [
      text('shell.studio.process.removeParameter'),
      text('shell.studio.process.removeBranch'),
      text('shell.studio.process.removeOutcome'),
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryAllByRole('button', { name: text('shell.table.rowActions') })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.studio.process.moveUp') })).toHaveLength(0)
  })
})

describe('ProcessEditor lists', () => {
  it.each([
    {
      list: 'Parameters',
      value: { ...process, entity: undefined, parameters: [] },
      scope: '/parameters',
      text: 'shell.studio.process.noParameters',
    },
    {
      list: 'Escalations',
      value: process,
      scope: '/steps/1/escalations',
      text: 'shell.studio.process.noEscalations',
    },
    {
      list: 'Branches',
      value: {
        ...process,
        steps: process.steps.map((step) => (step.name === 'financeCheck' ? { ...step, branches: [] } : step)),
      },
      scope: '/steps/2/branches',
      text: 'shell.studio.process.noBranches',
    },
    {
      list: 'Outcomes',
      value: {
        ...process,
        steps: process.steps.map((step) => (step.name === 'managerApproval' ? { ...step, outcomes: [] } : step)),
      },
      scope: '/steps/1/outcomes',
      text: 'shell.studio.process.noOutcomes',
    },
    {
      list: 'Recipients',
      value: complete,
      scope: '/steps/0/escalations/0/notify/to',
      text: 'shell.studio.process.noRecipients',
    },
  ])('shows the empty line of $list when it has no rows', ({ value, scope, text }) => {
    renderEditor(value)

    expect(emptyDescription(english[text], screen.getByTestId(`studio-field-${scope}`))).toBeInTheDocument()
  })

  it('shows the empty line of Recipients while the editor is read-only', () => {
    renderEditor(complete, false, true)

    expect(
      emptyDescription(
        text('shell.studio.process.noRecipients'),
        screen.getByTestId('studio-field-/steps/0/escalations/0/notify/to'),
      ),
    ).toBeInTheDocument()
  })

  it('shows no empty line in an escalations list that has rows', () => {
    renderEditor(complete)

    expect(
      within(screen.getByTestId('studio-field-/steps/0/escalations')).queryByText(
        text('shell.studio.process.noEscalations'),
      ),
    ).toBeNull()
  })
})

describe('ProcessEditor blocks', () => {
  const rule = `1px solid ${designTokensFor('light').colour.borderSubtle}`

  it('draws each step as a block under its title row, parted from the next by a rule, with no card', () => {
    renderEditor()

    expect(cards()).toEqual([])
    const first = screen.getByTestId('studio-step-0')
    const second = screen.getByTestId('studio-step-1')
    for (const block of [first, second]) {
      const heading = within(block).getByRole('heading', { level: 3 })
      expect(heading.closest('section')!.firstElementChild).toHaveStyle({ borderBottom: rule })
    }
    expect(first.previousElementSibling).toBeNull()
    expect(second.previousElementSibling).toHaveAttribute('role', 'separator')
  })

  it('sets apart each escalation by spacing, with no box round it', () => {
    renderEditor(complete)

    expect(screen.getByTestId('studio-field-/steps/0/escalations/0').style.border).toBe('')
  })

  it('leaves the step type select as wide as its field, with no minimum width of its own', () => {
    renderEditor()

    for (const index of [0, 1]) {
      const root = selectRoot(within(screen.getByTestId(`studio-field-/steps/${index}/type`)).getByRole('combobox'))
      expect(root).toHaveStyle({ width: '100%' })
      expect(root.style.minWidth).toBe('')
    }
  })
})
