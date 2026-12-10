import type { CellJobPage, CellTenantDetail, CellTenantUsageDayPage } from '../platform/cell'
import type { ChartKind } from '../platform/chartOption'
import type { CurrentUser, OperatorTermsDocument } from '../platform/currentUser'
import type { LegalLinks } from '../platform/LegalLine'
import type { NotificationPage } from '../platform/notifications'
import type { OwnAuthenticators } from '../platform/ownAuthenticators'
import type { OwnNotificationPreferences } from '../platform/ownNotificationPreferences'
import type { OwnAiConnection } from '../platform/ownAiConnections'
import type { OwnSecret } from '../platform/ownSecrets'
import type { OwnSessions } from '../platform/ownSessions'
import type { HistoryPage, RecordItem, RecordPage } from '../platform/records'
import type { DeadLetterPage, InstanceDetail, InstancePage } from '../platform/inspection'
import type {
  ApplicationSite,
  DataSourceMetadata,
  EntityMetadata,
  EntityWidgetMetadata,
  FieldMetadata,
  FieldType,
  FormMetadata,
  PageMetadata,
  PageWidgetMetadata,
  SiteLegal,
  SiteListItem,
  SiteMetadata,
  WidgetMetadata,
} from '../platform/site'
import type { TaskItem, TaskPage } from '../platform/tasks'
import type { CreatedPackageRunner, PackageRunner } from '../platform/tenantPackageRunners'
import type { SubscriptionState, TenantSubscription, TenantUsage, TenantUsageDay } from '../platform/tenantUsage'
import type {
  AddAuthenticatorContext,
  AddAuthenticatorTexts,
  ErrorContext,
  FrameTexts,
  FrontChannelSignOutContext,
  NoticeContext,
  PageExpiredContext,
  ResetPasswordContext,
  ResetPasswordTexts,
  SamlPostContext,
  SelectAuthenticatorContext,
  SelectAuthenticatorTexts,
  SignInContext,
  SignInTexts,
  SignOutContext,
  TermsContext,
  TermsTexts,
  TwoStepContext,
  TwoStepTexts,
  UpdatePasswordContext,
  UpdatePasswordTexts,
  UpdateProfileContext,
  UpdateProfileTexts,
} from '../identitySignIn/signInContext'
import type { UserList, UserRoles } from '../platform/users'
import type { FixtureRoute } from './fixtureFetch'
import { siteTexts } from './siteTexts'

/** The fixture application. Its name is also the marker that tells a design-system build from the production SPA. */
export const application = 'DesignSystemSample'
/** The path of the fixture application's site. */
export const sitePath = 'sample'
export const locale = 'en'

const apiPath = `/api/apps/${application}`
const requestsPath = `${apiPath}/entities/Request/records`
const loadingPath = `${apiPath}/entities/LoadingRequest/records`
const failingPath = `${apiPath}/entities/FailingRequest/records`
const categoriesPath = `${apiPath}/entities/Category/records`
const formStatePath = (form: string) => `${apiPath}/forms/${form}/state`
const tasksPath = `${apiPath}/tasks`
const instancesPath = `${apiPath}/processes/Approve/instances`
const deadLettersPath = `${apiPath}/processes/Approve/dead-letters`
const requestsByStatusPath = `${apiPath}/data-sources/RequestsByStatus/rows`
const requestTotalsPath = `${apiPath}/data-sources/RequestTotals/rows`
const emptyRequestsPath = `${apiPath}/entities/EmptyRequest/records`
const blankRequestsPath = `${apiPath}/entities/BlankRequest/records`
const emptyTasksPath = `${apiPath}/empty-inbox/tasks`
const notificationsPath = `${apiPath}/notifications`
/** The rows of a data source with no rows, for the empty charts and kpi. */
export const noRowsPath = `${apiPath}/data-sources/NoRequests/rows`

export const requestId = '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7'
export const categoryId = '0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b'
/** The id of the saved request that the `shell` preview opens, whose Urgent box is not checked. */
export const shellRequestId = '9d4f5a6b-7c81-4d93-a4b5-c6d7e8f90a1b'
/** The first person of the users page, whose page the `shell` preview opens. */
export const shellUserId = 'b5e6f708-1c2d-4e3f-8a4b-5c6d7e8f9a0b'
/** A well-formed request id that no record has, which the fixtures answer `404` for. */
export const missingRequestId = 'c2d3e4f5-a6b7-4c8d-9e0f-1a2b3c4d5e6f'
/** The first task of the inbox, which the `shell` preview opens. */
export const taskId = '9c4f5d6e-7081-4c93-9da4-c5e6f708192a'
/** A well-formed task id that no task has, which the fixtures answer `404` for. */
export const missingTaskId = 'e4f5a6b7-c8d9-4e0f-8a1b-2c3d4e5f6a7b'
/** The waiting instance that the `shell` preview opens, which the instance list shows as its second row. */
export const instanceId = 'be6b7f80-92a3-4eb5-bfc6-e708192a3b4c'
/** Proposed (#4408, D155): the parallel instance that the `Process instance parallel` state of `shell` opens. */
export const parallelInstanceId = 'c9d8e7f6-1a2b-4c3d-9e4f-5a6b7c8d9e0f'
/** Proposed (#4408, D155): the repeat instance that the `Process instance repeat` state of `shell` opens. */
export const repeatInstanceId = 'd0e9f8a7-2b3c-4d4e-8f5a-6b7c8d9e0f1a'
const releaseId = '3d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a'

function field(name: string, type: FieldType, labelKey: string): FieldMetadata {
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

/** A field type the design system previews: all but money and references. */
export type PreviewFieldType = Exclude<FieldType, 'money' | 'references' | 'file'>

/** One field of each type but money and references, which the previews do not draw. The names are the labels' keys without their prefix. */
export const fields: Record<PreviewFieldType, FieldMetadata> = {
  text: { ...field('title', 'text', 'request.title'), maxLength: 200 },
  integer: field('quantity', 'integer', 'request.quantity'),
  decimal: { ...field('amount', 'decimal', 'request.amount'), precision: 18, scale: 2 },
  boolean: field('urgent', 'boolean', 'request.urgent'),
  date: field('neededOn', 'date', 'request.neededOn'),
  'date-time': field('submittedAt', 'date-time', 'request.submittedAt'),
  enum: { ...field('status', 'enum', 'request.status'), values: ['draft', 'submitted', 'approved'] },
  reference: {
    ...field('category', 'reference', 'request.category'),
    target: { entity: 'Category', displayField: 'name', recordsPath: categoriesPath },
  },
  'child-collection': {
    ...field('lines', 'child-collection', 'request.lines'),
    fields: [
      { ...field('description', 'text', 'requestLine.description'), maxLength: 200 },
      field('quantity', 'integer', 'requestLine.quantity'),
      { ...field('unitPrice', 'decimal', 'requestLine.unitPrice'), precision: 18, scale: 2 },
      { ...field('amount', 'decimal', 'requestLine.amount'), precision: 18, scale: 2, computed: true },
      {
        ...field('category', 'reference', 'requestLine.category'),
        target: { entity: 'Category', displayField: 'name', recordsPath: categoriesPath },
      },
    ],
  },
}

export const entity: EntityMetadata = {
  name: 'Request',
  labelKey: 'request.label',
  displayField: 'title',
  recordsPath: requestsPath,
  fields: Object.values(fields),
}

/** The entity of a category, which the fixture site names no page for, so its records open on the default record page. */
const categoryEntity: EntityMetadata = {
  name: 'Category',
  labelKey: 'category.label',
  displayField: 'name',
  recordsPath: categoriesPath,
  fields: [{ ...field('name', 'text', 'category.name'), maxLength: 200 }],
}

/** The entity cut down to one field, so a preview shows only that field's input. */
export function entityWithField(
  type: PreviewFieldType,
  required = false,
  helpKey: string | null = null,
): EntityMetadata {
  return { ...entity, fields: [{ ...fields[type], required, helpKey }] }
}

const widgetBase: WidgetMetadata = {
  type: 'table',
  entity: null,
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
  detail: null,
  kpi: null,
  chart: null,
}

const access = {
  actions: ['read', 'create', 'update', 'delete'] as ('read' | 'create' | 'update' | 'delete')[],
  createFields: entity.fields.map(({ name }) => name),
  updateFields: entity.fields.map(({ name }) => name),
}

export const tableWidget: WidgetMetadata = {
  ...widgetBase,
  type: 'table',
  entity,
  access,
  toolbarActions: [
    {
      type: 'navigate',
      page: 'Request',
      labelKey: 'request.new',
      parameters: {},
      record: null,
      opensForm: true,
      paths: {},
      visibleWhen: null,
    },
  ],
  rowActions: [
    {
      type: 'navigate',
      page: 'Request',
      labelKey: 'request.open',
      parameters: {},
      record: 'id',
      opensForm: true,
      paths: {},
      visibleWhen: null,
    },
    { type: 'delete', labelKey: 'request.delete', recordsPath: requestsPath, visibleWhen: null },
  ],
}

/** The request table with four row actions besides Open, so the table folds them into its "…" menu. */
export const manyActionsTableWidget: WidgetMetadata = {
  ...tableWidget,
  rowActions: [
    ...tableWidget.rowActions.slice(0, 1),
    {
      type: 'navigate',
      page: 'Request',
      labelKey: 'request.edit',
      parameters: {},
      record: 'id',
      opensForm: true,
      paths: {},
      visibleWhen: null,
    },
    {
      type: 'startProcess',
      process: 'Approve',
      labelKey: 'request.submit',
      instancesPath,
      visibleWhen: null,
    },
    ...tableWidget.rowActions.slice(1),
  ],
}

/** The request table over a path whose request never finishes, so it stays loading. */
export const loadingTableWidget: WidgetMetadata = {
  ...tableWidget,
  entity: { ...entity, recordsPath: loadingPath },
}

/** The request table over a path whose request fails, so it shows the load error. */
export const failingTableWidget: WidgetMetadata = {
  ...tableWidget,
  entity: { ...entity, recordsPath: failingPath },
}

/** The request table over a path with no requests, so it shows its empty text. */
export const emptyTableWidget: WidgetMetadata = {
  ...tableWidget,
  entity: { ...entity, recordsPath: emptyRequestsPath },
}

/** The answers only the loading state uses: a request that never settles. */
export const loadingRoutes: Record<string, () => unknown> = {
  [loadingPath]: () => new Promise<never>(() => {}),
}

/** The answers only the load error state uses: a request that fails with status 500. */
export const failingRoutes: Record<string, () => unknown> = {
  [failingPath]: () => new Response(null, { status: 500 }),
}

const form: FormMetadata = {
  name: 'RequestForm',
  sections: [
    {
      name: 'general',
      titleKey: 'request.section.general',
      fields: ['title', 'category', 'status', 'urgent'].map((name) => ({ name, readOnly: false })),
    },
    {
      name: 'details',
      titleKey: 'request.section.details',
      fields: ['quantity', 'amount', 'neededOn', 'submittedAt', 'lines'].map((name) => ({ name, readOnly: false })),
    },
  ],
  steps: [],
}

export const formWidget: EntityWidgetMetadata = {
  ...widgetBase,
  type: 'form',
  entity,
  form,
  access,
  actions: [
    {
      type: 'startProcess',
      process: 'Approve',
      labelKey: 'request.submit',
      instancesPath,
      visibleWhen: null,
    },
  ],
}

/** A detail widget of a request: the form's sections, read-only, with the start button. */
export const detailWidget: EntityWidgetMetadata = { ...formWidget, type: 'detail', detail: { record: 'request' } }

/** The form with a name of its own, so its state and save answers are its own fixtures. */
const namedForm = (
  name: string,
  steps: FormMetadata['steps'] = [],
  sections: FormMetadata['sections'] = form.sections,
): EntityWidgetMetadata => ({
  ...formWidget,
  form: { ...form, name, steps, sections },
})

/** The sections of the form, with each field at a width, so fields of several widths share rows. */
const columnsSections: FormMetadata['sections'] = [
  {
    name: 'general',
    titleKey: 'request.section.general',
    fields: [
      { name: 'title', readOnly: false, width: 8 },
      { name: 'status', readOnly: false, width: 4 },
      { name: 'category', readOnly: false, width: 6 },
      { name: 'urgent', readOnly: false, width: 6 },
    ],
  },
  {
    name: 'details',
    titleKey: 'request.section.details',
    fields: [
      { name: 'quantity', readOnly: false, width: 4 },
      { name: 'amount', readOnly: false, width: 4 },
      { name: 'neededOn', readOnly: false, width: 4 },
      { name: 'submittedAt', readOnly: false, width: 6 },
    ],
  },
]

/** The form whose save the fixture answers with a validation problem, so its messages show. */
export const invalidRequestForm = namedForm('InvalidRequestForm')
/** The form whose state locks the amount, as a form condition does. */
export const lockedRequestForm = namedForm('LockedRequestForm')
/** The form with two wizard steps, the general section and the details section. */
export const wizardRequestForm = namedForm('WizardRequestForm', [
  { titleKey: 'request.section.general', sections: ['general'] },
  { titleKey: 'request.section.details', sections: ['details'] },
])

/** The form with fields of several widths on shared rows, whose save the fixture answers with messages. */
export const columnsRequestForm = namedForm('ColumnsRequestForm', [], columnsSections)

/** The fields of the many-steps form, one in each section and each step. */
const manyStepsFields = [
  fields.text,
  fields.reference,
  fields.enum,
  fields.integer,
  fields.decimal,
  fields.date,
  fields['date-time'],
]

/** The form with seven wizard steps, one field each, so the steps bar shows numbers. */
export const manyStepsRequestForm = namedForm(
  'ManyStepsRequestForm',
  manyStepsFields.map(({ name, labelKey }) => ({ titleKey: labelKey ?? name, sections: [name] })),
  manyStepsFields.map(({ name, labelKey }) => ({
    name,
    titleKey: labelKey ?? name,
    fields: [{ name, readOnly: false }],
  })),
)

const noStateAnswer = () => ({ sections: [], fields: {}, errors: {}, defaults: {} })

/** A save that fails with the given messages, by JSON Pointer. */
const validationFailed = (errors: Record<string, string[]>) => () =>
  new Response(JSON.stringify({ title: 'Validation failed', errors }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  })

/** The answers only the validation errors state uses: no state, and a save that fails on two fields. */
export const invalidFormRoutes: Record<string, () => unknown> = {
  [formStatePath('InvalidRequestForm')]: noStateAnswer,
  [`${requestsPath}?form=InvalidRequestForm`]: validationFailed({
    '/values/title': ['preview.error.title'],
    '/values/quantity': ['preview.error.field'],
  }),
}

/** The answers only the columns state uses: no state, and a save that fails on three fields. */
export const columnsFormRoutes: Record<string, () => unknown> = {
  [formStatePath('ColumnsRequestForm')]: noStateAnswer,
  [`${requestsPath}?form=ColumnsRequestForm`]: validationFailed({
    '/values/title': ['preview.error.title'],
    '/values/amount': ['preview.error.field'],
    '/values/neededOn': ['preview.error.field'],
  }),
}

/** The answers only the read-only state uses: the form state locks the amount. */
export const lockedFormRoutes: Record<string, () => unknown> = {
  [formStatePath('LockedRequestForm')]: () => ({
    sections: [],
    fields: { amount: { visible: true, required: false, readOnly: true } },
    errors: {},
    defaults: {},
  }),
}

/** The answers only the wizard state uses: no state, as the steps are the only difference. */
export const wizardFormRoutes: Record<string, () => unknown> = {
  [formStatePath('WizardRequestForm')]: noStateAnswer,
}

/** The answers only the many-steps state uses: no state, as the number of steps is the only difference. */
export const manyStepsFormRoutes: Record<string, () => unknown> = {
  [formStatePath('ManyStepsRequestForm')]: noStateAnswer,
}

/** The detail widget over a record whose values are all empty, so the Lines table has no rows. */
export const blankDetailWidget: EntityWidgetMetadata = {
  ...detailWidget,
  entity: { ...entity, recordsPath: blankRequestsPath },
}

export const taskInboxWidget: WidgetMetadata = { ...widgetBase, type: 'taskInbox', tasksPath }

export const emptyTaskInboxWidget: WidgetMetadata = { ...taskInboxWidget, tasksPath: emptyTasksPath }

export const processInspectorWidget: WidgetMetadata = {
  ...widgetBase,
  type: 'processInspector',
  process: 'Approve',
  instancesPath,
  deadLettersPath,
}

const requestsByStatus: DataSourceMetadata = {
  name: 'RequestsByStatus',
  rowsPath: requestsByStatusPath,
  entity: 'Request',
  parameters: [],
  pageSize: 100,
  search: false,
  columns: [
    {
      name: 'status',
      type: 'enum',
      labelKey: 'request.status',
      values: ['draft', 'submitted', 'approved'],
      target: null,
    },
    { name: 'requests', type: 'integer', labelKey: null, values: null, target: null },
    { name: 'urgentRequests', type: 'integer', labelKey: null, values: null, target: null },
  ],
}

/** A chart of the requests by status: bars and lines show two counts, and a pie shows one. */
export function chartWidget(kind: ChartKind, rowsPath = requestsByStatusPath): WidgetMetadata {
  const requests = { name: 'requests', labelKey: 'chart.requests' }
  const urgent = { name: 'urgentRequests', labelKey: 'chart.urgentRequests' }
  return {
    ...widgetBase,
    type: 'chart',
    dataSource: { ...requestsByStatus, rowsPath },
    chart: {
      kind,
      titleKey: 'chart.requestsByStatus',
      category: 'status',
      measures: kind === 'pie' ? [requests] : [requests, urgent],
    },
  }
}

const requestTotals: DataSourceMetadata = {
  name: 'RequestTotals',
  rowsPath: requestTotalsPath,
  entity: 'Request',
  parameters: [],
  pageSize: 1,
  search: false,
  columns: [
    { name: 'requests', type: 'integer', labelKey: null, values: null, target: null },
    { name: 'amountSum', type: 'decimal', labelKey: null, values: null, target: null },
  ],
}

/** A kpi tile of the total amount, with the request count as its comparison and no navigate action. */
export const kpiWidget: WidgetMetadata = {
  ...widgetBase,
  type: 'kpi',
  dataSource: requestTotals,
  kpi: {
    measure: 'amountSum',
    labelKey: 'kpi.amount',
    comparison: { measure: 'requests', labelKey: 'kpi.requests' },
    navigate: null,
  },
}

/** The kpi tile with a navigate action, so the whole tile is a link to the Requests page. */
export const linkedKpiWidget: WidgetMetadata = {
  ...kpiWidget,
  kpi: {
    measure: 'requests',
    labelKey: 'kpi.requests',
    comparison: null,
    navigate: {
      type: 'navigate',
      page: 'Requests',
      labelKey: 'kpi.showRequests',
      parameters: {},
      record: null,
      opensForm: false,
      paths: {},
      visibleWhen: null,
    },
  },
}

/** The kpi tile over a data source with no rows, so it shows its empty value. */
export const emptyKpiWidget: WidgetMetadata = {
  ...kpiWidget,
  dataSource: { ...requestTotals, rowsPath: noRowsPath },
}

/** A columns widget: the request table at width 8 and a section with the task inbox at width 4. */
export const columnsWidget: PageWidgetMetadata = {
  type: 'columns',
  columns: [
    { width: 8, widgets: [tableWidget] },
    {
      width: 4,
      widgets: [{ type: 'section', titleKey: 'preview.tasks', collapsed: false, widgets: [taskInboxWidget] }],
    },
  ],
}

/** A tabs widget: the request table in one tab and the task inbox in another. */
export const tabsWidget: PageWidgetMetadata = {
  type: 'tabs',
  tabs: [
    { labelKey: 'preview.requests', widgets: [tableWidget] },
    { labelKey: 'preview.tasks', widgets: [taskInboxWidget] },
  ],
}

/** A section that does not fold, around the task inbox, then one marked `collapsed`, around the request table. */
export const sectionWidgets: PageWidgetMetadata[] = [
  { type: 'section', titleKey: 'preview.tasks', collapsed: false, widgets: [taskInboxWidget] },
  { type: 'section', titleKey: 'preview.requests', collapsed: true, widgets: [tableWidget] },
]

const savedRequest = (id: string, title: string, status: string): RecordItem => ({
  id,
  version: 1,
  values: {
    title,
    quantity: '12',
    amount: '1250.50',
    urgent: true,
    neededOn: '2026-03-18',
    submittedAt: '2026-03-04T09:30:00.000000Z',
    status,
    category: categoryId,
    lines: [
      { description: 'Standing desk', quantity: '2', unitPrice: '850.00', amount: '1700.00', category: categoryId },
      { description: 'Desk lamp', quantity: '10', unitPrice: '-5.00', amount: '-50.00', category: categoryId },
    ],
  },
  labels: {
    category: 'Office furniture',
    lines: [{ category: 'Office furniture' }, { category: 'Office furniture' }],
  },
})

export const savedRecord = savedRequest(requestId, 'Standing desks for the new office', 'submitted')

/**
 * The saved request as the `shell` preview opens it, with Urgent unchecked. A checked box in dark mode is a listed miss
 * of tests/e2e/contrast-baseline.json for the form previews, and the shell's states are not listed there.
 */
const shellRecord: RecordItem = {
  ...savedRecord,
  id: shellRequestId,
  values: { ...savedRecord.values, urgent: false },
}

/** The saved request with no line items, which the empty state of the child collection draws. */
export const emptyLinesRecord: RecordItem = {
  ...savedRecord,
  values: { ...savedRecord.values, lines: [] },
  labels: { category: 'Office furniture' },
}

const recordPage: RecordPage = {
  items: [
    savedRecord,
    savedRequest('7a2d3b4c-5e6f-4a71-9b82-a3c4d5e6f708', 'Replacement laptop chargers', 'approved'),
    savedRequest('8b3e4c5d-6f70-4b82-8c93-b4d5e6f70819', 'Whiteboard markers', 'draft'),
    savedRequest(
      '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
      'Replace the worn carpet tiles on the third floor, the meeting room chairs and the kitchen lights before the April safety audit and the board visit',
      'submitted',
    ),
  ],
  page: 1,
  pageSize: 20,
  totalCount: 4,
}

const emptyRecordPage: RecordPage = { items: [], page: 1, pageSize: 20, totalCount: 0 }

const blankRecord: RecordItem = {
  id: requestId,
  version: 1,
  values: {
    title: null,
    quantity: null,
    amount: null,
    urgent: null,
    neededOn: null,
    submittedAt: null,
    status: null,
    category: null,
    lines: [],
  },
  labels: {},
}

const history: HistoryPage = { items: [], page: 1, pageSize: 20, totalCount: 0 }

const taskPage: TaskPage = {
  items: [
    {
      id: taskId,
      releaseId,
      process: 'Approve',
      step: 'Review',
      labelKey: 'request.task.review',
      subject: { entity: 'Request', id: requestId, label: 'Standing desks for the new office' },
      dueAt: '2026-03-06T17:00:00.000000Z',
      claimedBy: null,
      overdue: true,
      createdAt: '2026-03-04T09:31:00.000000Z',
    },
    {
      id: 'ad5a6e7f-8192-4da4-aeb5-d6f708192a3b',
      releaseId,
      process: 'Approve',
      step: 'Review',
      labelKey: 'request.task.review',
      subject: { entity: 'Request', id: '8b3e4c5d-6f70-4b82-8c93-b4d5e6f70819', label: 'Whiteboard markers' },
      dueAt: null,
      claimedBy: '3f8e9d0c-1b2a-4c3d-8e4f-5a6b7c8d9e0f',
      overdue: false,
      createdAt: '2026-03-05T14:02:00.000000Z',
    },
  ],
  page: 1,
  pageSize: 20,
  totalCount: 2,
}

const emptyTaskPage: TaskPage = { items: [], page: 1, pageSize: 20, totalCount: 0 }

const instancePage: InstancePage = {
  items: [
    {
      id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      subjectId: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
      subjectLabel: 'Whiteboard markers',
      state: 'failed',
      step: 'Notify',
      releaseId,
      releaseNumber: 3,
      createdAt: '2026-03-05T10:00:00.000000Z',
      endedAt: '2026-03-05T10:20:00.000000Z',
    },
    {
      id: instanceId,
      subjectId: requestId,
      subjectLabel: 'Standing desks for the new office',
      state: 'waiting',
      step: 'confirmReceipt',
      releaseId,
      releaseNumber: 3,
      createdAt: '2026-03-04T09:31:00.000000Z',
      endedAt: null,
    },
    {
      id: 'cf7c8091-a3b4-4fc6-80d7-f8192a3b4c5d',
      subjectId: '7a2d3b4c-5e6f-4a71-9b82-a3c4d5e6f708',
      subjectLabel: 'Replace the worn carpet tiles',
      state: 'completed',
      step: 'Done',
      releaseId,
      releaseNumber: 3,
      createdAt: '2026-03-02T11:15:00.000000Z',
      endedAt: '2026-03-03T08:40:00.000000Z',
    },
  ],
  page: 1,
  pageSize: 20,
  totalCount: 3,
}

const deadLetterPage: DeadLetterPage = {
  items: [
    {
      id: 'd08d91a2-b4c5-4ad7-91e8-092a3b4c5d6e',
      kind: 'event.deliver',
      eventId: 'e19ea2b3-c5d6-4be8-a2f9-1a3b4c5d6e7f',
      triggerId: 'f2afb3c4-d6e7-4cf9-b30a-2b4c5d6e7f80',
      processInstanceId: null,
      emailId: null,
      webhookId: null,
      occurrenceAt: '2026-03-04T09:31:00.000000Z',
      attempts: 5,
      lastError: 'System.InvalidOperationException',
      state: 'open',
      reason: null,
      settledBy: null,
      createdAt: '2026-03-04T09:36:00.000000Z',
      settledAt: null,
      commands: ['redeliver', 'discard'],
    },
  ],
  page: 1,
  pageSize: 20,
  totalCount: 1,
}

const categoryPage: RecordPage = {
  items: [{ id: categoryId, version: 1, values: { name: 'Office furniture' }, labels: {} }],
  page: 1,
  pageSize: 20,
  totalCount: 1,
}

const statusGroup = (id: string, status: string, requests: string, urgentRequests: string): RecordItem => ({
  id,
  version: 1,
  values: { status, requests, urgentRequests },
  labels: {},
})

const requestsByStatusPage: RecordPage = {
  items: [
    statusGroup('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', 'draft', '4', '1'),
    statusGroup('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e', 'submitted', '7', '3'),
    statusGroup('3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f', 'approved', '12', '5'),
  ],
  page: 1,
  pageSize: 100,
  totalCount: 3,
}

const requestTotalsPage: RecordPage = {
  items: [
    {
      id: '4d5e6f70-8b9c-4d0e-8f2a-3b4c5d6e7f80',
      version: 1,
      values: { requests: '23', amountSum: '16945.75' },
      labels: {},
    },
  ],
  page: 1,
  pageSize: 1,
  totalCount: 1,
}

/**
 * The tenant's Privacy and Terms addresses, which `GET /api/site` and `GET /api/sites/{path}` give a site that sets none of
 * its own, see docs/reference/legal.md#legal-settings. Both the platform site and the application site use them, so the
 * account menu's Legal group holds Privacy, Terms and Licences.
 */
const tenantLegal: SiteLegal = { privacyUrl: 'https://example.com/privacy', termsUrl: 'https://example.com/terms' }

/** The platform site, with one Home entry, so the platform shell has no sidebar. */
export const platformSite: SiteMetadata = {
  name: 'Axis',
  titleKey: 'shell.title',
  locales: { default: locale, fallback: locale, available: [locale] },
  navigation: [{ key: 'home', path: '/', labelKey: 'shell.nav.home', icon: 'home' }],
  legal: tenantLegal,
}

/**
 * The cell console's host, as `GET /api/site` answers it there, see `src/Axis.Server/Cell/CellEndpoints.cs` and
 * `src/Axis.Server/Presentation/PresentationEndpoints.cs`: the platform site with `cellConsole` set and no legal links.
 */
export const cellConsoleSite: SiteMetadata = { ...platformSite, cellConsole: true, legal: null }

/** The signed-in operator, as `GET /api/cell/session` answers it in `src/Axis.Server/Cell/CellEndpoints.cs`. */
export const cellSession = { displayName: 'Ada Operator' }

/** The cell, as `GET /api/cell` answers it in `src/Axis.Server/Cell/CellEndpoints.cs`, with no restore check run yet. */
export const cellOverview = { id: 'vn-1', region: 'vn', tenants: 12, cap: 50, restoreCheck: null }

/** The application site, with two navigation pages, so its shell has a sidebar that collapses. */
export const applicationSite: ApplicationSite = {
  path: sitePath,
  titleKey: 'site.title',
  locales: { default: locale, fallback: locale, available: [locale] },
  navigation: [
    { page: 'Requests', labelKey: 'nav.requests', icon: 'list' },
    { page: 'Tasks', labelKey: 'nav.tasks', icon: 'tasks' },
    { page: 'Dashboard', labelKey: 'nav.dashboard', icon: 'dashboard' },
    { page: 'Instances', labelKey: 'nav.instances', icon: 'process' },
  ],
  notificationsPath,
  // Request has a form page. Category has none, so it opens on the default record page.
  recordPages: { Request: `/${sitePath}/request`, Category: `/${sitePath}/records/category` },
  legal: tenantLegal,
}

const requestsPage: PageMetadata = {
  name: 'Requests',
  titleKey: 'page.requests',
  parameters: [],
  widgets: [tableWidget],
}

/** The Approvals page: the process inspector over the Approve process, whose instances open on their own page. */
const instancesPage: PageMetadata = {
  name: 'Instances',
  titleKey: 'page.instances',
  parameters: [],
  widgets: [processInspectorWidget],
}

/** A dashboard: two kpi tiles side by side, one of them a link, and a bar chart under them. */
const dashboardPage: PageMetadata = {
  name: 'Dashboard',
  titleKey: 'page.dashboard',
  parameters: [],
  widgets: [
    {
      type: 'columns',
      columns: [
        { width: 6, widgets: [kpiWidget] },
        { width: 6, widgets: [linkedKpiWidget] },
      ],
    },
    chartWidget('bar'),
  ],
}

const tasksPage: PageMetadata = {
  name: 'Tasks',
  titleKey: 'page.tasks',
  parameters: [],
  widgets: [taskInboxWidget],
}

const requestPage: PageMetadata = {
  name: 'Request',
  titleKey: 'request.label',
  parameters: [],
  widgets: [formWidget],
}

/** The default record page of a category: one form over every field, as the record page route answers it. */
const categoryRecordPage: PageMetadata = {
  name: 'records/Category',
  titleKey: 'category.label',
  parameters: [],
  widgets: [
    {
      ...formWidget,
      entity: categoryEntity,
      form: null,
      actions: [],
      access: {
        actions: ['read', 'create', 'update', 'delete'],
        createFields: ['name'],
        updateFields: ['name'],
      },
    },
  ],
}

const categoryRecord: RecordItem = {
  id: categoryId,
  version: 1,
  values: { name: 'Office furniture' },
  labels: {},
}

export const currentUser: CurrentUser = {
  id: '3f8e9d0c-1b2a-4c3d-8e4f-5a6b7c8d9e0f',
  displayName: 'Alex Morgan',
  roles: ['Author', 'Operator', 'Administrator'],
  studio: true,
  studioPublisher: false,
  studioCreate: false,
  studioPreviewHost: null,
  studioTest: false,
  studioAi: false,
  studioDeveloper: false,
  console: true,
  users: true,
  tenantStatus: 'active',
  billingUrl: null,
  tenantExports: false,
  pastDueUntil: null,
  operatorTerms: null,
}

/** The operator's new terms and data processing agreement that the New terms states wait on. */
export const newTermsDocument: OperatorTermsDocument = { version: '2', url: 'https://axis.example.com/terms' }
export const newDpaDocument: OperatorTermsDocument = { version: '2', url: 'https://axis.example.com/dpa' }

/** The administrator of the shell's states with the operator's new terms waiting, see docs/reference/shell.md#design-system-previews. */
export function waitingUser(waiting: { terms?: OperatorTermsDocument; dpa?: OperatorTermsDocument }): CurrentUser {
  return {
    ...currentUser,
    operatorTerms: {
      terms: waiting.terms ?? null,
      dpa: waiting.dpa ?? null,
      privacy: { version: '3', url: 'https://axis.example.com/privacy' },
    },
  }
}

/** The texts of the instance's release: its process's title and its steps' labels, in English. */
const approveTexts: Record<string, string> = {
  'process.approve.title': 'Purchase approval',
  'process.approve.checkBudget': 'Check the budget',
  'process.approve.withinBudget': 'Within budget',
  'process.approve.review': 'Review the request',
  'process.approve.createOrder': 'Create the order',
  'process.approve.arrangeDelivery': 'Arrange delivery',
  'process.approve.confirmReceipt': 'Confirm receipt',
  'process.approve.done': 'Done',
  'process.approve.outcome.approve': 'Approve',
  'process.approve.outcome.reject': 'Reject',
  'process.delivery.title': 'Delivery',
  'process.contract.title': 'Contract approval',
  'process.contract.intake': 'Check contract value',
  'process.contract.reviews': 'Department reviews',
  'process.contract.legalReview': 'Legal review',
  'process.contract.legalDone': 'Legal done',
  'process.contract.financeCheck': 'Verify budget',
  'process.contract.financeApproval': 'Finance approval',
  'process.contract.financeDone': 'Finance done',
  'process.contract.securityReview': 'Security review',
  'process.contract.securityDone': 'Security done',
  'process.contract.complianceCheck': 'Compliance check',
  'process.contract.complianceDone': 'Compliance done',
  'process.contract.boardApproval': 'Board sign-off',
  'process.contract.done': 'Done',
  'process.orderLines.title': 'Check order lines',
  'process.orderLines.prepare': 'Prepare order',
  'process.orderLines.checkLines': 'Check line items',
  'process.orderLines.callErp': 'Check ERP stock',
  'process.orderLines.approveLine': 'Approve line',
  'process.orderLines.notifyBuyer': 'Notify buyer',
  'process.orderLines.lineDone': 'Line done',
  'process.orderLines.summarize': 'Summarize order',
  'process.orderLines.done': 'Done',
}

/**
 * A release's texts, as a site reads a release it shows work from and as the operator console reads it by its id: the
 * site's texts with its process's own.
 */
const releaseTextsAnswer = () => ({ locale, texts: { ...siteTexts, ...approveTexts } })

/**
 * The waiting instance that the Process instance state opens. Its path has a decision that took its fallback, a review
 * that a person completed, an order call that succeeded on its third attempt, a sub-process that completed, and an open
 * task, so History has each kind of run. Its Data tab reads that it had no input and has not ended.
 */
const instanceDetail: InstanceDetail = {
  id: instanceId,
  process: 'Approve',
  processTitleKey: 'process.approve.title',
  subjectId: requestId,
  subjectEntity: 'Request',
  subjectLabel: 'Standing desks for the new office',
  releaseId,
  releaseNumber: 3,
  state: 'waiting',
  step: 'confirmReceipt',
  timerDueAt: null,
  createdAt: '2026-03-04T09:31:00.000000Z',
  endedAt: null,
  startedBy: { kind: 'person', name: currentUser.displayName, id: currentUser.id, via: 'request.submit' },
  input: null,
  result: null,
  studio: null,
  graph: {
    start: 'checkBudget',
    steps: [
      {
        name: 'checkBudget',
        type: 'decision',
        labelKey: 'process.approve.checkBudget',
        event: null,
        eventLabelKey: null,
        transitions: [
          {
            next: 'createOrder',
            on: '0',
            branch: 'withinBudget',
            labelKey: 'process.approve.withinBudget',
            after: null,
          },
          { next: 'review', on: 'otherwise', branch: null, labelKey: null, after: null },
        ],
      },
      {
        name: 'review',
        type: 'task',
        labelKey: 'process.approve.review',
        event: null,
        eventLabelKey: null,
        transitions: [
          {
            next: 'createOrder',
            on: 'approve',
            branch: null,
            labelKey: 'process.approve.outcome.approve',
            after: null,
          },
          { next: 'done', on: 'reject', branch: null, labelKey: 'process.approve.outcome.reject', after: null },
        ],
      },
      {
        name: 'createOrder',
        type: 'operation',
        labelKey: 'process.approve.createOrder',
        event: null,
        eventLabelKey: null,
        transitions: [{ next: 'arrangeDelivery', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'arrangeDelivery',
        type: 'subProcess',
        labelKey: 'process.approve.arrangeDelivery',
        event: null,
        eventLabelKey: null,
        transitions: [{ next: 'confirmReceipt', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'confirmReceipt',
        type: 'task',
        labelKey: 'process.approve.confirmReceipt',
        event: null,
        eventLabelKey: null,
        transitions: [
          { next: 'done', on: 'approve', branch: null, labelKey: 'process.approve.outcome.approve', after: null },
        ],
      },
      {
        name: 'done',
        type: 'end',
        labelKey: 'process.approve.done',
        event: null,
        eventLabelKey: null,
        transitions: [],
      },
    ],
  },
  path: [
    {
      step: 'checkBudget',
      startedAt: '2026-03-04T09:31:00.000000Z',
      finishedAt: '2026-03-04T09:31:00.010000Z',
      decision: 'otherwise',
      output: null,
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'review',
      startedAt: '2026-03-04T09:31:00.020000Z',
      finishedAt: '2026-03-04T09:31:00.030000Z',
      decision: null,
      output: { state: 'waiting', taskId: 'c5d6e7f8-0a1b-4c2d-8e3f-4a5b6c7d8e9f' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'review',
      startedAt: '2026-03-04T15:12:00.000000Z',
      finishedAt: '2026-03-04T15:12:00.010000Z',
      decision: 'approve',
      output: { state: 'completed', taskId: 'c5d6e7f8-0a1b-4c2d-8e3f-4a5b6c7d8e9f' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'createOrder',
      startedAt: '2026-03-04T15:12:00.020000Z',
      finishedAt: '2026-03-04T15:12:03.000000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'arrangeDelivery',
      startedAt: '2026-03-04T15:12:03.100000Z',
      finishedAt: '2026-03-04T15:20:00.050000Z',
      decision: null,
      output: { state: 'completed', childId: 'e7f8a9b0-2c3d-4e4f-8a5b-6c7d8e9f0a1b' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'confirmReceipt',
      startedAt: '2026-03-04T15:20:00.100000Z',
      finishedAt: '2026-03-04T15:20:00.120000Z',
      decision: null,
      output: { state: 'waiting', taskId: 'd6e7f8a9-1b2c-4d3e-9f4a-5b6c7d8e9f0a' },
      error: null,
      problem: null,
      traceId: null,
    },
  ],
  tasks: [
    {
      id: 'c5d6e7f8-0a1b-4c2d-8e3f-4a5b6c7d8e9f',
      step: 'review',
      assigneeKind: 'role',
      assignee: 'Manager',
      assigneeId: currentUser.id,
      state: 'completed',
      outcome: 'approve',
      completedBy: currentUser.displayName,
      completedById: currentUser.id,
      createdAt: '2026-03-04T09:31:00.020000Z',
      dueAt: '2026-03-05T17:00:00.000000Z',
      completedAt: '2026-03-04T15:12:00.000000Z',
    },
    {
      id: 'd6e7f8a9-1b2c-4d3e-9f4a-5b6c7d8e9f0a',
      step: 'confirmReceipt',
      assigneeKind: 'role',
      assignee: 'Operator',
      assigneeId: null,
      state: 'open',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T15:20:00.120000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: null,
    },
  ],
  calls: [
    {
      id: 'f8a9b0c1-3d4e-4f5a-9b6c-7d8e9f0a1b2c',
      kind: 'connector',
      step: 'createOrder',
      connector: 'ERP',
      operation: 'createPurchaseOrder',
      state: 'succeeded',
      attempts: [
        {
          kind: 'attempt',
          number: 1,
          startedAt: '2026-03-04T15:12:00.100000Z',
          finishedAt: '2026-03-04T15:12:01.000000Z',
          outcome: 'retryable',
          httpStatus: 503,
          error: null,
          problem: null,
          traceId: null,
        },
        {
          kind: 'attempt',
          number: 2,
          startedAt: '2026-03-04T15:12:01.500000Z',
          finishedAt: '2026-03-04T15:12:02.000000Z',
          outcome: 'retryable',
          httpStatus: 503,
          error: null,
          problem: null,
          traceId: null,
        },
        {
          kind: 'attempt',
          number: 3,
          startedAt: '2026-03-04T15:12:02.500000Z',
          finishedAt: '2026-03-04T15:12:03.000000Z',
          outcome: 'succeeded',
          httpStatus: 201,
          error: null,
          problem: null,
          traceId: null,
          response: {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
            body: '{"orderId":"PO-2201"}',
            truncated: false,
          },
        },
      ],
      input: { item: 'Standing desks', quantity: 4, amount: '1250.50' },
      inputHidden: false,
      request: {
        method: 'POST',
        url: 'https://erp.example.com/api/purchase-orders',
        query: {},
        headers: { 'Content-Type': 'application/json' },
        body: '{"item":"Standing desks","quantity":4,"amount":"1250.50"}',
        truncated: false,
      },
      resolvable: false,
    },
  ],
  parent: null,
  subProcesses: [
    {
      id: 'e7f8a9b0-2c3d-4e4f-8a5b-6c7d8e9f0a1b',
      process: 'Delivery',
      processTitleKey: 'process.delivery.title',
      step: 'arrangeDelivery',
      state: 'completed',
      createdAt: '2026-03-04T15:12:03.250000Z',
      endedAt: '2026-03-04T15:20:00.000000Z',
    },
  ],
  commands: ['cancel'],
}

/**
 * Proposed (#4408, D155): a waiting instance inside a `parallel` block (`count: 2`) with four branches — one
 * `completed` (`legal`), two active (`finance`, after a completed step, and `security`), and one `cancelled`
 * (`compliance`) — so Step 1 shows nested block and branch frames, completion rule with progress, every branch state,
 * multiple active steps and the Go to the current step menu at once.
 */
const parallelInstanceDetail: InstanceDetail = {
  id: parallelInstanceId,
  process: 'ContractApproval',
  processTitleKey: 'process.contract.title',
  subjectId: requestId,
  subjectEntity: 'Request',
  subjectLabel: 'Annual cloud infrastructure contract',
  releaseId,
  releaseNumber: 4,
  state: 'waiting',
  step: 'reviews',
  timerDueAt: null,
  createdAt: '2026-03-04T09:15:00.000000Z',
  endedAt: null,
  startedBy: { kind: 'person', name: currentUser.displayName, id: currentUser.id, via: 'request.submit' },
  input: null,
  result: null,
  studio: null,
  graph: {
    start: 'intake',
    steps: [
      {
        name: 'intake',
        type: 'decision',
        labelKey: 'process.contract.intake',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [{ next: 'reviews', on: '0', branch: 'needsReview', labelKey: null, after: null }],
      },
      {
        name: 'reviews',
        type: 'parallel',
        labelKey: 'process.contract.reviews',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        completion: { rule: 'count', count: 2 },
        transitions: [{ next: 'boardApproval', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'legalReview',
        type: 'task',
        labelKey: 'process.contract.legalReview',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'legal',
        completion: { rule: 'majority' },
        transitions: [
          { next: 'legalDone', on: 'approve', branch: null, labelKey: 'process.approve.outcome.approve', after: null },
        ],
      },
      {
        name: 'legalDone',
        type: 'end',
        labelKey: 'process.contract.legalDone',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'legal',
        transitions: [],
      },
      {
        name: 'financeCheck',
        type: 'operation',
        labelKey: 'process.contract.financeCheck',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'finance',
        transitions: [{ next: 'financeApproval', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'financeApproval',
        type: 'task',
        labelKey: 'process.contract.financeApproval',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'finance',
        completion: { rule: 'majority' },
        transitions: [
          {
            next: 'financeDone',
            on: 'approve',
            branch: null,
            labelKey: 'process.approve.outcome.approve',
            after: null,
          },
        ],
      },
      {
        name: 'financeDone',
        type: 'end',
        labelKey: 'process.contract.financeDone',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'finance',
        transitions: [],
      },
      {
        name: 'securityReview',
        type: 'task',
        labelKey: 'process.contract.securityReview',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'security',
        transitions: [
          {
            next: 'securityDone',
            on: 'approve',
            branch: null,
            labelKey: 'process.approve.outcome.approve',
            after: null,
          },
        ],
      },
      {
        name: 'securityDone',
        type: 'end',
        labelKey: 'process.contract.securityDone',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'security',
        transitions: [],
      },
      {
        name: 'complianceCheck',
        type: 'task',
        labelKey: 'process.contract.complianceCheck',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'compliance',
        transitions: [
          {
            next: 'complianceDone',
            on: 'approve',
            branch: null,
            labelKey: 'process.approve.outcome.approve',
            after: null,
          },
        ],
      },
      {
        name: 'complianceDone',
        type: 'end',
        labelKey: 'process.contract.complianceDone',
        event: null,
        eventLabelKey: null,
        block: 'reviews',
        branch: 'compliance',
        transitions: [],
      },
      {
        name: 'boardApproval',
        type: 'task',
        labelKey: 'process.contract.boardApproval',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [
          { next: 'done', on: 'approve', branch: null, labelKey: 'process.approve.outcome.approve', after: null },
        ],
      },
      {
        name: 'done',
        type: 'end',
        labelKey: 'process.contract.done',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [],
      },
    ],
  },
  paths: [
    {
      id: 'p-legal-0001',
      parentPathId: null,
      block: 'reviews',
      branch: 'legal',
      pass: null,
      state: 'completed',
      step: 'legalDone',
      revision: 2,
      createdAt: '2026-03-04T09:15:00.050000Z',
      endedAt: '2026-03-04T09:33:00.000000Z',
      commands: [],
    },
    {
      id: 'p-finance-0002',
      parentPathId: null,
      block: 'reviews',
      branch: 'finance',
      pass: null,
      state: 'waiting',
      step: 'financeApproval',
      revision: 2,
      createdAt: '2026-03-04T09:15:00.050000Z',
      endedAt: null,
      commands: ['cancel'],
    },
    {
      id: 'p-security-0003',
      parentPathId: null,
      block: 'reviews',
      branch: 'security',
      pass: null,
      state: 'waiting',
      step: 'securityReview',
      revision: 1,
      createdAt: '2026-03-04T09:15:00.050000Z',
      endedAt: null,
      commands: ['cancel'],
    },
    {
      id: 'p-compliance-0004',
      parentPathId: null,
      block: 'reviews',
      branch: 'compliance',
      pass: null,
      state: 'cancelled',
      step: 'complianceCheck',
      revision: 2,
      createdAt: '2026-03-04T09:15:00.050000Z',
      endedAt: '2026-03-04T09:42:00.000000Z',
      commands: [],
    },
  ],
  path: [
    {
      step: 'intake',
      pathId: null,
      pass: null,
      startedAt: '2026-03-04T09:15:00.000000Z',
      finishedAt: '2026-03-04T09:15:00.020000Z',
      decision: '0',
      output: null,
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'reviews',
      pathId: null,
      pass: null,
      startedAt: '2026-03-04T09:15:00.030000Z',
      finishedAt: '2026-03-04T09:15:00.050000Z',
      decision: null,
      output: { state: 'waiting' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'legalReview',
      pathId: 'p-legal-0001',
      pass: null,
      startedAt: '2026-03-04T09:15:00.060000Z',
      finishedAt: '2026-03-04T09:15:00.080000Z',
      decision: null,
      output: { state: 'waiting', taskId: 't-legal-0001' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'legalReview',
      pathId: 'p-legal-0001',
      pass: null,
      startedAt: '2026-03-04T09:32:59.000000Z',
      finishedAt: '2026-03-04T09:32:59.500000Z',
      decision: 'approve',
      output: { state: 'completed', taskId: 't-legal-0001' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'legalDone',
      pathId: 'p-legal-0001',
      pass: null,
      startedAt: '2026-03-04T09:32:59.600000Z',
      finishedAt: '2026-03-04T09:33:00.000000Z',
      decision: null,
      output: { state: 'completed' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'financeCheck',
      pathId: 'p-finance-0002',
      pass: null,
      startedAt: '2026-03-04T09:15:00.060000Z',
      finishedAt: '2026-03-04T09:15:03.200000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'financeApproval',
      pathId: 'p-finance-0002',
      pass: null,
      startedAt: '2026-03-04T09:15:03.250000Z',
      finishedAt: '2026-03-04T09:15:03.280000Z',
      decision: null,
      output: { state: 'waiting', taskId: 't-finance-0002' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'securityReview',
      pathId: 'p-security-0003',
      pass: null,
      startedAt: '2026-03-04T09:15:00.060000Z',
      finishedAt: '2026-03-04T09:15:00.080000Z',
      decision: null,
      output: { state: 'waiting', taskId: 't-security-0003' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'complianceCheck',
      pathId: 'p-compliance-0004',
      pass: null,
      startedAt: '2026-03-04T09:15:00.060000Z',
      finishedAt: '2026-03-04T09:42:00.000000Z',
      decision: null,
      output: { command: 'cancel' },
      error: null,
      problem: null,
      traceId: null,
    },
  ],
  tasks: [
    {
      id: 't-legal-0001',
      step: 'legalReview',
      pathId: 'p-legal-0001',
      pass: null,
      assigneeKind: 'user',
      assignee: 'Priya Raman',
      assigneeId: shellUserId,
      state: 'completed',
      outcome: 'approve',
      completedBy: 'Priya Raman',
      completedById: shellUserId,
      createdAt: '2026-03-04T09:15:00.080000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: '2026-03-04T09:24:10.000000Z',
      commands: [],
    },
    {
      id: 't-legal-0002',
      step: 'legalReview',
      pathId: 'p-legal-0001',
      pass: null,
      assigneeKind: 'user',
      assignee: currentUser.displayName,
      assigneeId: currentUser.id,
      state: 'completed',
      outcome: 'approve',
      completedBy: currentUser.displayName,
      completedById: currentUser.id,
      createdAt: '2026-03-04T09:15:00.080000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: '2026-03-04T09:32:59.500000Z',
      commands: [],
    },
    {
      id: 't-legal-0003',
      step: 'legalReview',
      pathId: 'p-legal-0001',
      pass: null,
      assigneeKind: 'user',
      assignee: 'Tomas Berg',
      assigneeId: 'c6f70819-2d3e-4f40-9b5c-6d7e8f9a0b1c',
      state: 'closed',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T09:15:00.080000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: null,
      commands: [],
    },
    {
      id: 't-finance-0001',
      step: 'financeApproval',
      pathId: 'p-finance-0002',
      pass: null,
      assigneeKind: 'user',
      assignee: 'Priya Raman',
      assigneeId: shellUserId,
      state: 'completed',
      outcome: 'approve',
      completedBy: 'Priya Raman',
      completedById: shellUserId,
      createdAt: '2026-03-04T09:15:03.280000Z',
      dueAt: '2026-03-05T17:00:00.000000Z',
      completedAt: '2026-03-04T10:12:00.000000Z',
      commands: [],
    },
    {
      id: 't-finance-0002',
      step: 'financeApproval',
      pathId: 'p-finance-0002',
      pass: null,
      assigneeKind: 'user',
      assignee: 'Tomas Berg',
      assigneeId: 'c6f70819-2d3e-4f40-9b5c-6d7e8f9a0b1c',
      state: 'completed',
      outcome: 'approve',
      completedBy: 'Tomas Berg',
      completedById: 'c6f70819-2d3e-4f40-9b5c-6d7e8f9a0b1c',
      createdAt: '2026-03-04T09:15:03.280000Z',
      dueAt: '2026-03-05T17:00:00.000000Z',
      completedAt: '2026-03-04T11:05:00.000000Z',
      commands: [],
    },
    {
      id: 't-finance-0003',
      step: 'financeApproval',
      pathId: 'p-finance-0002',
      pass: null,
      assigneeKind: 'user',
      assignee: 'Lena Fischer',
      assigneeId: 'd708192a-3e4f-4051-8c6d-7e8f9a0b1c2d',
      state: 'open',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T09:15:03.280000Z',
      dueAt: '2026-03-05T17:00:00.000000Z',
      completedAt: null,
      commands: ['cancel'],
    },
    {
      id: 't-finance-0004',
      step: 'financeApproval',
      pathId: 'p-finance-0002',
      pass: null,
      assigneeKind: 'user',
      assignee: currentUser.displayName,
      assigneeId: currentUser.id,
      state: 'cancelled',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T09:15:03.280000Z',
      dueAt: '2026-03-05T17:00:00.000000Z',
      completedAt: null,
      commands: [],
    },
    {
      id: 't-security-0003',
      step: 'securityReview',
      pathId: 'p-security-0003',
      pass: null,
      assigneeKind: 'role',
      assignee: 'Security',
      assigneeId: null,
      state: 'open',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T09:15:00.080000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: null,
      commands: [],
    },
    {
      id: 't-compliance-0004',
      step: 'complianceCheck',
      pathId: 'p-compliance-0004',
      pass: null,
      assigneeKind: 'role',
      assignee: 'Compliance',
      assigneeId: null,
      state: 'cancelled',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T09:15:00.080000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: null,
      commands: [],
    },
  ],
  calls: [],
  parent: null,
  subProcesses: [],
  commands: ['cancel'],
}

/**
 * Proposed (#4408, D155): a waiting instance inside a `repeat` block with five passes — pass 1 completed on the happy
 * path, pass 2 completed through an `onError` (`error:call`) path, passes 3 and 4 waiting for a person on `approveLine`,
 * and pass 5 running `callErp` — so Step 2 shows the repeat block frame, pass progress, pass switcher (`All 5 passes`
 * and per-pass filtering), and error paths drawn in `dangerText` when taken.
 */
const repeatInstanceDetail: InstanceDetail = {
  id: repeatInstanceId,
  process: 'CheckOrderLines',
  processTitleKey: 'process.orderLines.title',
  subjectId: requestId,
  subjectEntity: 'Request',
  subjectLabel: 'Q4 office equipment order (5 lines)',
  releaseId,
  releaseNumber: 5,
  state: 'waiting',
  step: 'checkLines',
  timerDueAt: null,
  createdAt: '2026-03-04T10:00:00.000000Z',
  endedAt: null,
  startedBy: { kind: 'person', name: currentUser.displayName, id: currentUser.id, via: 'request.submit' },
  input: null,
  result: null,
  // Proposed (#4408, D155): the variables of docs/reference/process-inspection.md#instance-detail, planned for M38: a
  // gathered list, a running total, a value not set yet and one the reader may not read.
  variables: [
    { name: 'approvedLines', type: 'text', list: true, value: ['Standing desk', 'Monitor arm'], hidden: false },
    { name: 'approvedTotal', type: 'decimal', list: false, value: '1840.00', hidden: false },
    { name: 'rejectedLines', type: 'integer', list: false, value: '0', hidden: false },
    { name: 'buyerNote', type: 'text', list: false, value: null, hidden: false },
    { name: 'supplierDiscount', type: 'decimal', list: false, value: null, hidden: true },
  ],
  studio: null,
  graph: {
    start: 'prepare',
    steps: [
      {
        name: 'prepare',
        type: 'operation',
        labelKey: 'process.orderLines.prepare',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [{ next: 'checkLines', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'checkLines',
        type: 'repeat',
        labelKey: 'process.orderLines.checkLines',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [{ next: 'summarize', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'callErp',
        type: 'operation',
        labelKey: 'process.orderLines.callErp',
        event: null,
        eventLabelKey: null,
        block: 'checkLines',
        branch: null,
        transitions: [
          { next: 'approveLine', on: null, branch: null, labelKey: null, after: null },
          { next: 'notifyBuyer', on: 'error:call', branch: null, labelKey: null, after: null },
        ],
      },
      {
        name: 'approveLine',
        type: 'task',
        labelKey: 'process.orderLines.approveLine',
        event: null,
        eventLabelKey: null,
        block: 'checkLines',
        branch: null,
        transitions: [
          { next: 'lineDone', on: 'approve', branch: null, labelKey: 'process.approve.outcome.approve', after: null },
        ],
      },
      {
        name: 'notifyBuyer',
        type: 'operation',
        labelKey: 'process.orderLines.notifyBuyer',
        event: null,
        eventLabelKey: null,
        block: 'checkLines',
        branch: null,
        transitions: [{ next: 'lineDone', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'lineDone',
        type: 'end',
        labelKey: 'process.orderLines.lineDone',
        event: null,
        eventLabelKey: null,
        block: 'checkLines',
        branch: null,
        transitions: [],
      },
      {
        name: 'summarize',
        type: 'operation',
        labelKey: 'process.orderLines.summarize',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [{ next: 'done', on: null, branch: null, labelKey: null, after: null }],
      },
      {
        name: 'done',
        type: 'end',
        labelKey: 'process.orderLines.done',
        event: null,
        eventLabelKey: null,
        block: null,
        branch: null,
        transitions: [],
      },
    ],
  },
  paths: [
    {
      id: 'p-line-0001',
      parentPathId: null,
      block: 'checkLines',
      branch: null,
      pass: 1,
      state: 'completed',
      step: 'lineDone',
      revision: 3,
      createdAt: '2026-03-04T10:00:01.000000Z',
      endedAt: '2026-03-04T10:08:00.000000Z',
      commands: [],
    },
    {
      id: 'p-line-0002',
      parentPathId: null,
      block: 'checkLines',
      branch: null,
      pass: 2,
      state: 'completed',
      step: 'lineDone',
      revision: 3,
      createdAt: '2026-03-04T10:00:01.000000Z',
      endedAt: '2026-03-04T10:00:05.500000Z',
      commands: [],
    },
    {
      id: 'p-line-0003',
      parentPathId: null,
      block: 'checkLines',
      branch: null,
      pass: 3,
      state: 'waiting',
      step: 'approveLine',
      revision: 2,
      createdAt: '2026-03-04T10:00:01.000000Z',
      endedAt: null,
      commands: ['cancel'],
    },
    {
      id: 'p-line-0004',
      parentPathId: null,
      block: 'checkLines',
      branch: null,
      pass: 4,
      state: 'waiting',
      step: 'approveLine',
      revision: 2,
      createdAt: '2026-03-04T10:00:05.600000Z',
      endedAt: null,
      commands: ['cancel'],
    },
    {
      id: 'p-line-0005',
      parentPathId: null,
      block: 'checkLines',
      branch: null,
      pass: 5,
      state: 'running',
      step: 'callErp',
      revision: 1,
      createdAt: '2026-03-04T10:08:00.100000Z',
      endedAt: null,
      commands: ['cancel'],
    },
  ],
  path: [
    {
      step: 'prepare',
      pathId: null,
      pass: null,
      startedAt: '2026-03-04T10:00:00.000000Z',
      finishedAt: '2026-03-04T10:00:00.900000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'checkLines',
      pathId: null,
      pass: null,
      startedAt: '2026-03-04T10:00:00.950000Z',
      finishedAt: '2026-03-04T10:00:01.000000Z',
      decision: null,
      output: { state: 'waiting', totalPasses: 5 },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'callErp',
      pathId: 'p-line-0001',
      pass: 1,
      startedAt: '2026-03-04T10:00:01.050000Z',
      finishedAt: '2026-03-04T10:00:02.450000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'approveLine',
      pathId: 'p-line-0001',
      pass: 1,
      startedAt: '2026-03-04T10:00:02.500000Z',
      finishedAt: '2026-03-04T10:00:02.550000Z',
      decision: null,
      output: { state: 'waiting', taskId: 't-line-0001' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'approveLine',
      pathId: 'p-line-0001',
      pass: 1,
      startedAt: '2026-03-04T10:07:59.000000Z',
      finishedAt: '2026-03-04T10:07:59.400000Z',
      decision: 'approve',
      output: { state: 'completed', taskId: 't-line-0001' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'lineDone',
      pathId: 'p-line-0001',
      pass: 1,
      startedAt: '2026-03-04T10:07:59.500000Z',
      finishedAt: '2026-03-04T10:08:00.000000Z',
      decision: null,
      output: { state: 'completed' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'callErp',
      pathId: 'p-line-0002',
      pass: 2,
      startedAt: '2026-03-04T10:00:01.050000Z',
      finishedAt: '2026-03-04T10:00:04.100000Z',
      decision: null,
      output: { error: 'call', next: 'notifyBuyer' },
      error: 'The call to ERP could not reach the service.',
      problem: { code: 'unavailable', values: {} },
      traceId: null,
    },
    {
      step: 'notifyBuyer',
      pathId: 'p-line-0002',
      pass: 2,
      startedAt: '2026-03-04T10:00:04.200000Z',
      finishedAt: '2026-03-04T10:00:05.100000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'lineDone',
      pathId: 'p-line-0002',
      pass: 2,
      startedAt: '2026-03-04T10:00:05.200000Z',
      finishedAt: '2026-03-04T10:00:05.500000Z',
      decision: null,
      output: { state: 'completed' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'callErp',
      pathId: 'p-line-0003',
      pass: 3,
      startedAt: '2026-03-04T10:00:01.050000Z',
      finishedAt: '2026-03-04T10:00:02.600000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'approveLine',
      pathId: 'p-line-0003',
      pass: 3,
      startedAt: '2026-03-04T10:00:02.650000Z',
      finishedAt: '2026-03-04T10:00:02.700000Z',
      decision: null,
      output: { state: 'waiting', taskId: 't-line-0003' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'callErp',
      pathId: 'p-line-0004',
      pass: 4,
      startedAt: '2026-03-04T10:00:05.650000Z',
      finishedAt: '2026-03-04T10:00:07.150000Z',
      decision: null,
      output: { state: 'succeeded' },
      error: null,
      problem: null,
      traceId: null,
    },
    {
      step: 'approveLine',
      pathId: 'p-line-0004',
      pass: 4,
      startedAt: '2026-03-04T10:00:07.200000Z',
      finishedAt: '2026-03-04T10:00:07.250000Z',
      decision: null,
      output: { state: 'waiting', taskId: 't-line-0004' },
      error: null,
      problem: null,
      traceId: null,
    },
  ],
  tasks: [
    {
      id: 't-line-0001',
      step: 'approveLine',
      pathId: 'p-line-0001',
      pass: 1,
      assigneeKind: 'role',
      assignee: 'Buyer',
      assigneeId: currentUser.id,
      state: 'completed',
      outcome: 'approve',
      completedBy: currentUser.displayName,
      completedById: currentUser.id,
      createdAt: '2026-03-04T10:00:02.550000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: '2026-03-04T10:07:59.400000Z',
      commands: [],
    },
    {
      id: 't-line-0003',
      step: 'approveLine',
      pathId: 'p-line-0003',
      pass: 3,
      assigneeKind: 'role',
      assignee: 'Buyer',
      assigneeId: null,
      state: 'open',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T10:00:02.700000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: null,
      commands: [],
    },
    {
      id: 't-line-0004',
      step: 'approveLine',
      pathId: 'p-line-0004',
      pass: 4,
      assigneeKind: 'role',
      assignee: 'Buyer',
      assigneeId: null,
      state: 'open',
      outcome: null,
      completedBy: null,
      completedById: null,
      createdAt: '2026-03-04T10:00:07.250000Z',
      dueAt: '2026-03-06T17:00:00.000000Z',
      completedAt: null,
      commands: [],
    },
  ],
  calls: [],
  parent: null,
  subProcesses: [],
  commands: ['cancel'],
}

/**
 * The first task of the inbox as the task page reads it: open, claimed by the signed-in person and overdue. Its subject
 * is the shell's request, with Urgent unchecked, as `shellRecord` says.
 */
const openTask: TaskItem = {
  ...taskPage.items[0],
  subject: { entity: 'Request', id: shellRequestId, label: shellRecord.values.title as string },
  instanceId: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d',
  state: 'open',
  assignee: { user: null, role: 'Operator' },
  claimedBy: currentUser.id,
  overdue: true,
  commands: ['release', 'reassign'],
  reassignRoles: [],
  outcomes: [
    { name: 'approve', labelKey: 'request.outcome.approve' },
    { name: 'reject', labelKey: 'request.outcome.reject' },
  ],
  form: { ...formWidget.form!, entity: formWidget.entity! },
  completedAt: null,
  completedBy: null,
  outcome: null,
}

const ownAuthenticators: OwnAuthenticators = {
  account: true,
  authenticators: [
    { id: '7a1f0c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b', label: 'Phone', createdAt: '2026-10-02T09:15:00Z' },
    { id: '8b2e1d3f-4c5a-4f6b-9b7c-8d9e0f1a2b3c', label: 'Tablet', createdAt: '2026-11-04T14:30:00Z' },
  ],
}

/** The secrets of the account page's Secrets tab: one used and one never used. Names are in upper case, as the server keeps them. */
const ownSecrets: OwnSecret[] = [
  { name: 'GITHUB_TOKEN', updatedAt: '2026-11-12T09:30:00Z', lastUsedAt: null },
  { name: 'OPENAI_KEY', updatedAt: '2026-11-18T14:05:00Z', lastUsedAt: '2026-11-19T08:00:00Z' },
]

/** The id of the first AI connection, which the Account AI edit state opens. */
export const ownAiConnectionId = '0198f3a0-5b1c-7d2e-8f3a-4b5c6d7e8f01'

/**
 * The AI connections of the account page's AI tab: one on Anthropic's own API that reads the secret OPENAI_KEY, and one on a
 * custom endpoint whose secret OLD_KEY is not among `ownSecrets`, so its row shows the Missing tag.
 */
const ownAiConnections: OwnAiConnection[] = [
  {
    id: ownAiConnectionId,
    name: 'Work Claude',
    provider: 'anthropic',
    endpoint: null,
    secretName: 'OPENAI_KEY',
    updatedAt: '2026-11-20T10:15:00Z',
    lastUsedAt: null,
  },
  {
    id: '0198f3a0-5b1c-7d2e-8f3a-4b5c6d7e8f02',
    name: 'Office gateway',
    provider: 'openai-compatible',
    endpoint: 'https://llm.example.com/v1',
    secretName: 'OLD_KEY',
    updatedAt: '2026-11-21T16:40:00Z',
    lastUsedAt: null,
  },
]

/**
 * The agent host's public key, as `GET /api/agent-host/key` answers it, so the Secrets states can seal a value in the
 * browser. It is the recipient key of RFC 9180 appendix A.3.1, and its `keyId` is its RFC 7638 thumbprint, which the
 * browser checks, see docs/reference/keys-and-data-protection.md#the-agent-hosts-public-key.
 */
const agentHostKey = {
  keyId: '3B8Nu0n5neDpB7gjxP1Fvpm5vlSVA3dMW8JP5H_eLTE',
  kem: 16,
  kdf: 1,
  aead: 2,
  publicKey: {
    kty: 'EC',
    crv: 'P-256',
    x: '_owZzgkFGR68KYqSRXklMfJvDOziRgY56Lw5y39waoI',
    y: 'anebTPlpuKDlOcf2L7PTCtaqj4DjDx0Siq_WiiznLqA',
  },
}

const ownSessions: OwnSessions = {
  endAllowed: true,
  sessions: [
    {
      id: '9c3f2e4a-5d6b-4a7c-8c8d-9e0f1a2b3c4d',
      signedInAt: '2026-11-19T07:45:00Z',
      lastRequestAt: '2026-11-19T08:10:00Z',
      current: true,
    },
    {
      id: 'ad4a3f5b-6e7c-4b8d-9d9e-0f1a2b3c4d5e',
      signedInAt: '2026-11-17T18:20:00Z',
      lastRequestAt: '2026-11-18T21:05:00Z',
      current: false,
    },
  ],
}

const shellUsers: UserList = {
  page: 1,
  pageSize: 20,
  totalCount: 3,
  items: [
    {
      id: shellUserId,
      displayName: 'Priya Raman',
      email: 'priya.raman@example.com',
      provider: null,
      status: 'active',
      lastSignedInAt: '2026-11-19T07:45:00Z',
    },
    {
      id: 'c6f70819-2d3e-4f40-9b5c-6d7e8f9a0b1c',
      displayName: 'Tomas Berg',
      email: 'tomas.berg@example.com',
      provider: 'google',
      status: 'active',
      lastSignedInAt: '2026-11-18T16:20:00Z',
    },
    {
      id: 'd708192a-3e4f-4051-8c6d-7e8f9a0b1c2d',
      displayName: 'Lena Fischer',
      email: 'lena.fischer@example.com',
      provider: null,
      status: 'invited',
      lastSignedInAt: null,
    },
  ],
}

const shellApplicationId = '5b0d1f52-8d0e-4a47-9c1b-2f7e5a9d4c01'

const shellUserRoles: UserRoles = {
  displayName: 'Priya Raman',
  email: 'priya.raman@example.com',
  given: [
    { applicationId: shellApplicationId, role: 'buyer', declared: true },
    { applicationId: null, role: 'author', declared: true },
  ],
  applications: [{ id: shellApplicationId, name: 'Purchase requests', roles: ['approver', 'buyer'] }],
  platformRoles: ['author', 'publisher', 'developer', 'operator', 'administrator'],
}

// Process has the daily digest on, so the hour shows. Authoring requests have no email.
const ownNotificationPreferences: OwnNotificationPreferences = {
  sources: {
    task: { channels: { application: true, email: true }, digest: false },
    mention: { channels: { application: true, email: true }, digest: false },
    process: { channels: { application: true, email: true }, digest: true },
    authoringRequest: { channels: { application: true, email: false }, digest: false },
  },
  digestHour: 8,
  timeZone: 'UTC',
}

const purchaseApplication = {
  name: application,
  titles: { [locale]: 'Purchase requests' },
  descriptions: { [locale]: "Runs the company's purchases, from the request to approval and ordering." },
}
const serviceApplication = { name: 'ServiceDesk', titles: { [locale]: 'Service desk' }, descriptions: null }

/** Three sites in two applications, for the platform home page's cards. */
const listedSites: SiteListItem[] = [
  {
    path: sitePath,
    titleKey: 'site.title',
    titles: { [locale]: 'Purchase requests' },
    descriptions: { [locale]: 'Request purchases and take them through approval.' },
    application: purchaseApplication,
  },
  {
    path: 'archive',
    titleKey: 'site.title',
    titles: { [locale]: 'Archived requests' },
    descriptions: null,
    application: purchaseApplication,
  },
  {
    path: 'desk',
    titleKey: 'site.title',
    titles: { [locale]: 'Service desk' },
    descriptions: null,
    application: serviceApplication,
  },
]

const notificationPage: NotificationPage = { items: [], page: 1, pageSize: 10, totalCount: 0, unreadCount: 2 }
const tenantNoticePage: NotificationPage = { items: [], page: 1, pageSize: 10, totalCount: 0, unreadCount: 0 }

/** The texts of the identity provider's sign-in page, in English. */
export const identitySignInTexts: SignInTexts = {
  continueWith: 'Continue with {provider}',
  providerOnly: 'Your organization signs in only with {provider}.',
  or: 'or',
  username: 'Email or username',
  password: 'Password',
  usernameRequired: 'Enter your email or username.',
  passwordRequired: 'Enter your password.',
  forgotPassword: 'Forgot password?',
  keepSignedIn: 'Keep me signed in',
  signIn: 'Sign in',
}

/** The texts of the identity provider's "Language and theme" gear, in English. */
export const identityFrameTexts: FrameTexts = {
  languageAndTheme: 'Language and theme',
  language: 'Language',
  theme: 'Theme',
  system: 'System',
  light: 'Light',
  dark: 'Dark',
}

/** The legal line under the identity provider's cards in the design system, in English. */
export const identityLegal: LegalLinks = {
  privacyUrl: '#privacy',
  termsUrl: '#terms',
  licencesUrl: '#licences',
  texts: { legal: 'Legal', privacy: 'Privacy', terms: 'Terms', licences: 'Licences' },
}

/** What the identity provider's sign-in page draws in the design system. */
export const identitySignInContext: SignInContext = {
  page: 'signIn',
  title: 'Sign in',
  realmName: 'Contoso',
  providers: [{ alias: 'contoso', label: 'Contoso ID', loginUrl: '#contoso' }],
  accounts: true,
  username: 'alex.morgan@contoso.example',
  loginAction: '#sign-in',
  rememberMe: true,
  forgotPasswordUrl: '#forgot-password',
  locale: 'en',
  locales: [
    { tag: 'en', label: 'English', url: '#en' },
    { tag: 'vi', label: 'Tiếng Việt', url: '#vi' },
  ],
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identitySignInTexts,
}

/** The message of the sign-in page after a wrong password. */
export const identityInvalid = 'Invalid email, username or password.'

/** The message of the two-step page after a wrong code. */
export const identityInvalidCode = 'Invalid authenticator code.'

/** The texts of the two-step verification page, in English. */
export const identityTwoStepTexts: TwoStepTexts = {
  title: 'Two-step verification',
  message: 'Enter the 6-digit code from your authenticator app.',
  code: 'Verification code',
  verify: 'Verify',
  tryAnotherWay: 'Try another way',
  backToSignIn: 'Back to sign in',
}

/** What the identity provider's two-step verification page draws in the design system. */
export const identityTwoStepContext: TwoStepContext = {
  page: 'twoStep',
  title: identityTwoStepTexts.title,
  realmName: identitySignInContext.realmName,
  loginAction: '#verify',
  restartUrl: '#sign-in',
  tryAnotherWay: true,
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identityTwoStepTexts,
}

/** The texts of the "Forgot password?" page, in English. */
export const identityResetPasswordTexts: ResetPasswordTexts = {
  title: 'Reset your password',
  message: 'Enter your email or username to get a link that sets a new password.',
  username: 'Email or username',
  usernameRequired: 'Enter your email or username.',
  sendLink: 'Send link',
  backToSignIn: 'Back to sign in',
}

/** What the identity provider's "Forgot password?" page draws in the design system. */
export const identityResetPasswordContext: ResetPasswordContext = {
  page: 'resetPassword',
  title: identityResetPasswordTexts.title,
  realmName: identitySignInContext.realmName,
  username: identitySignInContext.username,
  loginAction: '#reset',
  loginUrl: '#sign-in',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identityResetPasswordTexts,
}

/** The texts of the page that sets a password, in English. */
export const identityUpdatePasswordTexts: UpdatePasswordTexts = {
  title: 'Set your password',
  message: 'Choose a new password for your account.',
  newPassword: 'New password',
  confirmPassword: 'Confirm password',
  newPasswordRequired: 'Enter a new password.',
  passwordsDiffer: 'The passwords do not match.',
  setPassword: 'Set password',
  cancel: 'Cancel',
}

/** What the identity provider's page that sets a password draws in the design system. */
export const identityUpdatePasswordContext: UpdatePasswordContext = {
  page: 'updatePassword',
  title: identityUpdatePasswordTexts.title,
  realmName: identitySignInContext.realmName,
  loginAction: '#set-password',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identityUpdatePasswordTexts,
}

/** The texts of the page that adds an authenticator, in English. */
export const identityAddAuthenticatorTexts: AddAuthenticatorTexts = {
  title: 'Add an authenticator',
  message: 'Scan the QR code with your authenticator app, then enter the 6-digit code it shows.',
  qrCode: 'QR code for your authenticator app',
  manualKey: 'Cannot scan it? Enter this key instead.',
  code: 'Verification code',
  codeRequired: 'Enter the 6-digit code from your authenticator app.',
  deviceName: 'Device name',
  deviceNameRequired: 'Enter a name for this device.',
  submit: 'Add authenticator',
  cancel: 'Cancel',
}

/** A small PNG with a QR-like pattern. It shows the layout of the page and does not scan. */
export const identityQrCode =
  'iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAEYUlEQVR42u2a25LbMAxD+f8/jV5siQeUrERZTR86yUMnu43NUCQBEN7QP3jFN8g3yH8SJJav35/788/1Nv5ed/24vG4viK5b6g4R15UvQuwHuT55Rbs+3vM6FaQdkq6s+t1fXDcNMi3afa8Wwg/Rbza57v0geb+7JJmVjgZptY5WeQQ/EkS9o6630YrzaSZDU7Hs6rOhGmR23VYQhd32DqnQySCt0ixRtKk5FiTa9N2T3+Kpfu5HmdyAZcCFsT+TSQfJntXdaSdrAiwRB/1oTZBIjmYoDmdCfsPvztUkMUVt2CWr0qEWZpAeQTqbSVh1+qB8VpM5CoPm88pwjP4xCjeeB4pNGPBnQfpwk0ky1qlMkgobrJSavB1kqYkw7tLs0H6sVgRc7CU6rLvaeKOT9UYqn+iunEJRVG4EseHqwJRcBXrP2ifXtG4T8GGi6oMqJ8tLSmy01QmS9NX/v4eYHVcn1vbFFUMXCS2QY68eOQeqfP9MRNDU/StTeyWpR+1pJSS0os2OCyqEWh6ypOqhsHxxQZZoOC7X1CJtZBmCNQrI4n7cBR68uzjX2UkhYhfFKr5rlzFhRZrVpP8Q6FDIB3aUhDaLoBTPg3yoCTsv0NeJ9UjEmyQbYHlcIxZzIHKM8miyhgQ2NuvYwtYtQity2TKdHRDeXR8TBcY9HrfPnaoeAkaWJ+Nr33hGBpAmQDn4XNwLwQc6JUXsAlYqRAC7iCjQqGVHkrXZdE5MzTGMdTcITPQMXMbMCh9sEKoSHyUMg9GM93hMawINjXPrDRZkHKKWd1w58knhC+OwiVJyuXEjJpMapuCKk1but4kYbnhkW8tFBskrYMKMhQ8uHtjehw0Lq2m4kQPkiKeaBIsQhhSZpKnJCjAxByycFiogkQK9MYFgOSvQ4WXmS01ATCBBKl/Xp/AnuO3L+be+ddOPXOV1d6KRbWDcVx9ghQ1mpO2cAdOQ2JWE92x0EpvApfYbohVwMw2SsGVpCGLCD5AriCmMQDBPcWt94HhfasrohStW1B1s1VtQMWx+bwju7BbogICvCtdTVE1bQaqfwhq7xnMi2gxi6IcABsbeI7Fpo5OfqB1RKnMVyu7wrpsKRQcWjnJ7WOHxJCRWbqrJzIB9K+564tBo2ywQISUhMFDzUWhsHZfMSTcYk2yXk/l725Ztrb8Fmq0v+0FUHKNhXXOJsJj4pWVL8gLRO0W4w7vv3Blq4JZcd7kCrrprYT7LMsICZjtBYGv7xEZHI3MvIzrTqd4tvDG96bRw9w6ySNrOBHu+SCVOhP44b7cmpG7mRlKGoopnPlkdV33gJx87IJZVZqeF/RGmwzocGSqxT4LQDvAnpsRh4tcm1PuewgeB/D5hEDRfsV8/Aix+SJRNjgbZ0x6/zsSXfNg0rrSolbVPWmWaiSJUzbKFc093Fb8izFSTfB3ScuJfSiK/J0bVzMU1/S4NbmCVb8ZOzxq0yvsy1Xxg2lE0D4s5Et8/KfkG+QZ5//ULrcxm3U9sM1QAAAAASUVORK5CYII='

/** What the page that adds an authenticator draws in the design system. */
export const identityAddAuthenticatorContext: AddAuthenticatorContext = {
  page: 'addAuthenticator',
  title: identityAddAuthenticatorTexts.title,
  realmName: identitySignInContext.realmName,
  loginAction: '#new-authenticator',
  qrCode: identityQrCode,
  manualKey: 'JBSW Y3DP EHPK 3PXP',
  secret: 'fixture-secret',
  deviceNameRequired: false,
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identityAddAuthenticatorTexts,
}

/** The texts of the page behind "Try another way", in English. */
export const identitySelectAuthenticatorTexts: SelectAuthenticatorTexts = {
  title: 'Choose how to sign in',
  message: 'Pick another way to verify that it is you.',
  backToSignIn: 'Back to sign in',
}

/** What the identity provider's page behind "Try another way" draws in the design system. */
export const identitySelectAuthenticatorContext: SelectAuthenticatorContext = {
  page: 'selectAuthenticator',
  title: identitySelectAuthenticatorTexts.title,
  realmName: identitySignInContext.realmName,
  loginAction: '#select-authenticator',
  restartUrl: '#restart',
  methods: [
    { id: 'otp', label: 'Authenticator app', help: 'Enter a verification code from your authenticator app.' },
    { id: 'password', label: 'Password', help: 'Sign in with your password.' },
  ],
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identitySelectAuthenticatorTexts,
}

/** The texts of the pages that update a profile, in English. */
export const identityUpdateProfileTexts: UpdateProfileTexts = {
  submit: 'Save',
  fieldRequired: '{field} is required.',
}

/** What the identity provider's update profile page draws in the design system. */
export const identityUpdateProfileContext: UpdateProfileContext = {
  page: 'updateProfile',
  title: 'Update your profile',
  realmName: identitySignInContext.realmName,
  notice: 'You need to update your user profile to activate your account.',
  loginAction: '#update-profile',
  fields: [
    {
      name: 'email',
      label: 'Email',
      value: 'alex.morgan@contoso.example',
      required: true,
      readOnly: false,
      autoComplete: 'email',
    },
    { name: 'firstName', label: 'First name', value: 'Alex', required: true, readOnly: false },
    { name: 'lastName', label: 'Last name', value: 'Morgan', required: true, readOnly: false },
  ],
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identityUpdateProfileTexts,
}

/** The texts of the terms page, in English, as the theme's messages give them. */
export const identityTermsTexts: TermsTexts = {
  title: 'Accept the terms',
  accept: 'I accept the {terms} and the {privacy}.',
  acceptTermsOnly: 'I accept the {terms}.',
  termsOfService: 'Terms of service',
  privacyPolicy: 'Privacy policy',
  required: 'Accept the terms to continue.',
  continue: 'Continue',
  decline: 'Decline and sign out',
}

/** What the identity provider's terms page draws in the design system. Its links use their own addresses, apart from the site's. */
export const identityTermsContext: TermsContext = {
  page: 'terms',
  title: identityTermsTexts.title,
  realmName: identitySignInContext.realmName,
  loginAction: '#accept-terms',
  termsUrl: '#terms-of-service',
  privacyUrl: '#privacy-policy',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: identityTermsTexts,
}

/** What the identity provider's sign-out question draws in the design system. */
export const identitySignOutContext: SignOutContext = {
  page: 'signOut',
  title: 'Sign out',
  realmName: identitySignInContext.realmName,
  action: '#sign-out',
  sessionCode: 'fixture-session-code',
  backUrl: '#application',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: { message: 'Do you want to sign out?', signOut: 'Sign out', backToApplication: 'Back to application' },
}

/** What the identity provider's notice page draws in the design system. */
export const identityNoticeContext: NoticeContext = {
  page: 'notice',
  title: 'Notice',
  realmName: identitySignInContext.realmName,
  message: 'Your account has been updated.',
  linkUrl: '#application',
  linkText: 'Back to application',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
}

/** The message of the identity provider's error page in the design system. */
export const identityErrorMessage = 'The link is no longer valid.'

/** What the identity provider's error page draws in the design system. */
export const identityErrorContext: ErrorContext = {
  page: 'error',
  title: 'Something went wrong',
  realmName: identitySignInContext.realmName,
  error: identityErrorMessage,
  backUrl: '#application',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: { backToApplication: 'Back to application' },
}

/** What the identity provider's expired page draws in the design system. */
export const identityPageExpiredContext: PageExpiredContext = {
  page: 'pageExpired',
  title: 'Page expired',
  realmName: identitySignInContext.realmName,
  continueUrl: '#continue',
  restartUrl: '#start-again',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: {
    message: 'This page took too long and has expired. Continue where you were, or start again.',
    continue: 'Continue',
    startAgain: 'Start again',
  },
}

/** What the identity provider's SAML redirect draws in the design system. */
export const identitySamlPostContext: SamlPostContext = {
  page: 'samlPost',
  title: 'Redirecting',
  realmName: identitySignInContext.realmName,
  action: '#saml',
  samlResponse: 'fixture-saml-response',
  relayState: 'fixture-relay-state',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: { message: 'Taking you to the next step. If nothing happens, select Continue.', continue: 'Continue' },
}

/** What the identity provider's front-channel sign-out draws in the design system. */
export const identityFrontChannelSignOutContext: FrontChannelSignOutContext = {
  page: 'frontChannelSignOut',
  title: 'Signing out',
  realmName: identitySignInContext.realmName,
  clients: [
    { name: 'Purchase requests', url: '#purchase-requests-sign-out' },
    { name: 'Leave requests', url: '#leave-requests-sign-out' },
  ],
  redirectUrl: '#signed-out',
  locale: identitySignInContext.locale,
  locales: identitySignInContext.locales,
  frameTexts: identityFrameTexts,
  legal: identityLegal,
  texts: { message: 'Signing you out of your applications. This page goes on by itself.', continue: 'Continue' },
}

export { siteTexts }

export const signUpApplications = {
  applications: [
    {
      id: 'approvals',
      titles: { en: 'Approvals', vi: 'Phê duyệt' },
      descriptions: {
        en: 'Requests that people approve in steps.',
        vi: 'Các yêu cầu được duyệt theo từng bước.',
      },
    },
  ],
}

export const signUpDocuments = {
  terms: {
    version: '2026-11-01',
    urls: { en: 'https://axis.example.com/terms', vi: 'https://axis.example.com/vi/dieu-khoan' },
  },
  dpa: {
    version: '2026-11-01',
    urls: { en: 'https://axis.example.com/dpa', vi: 'https://axis.example.com/vi/xu-ly-du-lieu' },
  },
  privacy: {
    version: '2026-11-01',
    urls: { en: 'https://axis.example.com/privacy', vi: 'https://axis.example.com/vi/quyen-rieng-tu' },
  },
  licencesUrl: 'https://axis.example.com/licences',
}

export const signUpRegion = { tenantDomain: 'vn.example.com' }

/** The API paths that the fixtures answer. A request outside them is not a fixture's to answer. */
export const fixtureScopes = [
  `${apiPath}/`,
  '/api/studio/',
  '/api/sign-up/',
  '/api/sites',
  '/api/me',
  '/api/about',
  '/api/notifications',
  '/api/users',
  '/api/tenant/',
  '/api/agent-host/',
  '/api/cell',
  '/api/console/',
] as const

/** A person's table choices when nothing is kept. */
export const noTableChoices = { columns: null, views: [] }

const mb = 1024 ** 2
const dayMilliseconds = 24 * 60 * 60 * 1000

/**
 * The days from `from` to `to`, both included, as `GET /api/tenant/usage` answers them: newest first. Each day's values
 * come from its age, the days since `from`, so a span has the same shape wherever it starts. Every Usage fixture uses
 * this one generator, see docs/reference/shell.md#design-system-previews.
 */
export function usageDaysBetween(from: string, to: string): TenantUsageDay[] {
  const newest = Date.parse(`${to}T00:00:00Z`)
  const count = (newest - Date.parse(`${from}T00:00:00Z`)) / dayMilliseconds + 1
  return Array.from({ length: count }, (_, index) => {
    // The newest day (index 0) has the largest age, so it has the largest values.
    const age = count - 1 - index
    return {
      day: new Date(newest - index * dayMilliseconds).toISOString().slice(0, 10),
      databaseBytes: (700 + 10 * age) * mb,
      fileBytes: (150 + 5 * age) * mb,
      users: 8,
      applications: 5,
      emailsSent: 80 + ((age * 7) % 60),
      connectorCalls: 400 + ((age * 37) % 250),
      workItemsRun: 30 + ((age * 11) % 25),
    }
  })
}

/**
 * The usage of a tenant, as `GET /api/tenant/usage` answers it in `src/Axis.Server/Cell/TenantUsageEndpoints.cs`. Its
 * quotas follow `QuotaKeys.All` and cover each level: storage under 80%, users from 80%, applications at the limit,
 * package run time with no limit, and the concurrent quotas with a use the server does not count. Its 30 days run newest
 * first, from 2026-11-30 back to 2026-11-01, with fixed values, so the preview looks the same on every run. Its
 * `subscription` is a trial that ends on 2026-12-16, the first of the states of {@link tenantUsageByState}.
 */
export const tenantUsage: TenantUsage = {
  subscription: { planName: { en: 'Trial', vi: 'Dùng thử' }, state: 'trialing', nextAt: '2026-12-16T00:00:00+00:00' },
  quotas: {
    storage: { limit: 2048 * mb, used: 1285 * mb },
    users: { limit: 10, used: 8 },
    applications: { limit: 5, used: 5 },
    emailsPerDay: { limit: 500, used: 120 },
    packageCpuSecondsPerDay: { limit: null, used: 340 },
    concurrentImports: { limit: 2, used: null },
    concurrentConnectorCalls: { limit: 10, used: null },
    concurrentQueries: { limit: 8, used: null },
    workerWeight: { limit: 1, used: null },
    authoringRequests: { limit: 200, used: null },
  },
  // The newest day has 990 MB of database and 295 MB of files, which is the storage use of 1285 MB.
  days: usageDaysBetween('2026-11-01', '2026-11-30'),
}

/**
 * The usage of a tenant for the span that the request's `from` and `to` name, when it names both. Otherwise it is
 * {@link tenantUsage}, the default 30 days. A fixture route gets the request's `URL` from `installFixtureFetch`.
 */
export function tenantUsageFor(url?: URL): TenantUsage {
  const from = url?.searchParams.get('from')
  const to = url?.searchParams.get('to')
  return from && to ? { ...tenantUsage, days: usageDaysBetween(from, to) } : tenantUsage
}

/** The usage of a tenant with no days in the span, so the Usage charts give way to their empty state. */
export const tenantUsageEmpty: TenantUsage = { ...tenantUsage, days: [] }

/**
 * The days of the tenant in {@link cellTenantDetail}, 2026-11-01 to 2026-11-30 newest first, from the same generator as
 * the Usage fixtures, see docs/reference/shell.md#design-system-previews.
 */
const cellTenantDays = (): TenantUsageDay[] => usageDaysBetween('2026-11-01', '2026-11-30')

/**
 * A tenant of the cell with its quotas, as `GET /api/cell/tenants/{id}` answers it in
 * `src/Axis.Server/Cell/CellEndpoints.cs`. It is active, and overrides its users quota, so the Quotas table shows both
 * a cell default and an override.
 */
export const cellTenantDetail: CellTenantDetail = {
  id: 'acme',
  status: 'active',
  application: 'Blank',
  hosts: ['acme.example.com'],
  failedWork: { instances: 0, unknownCalls: 0, deadLetters: 0 },
  usage: {
    storage: { limit: 2048 * mb, used: 1285 * mb },
    users: { limit: 25, used: 8 },
    applications: { limit: 5, used: 5 },
    emailsPerDay: { limit: 500, used: 120 },
  },
  newestArchiveAt: '2026-11-30T02:00:00+00:00',
  deleteAfter: null,
  quotas: {
    storage: { value: 2048 * mb, overridden: false },
    users: { value: 25, overridden: true },
    applications: { value: 5, overridden: false },
    emailsPerDay: { value: 500, overridden: false },
  },
  days: cellTenantDays(),
  hostRequests: [],
}

/** The first page of the usage days of {@link cellTenantDetail}, as `GET /api/cell/tenants/{id}/usage-days` answers it. */
export const cellTenantUsageDays: CellTenantUsageDayPage = {
  items: cellTenantDays().slice(0, 20),
  page: 1,
  pageSize: 20,
  totalCount: 30,
}

/** The jobs of {@link cellTenantDetail}, as `GET /api/cell/jobs` answers them: none yet. */
export const cellTenantJobs: CellJobPage = { items: [], page: 1, pageSize: 50, totalCount: 0 }

/** A subscription in a state, for the states of {@link tenantUsageByState}. */
function subscriptionIn(state: SubscriptionState, planName: TenantSubscription['planName'], nextAt: string) {
  return { ...tenantUsage, subscription: { planName, state, nextAt } }
}

/**
 * The usage of a tenant in each state of its subscription, as docs/reference/subscriptions.md#what-a-tenant-administrator-sees
 * says the section shows them: the trial ends on 2026-12-16, a paid-through date is the day before `nextAt`, so `active`
 * is paid through 2026-12-31, the grace of `pastDue` ends on 2026-12-14, the deletion of `readOnly` is on 2027-02-28, and a
 * `cancelled` subscription is read-only from 2027-01-01.
 */
export const tenantUsageByState: Record<SubscriptionState, TenantUsage> = {
  trialing: tenantUsage,
  active: subscriptionIn('active', { en: 'Business', vi: 'Doanh nghiệp' }, '2026-12-31T00:00:00+00:00'),
  pastDue: subscriptionIn('pastDue', { en: 'Business', vi: 'Doanh nghiệp' }, '2026-12-14T00:00:00+00:00'),
  readOnly: subscriptionIn('readOnly', { en: 'Business', vi: 'Doanh nghiệp' }, '2027-02-28T00:00:00+00:00'),
  cancelled: subscriptionIn('cancelled', { en: 'Business', vi: 'Doanh nghiệp' }, '2027-01-01T00:00:00+00:00'),
}

/** The usage of a tenant with no subscription, such as one created in the cell console: quotas and days, no plan. */
export const tenantUsageWithoutPlan: TenantUsage = { ...tenantUsage, subscription: null }

/** The administrator of the Usage states: the cell sets a billing page, so the section links it. */
export const usageUser: CurrentUser = { ...currentUser, billingUrl: 'https://billing.example.com/tenants/acme' }

/** The administrator of a read-only tenant, so the shell also shows its read-only banner, as Usage read-only does. */
export const readOnlyUsageUser: CurrentUser = { ...usageUser, tenantStatus: 'readOnly' }

/** The administrator of the Users page state, with tenant exports on, so its sidebar lists Export data. */
export const usersPageAdministrator: CurrentUser = { ...usageUser, tenantExports: true }

/**
 * The answers of the Users page state's tenant routes, so the sidebar lists all six views and the People table shows the
 * Users quota strip, see docs/reference/shell.md#design-system-previews. Each route answers `200` with its sample.
 */
export const usersPageFixtures: Record<string, FixtureRoute> = {
  '/api/me': () => usersPageAdministrator,
  // A trial that has 8 of 10 users, so the strip shows the Users quota and the plan.
  '/api/tenant/usage': () => tenantUsage,
  // No host has been asked for yet.
  '/api/tenant/hosts': () => ({ items: [] }),
  // A model key is set and ends in x7Qa.
  '/api/tenant/model-key': () => ({ set: true, ending: 'x7Qa' }),
  // AI authoring is on, and a save answers 204.
  '/api/tenant/ai-authoring': (init) => (init?.method === 'PUT' ? new Response(null, { status: 204 }) : { on: true }),
  '/api/tenant/application-packages': () => ({ on: true }),
  '/api/tenant/package-runners': () => ({ items: packageRunners }),
  // No outside MCP client is set up, and no app has consent.
  '/api/tenant/outside-clients': () => ({ outsideClients: 'none', allowedClients: [], clientDocumentDomains: [] }),
  '/api/tenant/connected-apps': () => ({ items: [] }),
}

/**
 * The tenant's package runners, as the Package runners states list them: one that has called with two packages, and one
 * that has not connected yet.
 */
export const packageRunners: PackageRunner[] = [
  {
    id: 'a3c1f0d2-7b46-4e0a-9c55-1d7e2b8f6a10',
    name: 'Edge in Hanoi',
    clientId: 'axis-runner-a3c1f0d27b464e0a9c551d7e2b8f6a10',
    packages: [
      { id: 'acme.invoices', version: '1.2.0' },
      { id: 'acme.ledger', version: '0.4.1' },
    ],
    lastCallAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    createdAt: '2026-11-20T09:00:00Z',
  },
  {
    id: 'b81e44a7-0c2d-4f93-8a16-5e3d9c7f2b21',
    name: 'Warehouse network',
    clientId: 'axis-runner-b81e44a70c2d4f938a165e3d9c7f2b21',
    packages: [],
    lastCallAt: null,
    createdAt: '2026-12-01T14:30:00Z',
  },
]

/** What adding a runner answers once. Its `id` is the first runner's, so the list behind the dialog does not grow. */
export const createdPackageRunner: CreatedPackageRunner = {
  id: packageRunners[0].id,
  clientId: packageRunners[0].clientId,
  clientSecret: 'wQ7mN2xK9vR4tB8cL1pZ6hD3sF5gJ0yA',
}

/**
 * The answers of the fixture application's APIs, by path or by path and query. The page's own
 * queries (paging, sorting) are answered by the path alone.
 */
export const routes: Record<string, FixtureRoute> = {
  [requestsPath]: () => recordPage,
  [`${requestsPath}/${requestId}`]: () => savedRecord,
  [`${requestsPath}/${requestId}/history`]: () => history,
  [`${requestsPath}/${shellRequestId}`]: () => shellRecord,
  [`${requestsPath}/${shellRequestId}/history`]: () => history,
  [`${requestsPath}/${missingRequestId}`]: () => new Response(null, { status: 404 }),
  [categoriesPath]: () => categoryPage,
  [`${categoriesPath}/${categoryId}`]: () => categoryRecord,
  [`${categoriesPath}/${categoryId}/history`]: () => history,
  [tasksPath]: () => taskPage,
  [`${tasksPath}/${taskId}`]: () => openTask,
  [`${tasksPath}/${taskId}/form-state`]: noStateAnswer,
  [`${tasksPath}/${missingTaskId}`]: () => new Response(null, { status: 404 }),
  [instancesPath]: () => instancePage,
  [`${instancesPath}/${instanceId}`]: () => instanceDetail,
  [`${instancesPath}/${parallelInstanceId}`]: () => parallelInstanceDetail,
  [`${instancesPath}/${repeatInstanceId}`]: () => repeatInstanceDetail,
  // Proposed (#4408, D155): the operator console answers an instance in the inspector's shape, see
  // docs/reference/operator-console.md#views, so its blocks' instances are the same fixtures.
  [`/api/console/instances/${parallelInstanceId}`]: () => parallelInstanceDetail,
  [`/api/console/instances/${repeatInstanceId}`]: () => repeatInstanceDetail,
  // Proposed (#4408): the console reads the texts of the instance's release by its id, outside every site.
  [`/api/console/releases/${releaseId}/texts/${locale}`]: releaseTextsAnswer,
  [deadLettersPath]: () => deadLetterPage,
  [requestsByStatusPath]: () => requestsByStatusPage,
  [requestTotalsPath]: () => requestTotalsPage,
  [emptyRequestsPath]: () => emptyRecordPage,
  [`${blankRequestsPath}/${requestId}`]: () => blankRecord,
  [emptyTasksPath]: () => emptyTaskPage,
  [noRowsPath]: () => emptyRecordPage,
  [`/api/me/tables/site.${sitePath}.requests`]: () => noTableChoices,
  [`/api/me/tables/site.${sitePath}.tasks`]: () => noTableChoices,
  [`/api/me/tables/site.${sitePath}.instances`]: () => noTableChoices,
  [`/api/sites/${sitePath}/texts/${locale}`]: () => ({ texts: siteTexts }),
  [`/api/sites/${sitePath}/texts/${locale}?release=${releaseId}`]: releaseTextsAnswer,
  [`/api/sites/${sitePath}`]: () => applicationSite,
  [`/api/sites/${sitePath}/pages/requests`]: () => requestsPage,
  [`/api/sites/${sitePath}/pages/request`]: () => requestPage,
  [`/api/sites/${sitePath}/pages/tasks`]: () => tasksPage,
  [`/api/sites/${sitePath}/pages/dashboard`]: () => dashboardPage,
  [`/api/sites/${sitePath}/pages/instances`]: () => instancesPage,
  // The inspector links read each navigation page by the name its navigation gives, not by its address.
  [`/api/sites/${sitePath}/pages/Requests`]: () => requestsPage,
  [`/api/sites/${sitePath}/pages/Tasks`]: () => tasksPage,
  [`/api/sites/${sitePath}/pages/Dashboard`]: () => dashboardPage,
  [`/api/sites/${sitePath}/pages/Instances`]: () => instancesPage,
  [`/api/sites/${sitePath}/records/category`]: () => categoryRecordPage,
  [formStatePath('RequestForm')]: noStateAnswer,
  [notificationsPath]: () => notificationPage,
  '/api/sites': () => ({ sites: listedSites }),
  '/api/me': () => currentUser,
  '/api/me/authenticators': () => ownAuthenticators,
  '/api/me/sessions': () => ownSessions,
  // A save is a PUT, which the page answers with its status alone, so 204 is enough.
  '/api/me/notification-preferences': (init) =>
    init?.method === 'PUT' ? new Response(null, { status: 204 }) : ownNotificationPreferences,
  '/api/me/secrets': (init) =>
    init?.method === 'POST' ? new Response(null, { status: 201 }) : { secrets: ownSecrets },
  '/api/me/ai-connections': (init) =>
    init?.method === 'POST' ? new Response(null, { status: 201 }) : { connections: ownAiConnections },
  '/api/agent-host/key': () => agentHostKey,
  '/api/me/tables/users': () => noTableChoices,
  '/api/users': () => shellUsers,
  [`/api/users/${shellUserId}/roles`]: () => shellUserRoles,
  // The tenant routes answer 404 unless a state answers them, so a state without its own answers shows no tenant view.
  '/api/tenant/outside-clients': () => new Response(null, { status: 404 }),
  '/api/tenant/usage': () => new Response(null, { status: 404 }),
  '/api/tenant/hosts': () => new Response(null, { status: 404 }),
  '/api/tenant/model-key': () => new Response(null, { status: 404 }),
  '/api/tenant/application-packages': () => new Response(null, { status: 404 }),
  '/api/tenant/ai-authoring': () => new Response(null, { status: 404 }),
  '/api/tenant/package-runners': () => new Response(null, { status: 404 }),
  '/api/tenant/connected-apps': () => new Response(null, { status: 404 }),
  '/api/about': () => ({ version: '0.1.0' }),
  '/api/notifications': () => tenantNoticePage,
}
