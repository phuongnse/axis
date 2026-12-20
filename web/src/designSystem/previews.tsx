import dayjs from 'dayjs'
import type { ReactNode } from 'react'
import type { InitialEntry } from 'react-router'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { SignInCard } from '../pages/HomePage'
import { ChartWidget } from '../platform/ChartWidget'
import type { CurrentUser } from '../platform/currentUser'
import { resetCurrentUser } from '../platform/currentUserCache'
import { DetailWidget } from '../platform/DetailWidget'
import { FormWidget } from '../platform/FormWidget'
import { KpiWidget } from '../platform/KpiWidget'
import { ProcessInspectorWidget } from '../platform/ProcessInspectorWidget'
import { SignInPromptDialog } from '../platform/SignInPrompt'
import type { EntityWidgetMetadata, WidgetMetadata } from '../platform/site'
import { studioRequestAddress, studioRequestsAddress } from '../platform/studioAddress'
import { TableWidget } from '../platform/TableWidget'
import { TaskInboxWidget } from '../platform/TaskInboxWidget'
import type { TenantUsage } from '../platform/tenantUsage'
import { utcToday } from '../platform/timeRange'
import { WidgetTree } from '../platform/WidgetTree'
import { FieldPreview } from './FieldPreview'
import type { FixtureRoute } from './fixtureFetch'
import { IdentitySignIn } from './IdentitySignIn'
import { SignUpPreview } from './SignUpPreview'
import { StatusTagPreview } from './StatusTagPreview'
import { SubmittedOnMount } from './SubmittedOnMount'
import { ClickOnMount, ShellPreview, TypedOnMount } from './ShellPreview'
import {
  authoringRequestId,
  changesRequestedRequestId,
  failedChecksRequestId,
  packageRevisionId,
  blockedPartId,
  firstPartId,
  partId,
  splitPlanRequestId,
  splitRequestId,
  studioFixtures,
  typicalEntityId,
  typicalFormId,
  typicalPageId,
  typicalProcessId,
  typicalRevisionId,
} from './studioFixtures'
import {
  application,
  blankDetailWidget,
  categoryId,
  cellConsoleSite,
  cellOverview,
  cellTenantDetail,
  cellTenantJobs,
  cellTenantUsageDays,
  cellSession,
  chartWidget,
  columnsFormRoutes,
  columnsRequestForm,
  columnsWidget,
  detailWidget,
  emptyKpiWidget,
  emptyLinesRecord,
  emptyTableWidget,
  emptyTaskInboxWidget,
  failingRoutes,
  failingTableWidget,
  fields,
  invalidFormRoutes,
  invalidRequestForm,
  kpiWidget,
  lockedFormRoutes,
  lockedRequestForm,
  manyActionsTableWidget,
  manyStepsFormRoutes,
  manyStepsRequestForm,
  missingRequestId,
  missingTaskId,
  loadingRoutes,
  loadingTableWidget,
  newDpaDocument,
  newTermsDocument,
  instanceId,
  parallelInstanceId,
  repeatInstanceId,
  noRowsPath,
  type PreviewFieldType,
  waitingUser,
  locale,
  processInspectorWidget,
  requestId,
  routes,
  sectionWidgets,
  shellRequestId,
  shellSaveFailedRoutes,
  ownAiConnectionId,
  shellUserId,
  signUpApplications,
  signUpDocuments,
  signUpRegion,
  siteTexts,
  sitePath,
  tableWidget,
  tabsWidget,
  taskId,
  taskInboxWidget,
  createdPackageRunner,
  packageRunners,
  readOnlyUsageUser,
  tenantUsageByState,
  tenantUsageEmpty,
  tenantUsageFor,
  tenantUsageWithoutPlan,
  usageUser,
  usersPageFixtures,
  wizardFormRoutes,
  wizardRequestForm,
} from './fixtures'

const fieldTypes: readonly PreviewFieldType[] = [
  'text',
  'integer',
  'decimal',
  'boolean',
  'date',
  'date-time',
  'enum',
  'reference',
  'child-collection',
]

/** Draws the table or the task inbox of a container preview, with the same fixtures as their own previews. */
function renderLeaf(widget: WidgetMetadata): ReactNode {
  return widget.type === 'table' ? (
    <TableWidget sitePath={sitePath} pageName="Requests" widget={widget} locale={locale} pageValues={{}} />
  ) : (
    <TaskInboxWidget sitePath={sitePath} pageName="Tasks" widget={widget} locale={locale} fallbackLocale={locale} />
  )
}

/** One state of a preview: its caption, what it draws, and the fixture answers only it uses. */
export interface PreviewState {
  caption: string
  draw: () => ReactNode
  routes?: Record<string, FixtureRoute>
  /**
   * Answers on paths the preview's other states answer too, so the state shows alone. A path the shared routes answer
   * too, such as `/api/me`, gets this answer while the state shows, and the other states keep the shared one.
   */
  fixtures?: Record<string, FixtureRoute>
  /** The address the state starts at. */
  entry?: InitialEntry
  /**
   * The least height of the screen the state draws in. The screen fills the window down to the canvas's padding, and
   * a taller page scrolls inside it.
   */
  frameHeight?: number
}

/** The caption of a state in kebab case, which `&state=` names. */
export function stateSlug(caption: string): string {
  return caption.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
}

/** A preview with one state, the typical one. */
function typical(draw: () => ReactNode): readonly PreviewState[] {
  return [{ caption: 'Typical', draw }]
}

/** A preview of a data widget: with the fixture data, and with none. */
function withAndWithoutData(data: () => ReactNode, empty: () => ReactNode): readonly PreviewState[] {
  return [
    { caption: 'With data', draw: data },
    { caption: 'Empty', draw: empty },
  ]
}

/** The request table over the given metadata, with the same props as the table preview. */
function requestTable(widget: WidgetMetadata): ReactNode {
  return <TableWidget sitePath={sitePath} pageName="Requests" widget={widget} locale={locale} pageValues={{}} />
}

function inbox(widget: WidgetMetadata): ReactNode {
  return (
    <TaskInboxWidget sitePath={sitePath} pageName="Tasks" widget={widget} locale={locale} fallbackLocale={locale} />
  )
}

function detail(widget: EntityWidgetMetadata): ReactNode {
  return <DetailWidget widget={widget} sitePath={sitePath} recordId={requestId} locale={locale} />
}

/** The request form over the given metadata, for a new record or the saved one, as the form preview draws it. */
function requestForm(widget: EntityWidgetMetadata, recordId: string | null): ReactNode {
  return (
    <FormWidget widget={widget} sitePath={sitePath} pages={[]} recordId={recordId} returnTo="/ds" locale={locale} />
  )
}

/** The states of a field's preview: editable, read-only, and the required mark, a help text and a message together. */
function fieldStates(type: PreviewFieldType): readonly PreviewState[] {
  const problem = { [`/values/${fields[type].name}`]: ['preview.error.field'] }
  return [
    { caption: 'Editable', draw: () => <FieldPreview type={type} /> },
    { caption: 'Read-only', draw: () => <FieldPreview type={type} readOnly /> },
    {
      caption: 'Required, help text and error',
      draw: () => <FieldPreview type={type} required helpKey="preview.help" problem={problem} />,
    },
  ]
}

const childCollectionProblem = { '/values/lines/1/unitPrice': ['preview.error.unitPrice'] }

/** The line items' states: reference and computed cells, a cell error, read-only, and no rows. */
const childCollectionStates: readonly PreviewState[] = [
  { caption: 'Reference and computed cells', draw: () => <FieldPreview type="child-collection" /> },
  { caption: 'Cell error', draw: () => <FieldPreview type="child-collection" problem={childCollectionProblem} /> },
  { caption: 'Read-only', draw: () => <FieldPreview type="child-collection" readOnly /> },
  { caption: 'Empty', draw: () => <FieldPreview type="child-collection" record={emptyLinesRecord} /> },
]

/**
 * A Studio card that opens one resource of the Typical folder in its designer, in the one Typical state. The cards are
 * listed in docs/reference/widget-previews.md#the-cards.
 */
function studioDesignerStates(resourceId: string): readonly PreviewState[] {
  return [
    {
      caption: 'Typical',
      fixtures: studioFixtures.typical,
      entry: `/studio?app=${application}&resource=${resourceId}`,
      draw: () => <ShellPreview />,
      frameHeight: 640,
    },
  ]
}

/** The least height of every `shell` state's frame, so more of each page shows in a short window. */
const shellFrameHeight = 800
/** The account page's Secrets tab, which the Account secrets states open. */
const secretsEntry = '/account?tab=secrets'
/** The account page's AI tab, which the Account AI states open. */
const aiEntry = '/account?tab=ai'

/** The day that is `days` before today in UTC, as `YYYY-MM-DD`. */
const daysBeforeToday = (days: number) => dayjs(utcToday()).subtract(days, 'day').format('YYYY-MM-DD')

/**
 * The address of Usage custom range: a span from 59 days before today to 15 days before it, so it stays inside the 13
 * months that the section allows whatever day the preview is opened. Its days come from `tenantUsageFor`.
 */
const customUsageEntry = `/users?${new URLSearchParams({ section: 'usage', from: daysBeforeToday(59), to: daysBeforeToday(15) })}`

/**
 * The filter of the Filter dialog state: an enum, a text, a date and an is not empty condition, and a nested group
 * joined by or with a third row, so the dialog shows each kind of row, a framed group and a repeated or.
 * See docs/reference/tables.md#tables.
 */
const filterDialogFilter = {
  all: [
    { field: 'status', op: 'eq', value: 'changed' },
    { field: 'name', op: 'contains', value: 'order' },
    { field: 'modifiedAt', op: 'gte', value: '2026-11-01' },
    { field: 'description', op: 'notEmpty' },
    {
      any: [
        { field: 'modifiedBy', op: 'contains', value: 'an' },
        { field: 'status', op: 'eq', value: 'new' },
        { field: 'modifiedBy', op: 'notEmpty' },
      ],
    },
  ],
}

/**
 * A `shell` state of the users page's Usage section over the usage of a tenant, with the administrator whose `/api/me`
 * holds a billing page. `answer` is that usage, or a route that answers it from the request's address, such as the span
 * that `entry` names. The state shows the section's heading, plan strip and billing link for that subscription, see
 * docs/reference/shell.md#design-system-previews.
 */
function usageState(
  caption: string,
  answer: TenantUsage | FixtureRoute,
  user: CurrentUser = usageUser,
  entry = '/users?section=usage',
): PreviewState {
  const usageRoute: FixtureRoute = typeof answer === 'function' ? answer : () => answer
  return {
    caption,
    draw: () => <ShellPreview />,
    fixtures: { '/api/tenant/usage': usageRoute, '/api/me': () => user },
    entry,
    frameHeight: shellFrameHeight,
  }
}

/**
 * A `shell` state of the users page's Package runners section. Its `GET` answers `fixtures`, the two runners unless the
 * state says otherwise, and `draw` wraps the shell to act on it, see docs/reference/shell.md#design-system-previews.
 */
function packageRunnersState(
  caption: string,
  draw: (shell: ReactNode) => ReactNode = (shell) => shell,
  fixtures: Record<string, FixtureRoute> = { '/api/tenant/package-runners': () => ({ items: packageRunners }) },
): PreviewState {
  return {
    caption,
    draw: () => draw(<ShellPreview />),
    fixtures,
    entry: '/users?section=ai-and-packages',
    frameHeight: shellFrameHeight,
  }
}

/**
 * A `shell` state of the users page's AI authoring section. Its `GET` answers `{ on }` and its `PUT` answers `204`, so the
 * switch toggles live, see docs/reference/shell.md#design-system-previews.
 */
function aiAuthoringState(caption: string, on: boolean): PreviewState {
  return {
    caption,
    draw: () => <ShellPreview />,
    fixtures: {
      '/api/tenant/ai-authoring': (init) => (init?.method === 'PUT' ? new Response(null, { status: 204 }) : { on }),
    },
    entry: '/users?section=ai-and-packages',
    frameHeight: shellFrameHeight,
  }
}

/**
 * A `shell` state of the cell console. Its fixtures follow `src/Axis.Server/Cell/CellEndpoints.cs`: the session, the cell, and
 * a sign-out that answers `204` with `Clear-Site-Data`, with `fixtures` of the page at `entry` besides. `draw` wraps the
 * shell to act on it.
 */
function cellConsoleState(
  caption: string,
  draw: (shell: ReactNode) => ReactNode = (shell) => shell,
  entry = '/',
  fixtures: Record<string, FixtureRoute> = {},
): PreviewState {
  return {
    caption,
    draw: () => draw(<ShellPreview site={cellConsoleSite} />),
    fixtures: {
      '/api/cell/session': () => cellSession,
      '/api/cell': () => cellOverview,
      '/api/cell/auth/sign-out': () =>
        new Response(null, { status: 204, headers: { 'Clear-Site-Data': '"cache", "storage"' } }),
      ...fixtures,
    },
    entry,
    frameHeight: shellFrameHeight,
  }
}

/** What a preview draws: its states, each the shared widget component over fixture metadata. */
export const previews: Record<string, readonly PreviewState[]> = {
  table: [
    ...withAndWithoutData(
      () => requestTable(tableWidget),
      () => requestTable(emptyTableWidget),
    ),
    { caption: 'Many row actions', draw: () => requestTable(manyActionsTableWidget) },
  ],
  form: [
    {
      caption: 'Validation errors',
      draw: () => <SubmittedOnMount>{requestForm(invalidRequestForm, null)}</SubmittedOnMount>,
      routes: invalidFormRoutes,
    },
    {
      caption: 'Read-only by a condition',
      draw: () => requestForm(lockedRequestForm, requestId),
      routes: lockedFormRoutes,
    },
    { caption: 'Wizard steps', draw: () => requestForm(wizardRequestForm, requestId), routes: wizardFormRoutes },
    {
      caption: 'Fields in columns, with errors',
      draw: () => <SubmittedOnMount>{requestForm(columnsRequestForm, null)}</SubmittedOnMount>,
      routes: columnsFormRoutes,
    },
    { caption: 'Many steps', draw: () => requestForm(manyStepsRequestForm, requestId), routes: manyStepsFormRoutes },
  ],
  taskInbox: withAndWithoutData(
    () => inbox(taskInboxWidget),
    () => inbox(emptyTaskInboxWidget),
  ),
  processInspector: typical(() => (
    <ProcessInspectorWidget sitePath={sitePath} pageName="Instances" widget={processInspectorWidget} locale={locale} />
  )),
  detail: withAndWithoutData(
    () => detail(detailWidget),
    () => detail(blankDetailWidget),
  ),
  ...Object.fromEntries(
    (['bar', 'line', 'pie'] as const).map((kind) => [
      `chart-${kind}`,
      withAndWithoutData(
        () => <ChartWidget widget={chartWidget(kind)} locale={locale} />,
        () => <ChartWidget widget={chartWidget(kind, noRowsPath)} locale={locale} />,
      ),
    ]),
  ),
  kpi: withAndWithoutData(
    () => <KpiWidget sitePath={sitePath} widget={kpiWidget} locale={locale} pageValues={{}} />,
    () => <KpiWidget sitePath={sitePath} widget={emptyKpiWidget} locale={locale} pageValues={{}} />,
  ),
  columns: typical(() => <WidgetTree widgets={[columnsWidget]} renderLeaf={renderLeaf} />),
  tabs: typical(() => <WidgetTree widgets={[tabsWidget]} renderLeaf={renderLeaf} />),
  section: typical(() => <WidgetTree widgets={sectionWidgets} renderLeaf={renderLeaf} />),
  // Loading and the load error look the same in every widget, so they are drawn once, in the table.
  states: [
    { caption: 'Loading', draw: () => requestTable(loadingTableWidget), routes: loadingRoutes },
    { caption: 'Load error', draw: () => requestTable(failingTableWidget), routes: failingRoutes },
  ],
  statusTag: typical(() => <StatusTagPreview />),
  ...Object.fromEntries(
    fieldTypes.map((type) => [
      `field-${type}`,
      type === 'child-collection' ? childCollectionStates : fieldStates(type),
    ]),
  ),
  shell: [
    {
      caption: 'Application site',
      draw: () => <ShellPreview />,
      entry: '/sample/requests',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Navigation collapsed',
      draw: () => (
        <ClickOnMount selector='button[aria-controls="shell-sidebar"][aria-expanded="true"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: '/sample/requests',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Form page',
      draw: () => <ShellPreview />,
      entry: { pathname: '/sample/request/new', state: { from: '/sample/requests' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Default record page',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/records/category/${categoryId}`, state: { from: '/sample/requests' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Saved record',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/request/${shellRequestId}`, state: { from: '/sample/requests' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Saved record with a change',
      draw: () => (
        <TypedOnMount selector="#title" text=" (revised)">
          <ShellPreview />
        </TypedOnMount>
      ),
      entry: { pathname: `/sample/request/${shellRequestId}`, state: { from: '/sample/requests' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Saved record save failed',
      draw: () => (
        <TypedOnMount selector="#title" text=" (revised)">
          <ClickOnMount selector='[data-testid="form-save"]'>
            <ShellPreview />
          </ClickOnMount>
        </TypedOnMount>
      ),
      fixtures: shellSaveFailedRoutes,
      entry: { pathname: `/sample/request/${shellRequestId}`, state: { from: '/sample/requests' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Record not found',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/request/${missingRequestId}`, state: { from: '/sample/requests' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Task',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/tasks/${taskId}`, state: { from: '/sample/tasks' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Task not found',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/tasks/${missingTaskId}`, state: { from: '/sample/tasks' } },
      frameHeight: shellFrameHeight,
    },
    { caption: 'Dashboard', draw: () => <ShellPreview />, entry: '/sample/dashboard', frameHeight: shellFrameHeight },
    {
      caption: 'Process instance',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/instances/${instanceId}`, state: { from: '/sample/instances' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Process instance parallel',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/instances/${parallelInstanceId}`, state: { from: '/sample/instances' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Process instance repeat',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/instances/${repeatInstanceId}`, state: { from: '/sample/instances' } },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Console instance parallel block',
      draw: () => <ShellPreview />,
      entry: `/console/instances/${parallelInstanceId}`,
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Console instance repeat history',
      draw: () => <ShellPreview />,
      entry: `/console/instances/${repeatInstanceId}?tab=history`,
      frameHeight: shellFrameHeight,
    },
    { caption: 'Platform site', draw: () => <ShellPreview />, entry: '/', frameHeight: shellFrameHeight },
    {
      caption: 'App switcher',
      draw: () => (
        <ClickOnMount selector='button[aria-label="Switch to"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: '/sample/requests',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Language and theme',
      draw: () => (
        <ClickOnMount selector='button[aria-label="Language and theme"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: '/sample/requests',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Account menu',
      draw: () => (
        <ClickOnMount selector='[data-testid="account-menu"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: '/',
      frameHeight: shellFrameHeight,
    },
    cellConsoleState('Cell console'),
    cellConsoleState('Cell console operator menu', (shell) => (
      <ClickOnMount selector='[data-testid="account-menu"]'>{shell}</ClickOnMount>
    )),
    cellConsoleState('Cell console tenant', undefined, '/tenants/acme', {
      '/api/cell/tenants/acme': () => cellTenantDetail,
      '/api/cell/tenants/acme/usage-days': () => cellTenantUsageDays,
      '/api/cell/jobs': () => cellTenantJobs,
    }),
    { caption: 'Account page', draw: () => <ShellPreview />, entry: '/account', frameHeight: shellFrameHeight },
    {
      caption: 'Account notifications',
      draw: () => (
        <ClickOnMount selector='[data-node-key="notifications"] [role="tab"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: '/account',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Account secrets none',
      draw: () => <ShellPreview />,
      entry: secretsEntry,
      fixtures: { '/api/me/secrets': () => ({ secrets: [] }) },
      frameHeight: shellFrameHeight,
    },
    { caption: 'Account secrets', draw: () => <ShellPreview />, entry: secretsEntry, frameHeight: shellFrameHeight },
    {
      caption: 'Account secrets add',
      draw: () => (
        <ClickOnMount selector='[data-testid="secrets-add"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: secretsEntry,
      frameHeight: shellFrameHeight,
    },
    {
      // Innermost first: the Add click opens the dialog, then the name and the value are typed, then Add is clicked. The
      // fixture refuses the name, so the dialog shows the refusal under Name.
      caption: 'Account secrets name taken',
      draw: () => (
        <ClickOnMount selector='[data-testid="secret-finish"]'>
          <TypedOnMount selector="#value" text="sk-preview">
            <TypedOnMount selector="#name" text="openai_key">
              <ClickOnMount selector='[data-testid="secrets-add"]'>
                <ShellPreview />
              </ClickOnMount>
            </TypedOnMount>
          </TypedOnMount>
        </ClickOnMount>
      ),
      entry: secretsEntry,
      fixtures: {
        '/api/me/secrets': (init) =>
          init?.method === 'POST' ? new Response(null, { status: 409 }) : routes['/api/me/secrets'](init),
      },
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Account secrets change',
      draw: () => (
        <ClickOnMount selector='[data-testid="secret-change"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: secretsEntry,
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Account secrets remove',
      draw: () => (
        <ClickOnMount selector='[data-testid="secret-remove"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: secretsEntry,
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Account AI none',
      draw: () => <ShellPreview />,
      entry: aiEntry,
      fixtures: { '/api/me/ai-connections': () => ({ connections: [] }) },
      frameHeight: shellFrameHeight,
    },
    { caption: 'Account AI', draw: () => <ShellPreview />, entry: aiEntry, frameHeight: shellFrameHeight },
    {
      caption: 'Account AI add',
      draw: () => (
        <ClickOnMount selector='[data-testid="ai-connections-add"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: aiEntry,
      frameHeight: shellFrameHeight,
    },
    {
      // The address names the first connection, so the page opens its Edit dialog as a click on its Name link does.
      caption: 'Account AI edit',
      draw: () => <ShellPreview />,
      entry: `${aiEntry}&connection=${ownAiConnectionId}`,
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Account AI remove',
      draw: () => (
        <ClickOnMount selector='[data-testid="ai-connection-remove"]'>
          <ShellPreview />
        </ClickOnMount>
      ),
      entry: aiEntry,
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Users page',
      draw: () => <ShellPreview />,
      fixtures: usersPageFixtures,
      entry: '/users',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'User page',
      draw: () => <ShellPreview />,
      entry: `/users/${shellUserId}`,
      frameHeight: shellFrameHeight,
    },
    usageState('Usage', tenantUsageByState.trialing),
    usageState('Usage active', tenantUsageByState.active),
    usageState('Usage payment overdue', tenantUsageByState.pastDue),
    usageState('Usage read-only', tenantUsageByState.readOnly, readOnlyUsageUser),
    usageState('Usage cancelled', tenantUsageByState.cancelled),
    usageState('Usage without a plan', tenantUsageWithoutPlan),
    usageState('Usage custom range', (_init, url) => tenantUsageFor(url), usageUser, customUsageEntry),
    usageState('Usage empty', tenantUsageEmpty),
    packageRunnersState('Package runners'),
    packageRunnersState('Package runners empty', undefined, { '/api/tenant/package-runners': () => ({ items: [] }) }),
    packageRunnersState('Add package runner', (shell) => (
      <ClickOnMount selector='[data-testid="tenant-package-runners-add"]'>{shell}</ClickOnMount>
    )),
    packageRunnersState(
      'Package runner created',
      // Innermost first: the Add click opens the dialog, then a name is typed, then Create is clicked.
      (shell) => (
        <ClickOnMount selector='[data-testid="tenant-package-runners-create"]'>
          <TypedOnMount selector="#packageRunner_name" text="Edge in Hanoi">
            <ClickOnMount selector='[data-testid="tenant-package-runners-add"]'>{shell}</ClickOnMount>
          </TypedOnMount>
        </ClickOnMount>
      ),
      {
        '/api/tenant/package-runners': (init) =>
          init?.method === 'POST'
            ? new Response(JSON.stringify(createdPackageRunner), {
                status: 201,
                headers: { 'Content-Type': 'application/json' },
              })
            : { items: packageRunners },
      },
    ),
    packageRunnersState('Revoke package runner', (shell) => (
      <ClickOnMount selector='[data-testid="tenant-package-runner-revoke"]'>{shell}</ClickOnMount>
    )),
    aiAuthoringState('AI authoring', true),
    aiAuthoringState('AI authoring off', false),
    {
      caption: 'New terms',
      draw: () => <ShellPreview />,
      fixtures: { '/api/me': () => waitingUser({ terms: newTermsDocument }) },
      entry: '/',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'New data processing agreement',
      draw: () => <ShellPreview />,
      fixtures: { '/api/me': () => waitingUser({ dpa: newDpaDocument }) },
      entry: '/',
      frameHeight: shellFrameHeight,
    },
    {
      caption: 'Accepting the new terms failed',
      draw: () => (
        <ClickOnMount selector='button[type="submit"]'>
          <ClickOnMount selector='input[type="checkbox"]'>
            <ShellPreview />
          </ClickOnMount>
        </ClickOnMount>
      ),
      fixtures: {
        '/api/me': () => waitingUser({ terms: newTermsDocument, dpa: newDpaDocument }),
        '/api/me/operator-terms': () => new Response(null, { status: 500 }),
      },
      entry: '/',
      frameHeight: shellFrameHeight,
    },
  ],
  studio: [
    { caption: 'Typical', fixtures: studioFixtures.typical, entry: `/studio?app=${application}` },
    { caption: 'Empty', fixtures: studioFixtures.empty, entry: '/studio' },
    { caption: 'Loading', fixtures: studioFixtures.loading, entry: '/studio' },
    { caption: 'Failed', fixtures: studioFixtures.failed, entry: '/studio' },
    {
      caption: 'Many rows',
      fixtures: studioFixtures.manyRows,
      entry: `/studio?app=${application}&kind=entity`,
    },
    { caption: 'Long names', fixtures: studioFixtures.longNames, entry: `/studio?app=${application}` },
    { caption: 'Access denied', fixtures: studioFixtures.accessDenied, entry: '/studio' },
    {
      caption: 'Overview with errors and changes not live',
      fixtures: studioFixtures.withErrors,
      entry: `/studio?app=${application}`,
    },
    {
      caption: 'Overview of a new application',
      fixtures: studioFixtures.newApplication,
      entry: `/studio?app=${application}`,
    },
    {
      caption: 'Entity',
      fixtures: studioFixtures.typical,
      entry: `/studio?app=${application}&resource=${typicalEntityId}`,
    },
    {
      caption: 'Entity with expressions',
      fixtures: studioFixtures.withExpressions,
      entry: `/studio?app=${application}&resource=${typicalEntityId}`,
    },
    {
      caption: 'Entity field',
      fixtures: studioFixtures.typical,
      entry: `/studio?app=${application}&resource=${typicalEntityId}&field=title`,
    },
    { caption: 'Policy matrix', fixtures: studioFixtures.typical, entry: `/studio?app=${application}&view=policies` },
    { caption: 'Releases', fixtures: studioFixtures.typical, entry: `/studio?app=${application}&view=releases` },
    { caption: 'History', fixtures: studioFixtures.typical, entry: `/studio?app=${application}&view=history` },
    {
      caption: 'Revision',
      fixtures: studioFixtures.typical,
      entry: `/studio?app=${application}&view=history&revision=${typicalRevisionId}`,
    },
    {
      caption: 'Release page',
      fixtures: studioFixtures.releasePage,
      entry: `/studio?app=${application}&view=release&release=2`,
    },
    {
      caption: 'Package file revision',
      fixtures: studioFixtures.typical,
      entry: `/studio?app=${application}&view=history&revision=${packageRevisionId}`,
    },
    {
      caption: 'Authoring request',
      fixtures: studioFixtures.authoringRequest,
      entry: studioRequestAddress(application, authoringRequestId),
    },
    {
      caption: 'Authoring request with failed checks',
      fixtures: studioFixtures.authoringRequestFailed,
      entry: studioRequestAddress(application, failedChecksRequestId),
    },
    {
      caption: 'Authoring request with changes requested',
      fixtures: studioFixtures.authoringRequestFailed,
      entry: studioRequestAddress(application, changesRequestedRequestId),
    },
    {
      caption: 'Authoring request with a split plan',
      fixtures: studioFixtures.authoringRequestSplitPlan,
      entry: studioRequestAddress(application, splitPlanRequestId),
    },
    {
      caption: 'Authoring request split into parts',
      fixtures: studioFixtures.authoringRequestSplit,
      entry: studioRequestAddress(application, splitRequestId),
    },
    {
      caption: 'Authoring request first part',
      fixtures: studioFixtures.authoringRequestSplit,
      entry: studioRequestAddress(application, firstPartId),
    },
    {
      caption: 'Authoring request part',
      fixtures: studioFixtures.authoringRequestSplit,
      entry: studioRequestAddress(application, partId),
    },
    {
      caption: 'Authoring request blocked part',
      fixtures: studioFixtures.authoringRequestSplit,
      entry: studioRequestAddress(application, blockedPartId),
    },
    {
      caption: 'AI requests',
      fixtures: studioFixtures.aiRequests,
      entry: studioRequestsAddress(application),
    },
    {
      caption: 'Ask AI without a connection',
      fixtures: studioFixtures.askAiWithoutConnection,
      entry: `/studio?app=${application}`,
      click: '[data-testid="studio-ask-ai"]',
    },
    {
      caption: 'Ask AI',
      fixtures: studioFixtures.askAi,
      entry: `/studio?app=${application}`,
      click: '[data-testid="studio-ask-ai"]',
    },
    {
      caption: 'Publish page',
      fixtures: studioFixtures.publishPage,
      entry: `/studio?app=${application}&view=publish`,
    },
    {
      caption: 'Problems panel with many problems',
      fixtures: studioFixtures.manyProblems,
      entry: `/studio?app=${application}&kind=entity`,
      click: '[data-testid="studio-problems"]',
    },
    {
      caption: 'Filter dialog',
      fixtures: studioFixtures.typical,
      entry: `/studio?app=${application}&kind=entity&filter=${encodeURIComponent(JSON.stringify(filterDialogFilter))}`,
      click: '[data-testid="axis-table-filter"]',
    },
    {
      caption: 'Label translations',
      fixtures: studioFixtures.multilingual,
      entry: `/studio?app=${application}&resource=${typicalEntityId}`,
      click: '[data-testid="studio-field-/description"] [data-testid="studio-label"] button',
    },
  ].map(({ click, ...state }) => ({
    ...state,
    draw: () =>
      click === undefined ? (
        <ShellPreview />
      ) : (
        <ClickOnMount selector={click}>
          <ShellPreview />
        </ClickOnMount>
      ),
    frameHeight: 640,
  })),
  studioPageDesign: studioDesignerStates(typicalPageId),
  studioFormDesign: studioDesignerStates(typicalFormId),
  studioProcessDesign: studioDesignerStates(typicalProcessId),
  signIn: [
    {
      caption: 'Sign-in refused',
      draw: () => <SignInCard state="refused" />,
      entry: '/?signIn=failed',
      frameHeight: 480,
    },
    { caption: 'Signed out', draw: () => <SignInCard state="signedOut" />, entry: '/?signedOut', frameHeight: 480 },
    {
      caption: 'Session ended',
      draw: () => (
        <>
          <ShellPreview />
          <SignInPromptDialog open />
        </>
      ),
      entry: '/sample/requests',
      frameHeight: 480,
    },
  ],
  identitySignIn: [
    { caption: 'Sign in', draw: () => <IdentitySignIn page="signIn" />, frameHeight: 600 },
    { caption: 'Wrong password', draw: () => <IdentitySignIn page="wrongPassword" />, frameHeight: 600 },
    {
      caption: 'Fields left empty',
      draw: () => (
        <SubmittedOnMount>
          <IdentitySignIn page="fieldsEmpty" />
        </SubmittedOnMount>
      ),
      frameHeight: 600,
    },
    { caption: 'Organization sign-in only', draw: () => <IdentitySignIn page="organizationOnly" />, frameHeight: 600 },
    { caption: 'Two-step verification', draw: () => <IdentitySignIn page="twoStep" />, frameHeight: 600 },
    { caption: 'Wrong code', draw: () => <IdentitySignIn page="wrongCode" />, frameHeight: 600 },
    { caption: 'Forgot password', draw: () => <IdentitySignIn page="resetPassword" />, frameHeight: 600 },
    { caption: 'Set password', draw: () => <IdentitySignIn page="updatePassword" />, frameHeight: 600 },
    { caption: 'Add an authenticator', draw: () => <IdentitySignIn page="addAuthenticator" />, frameHeight: 760 },
    {
      caption: 'Choose how to sign in',
      draw: () => <IdentitySignIn page="selectAuthenticator" />,
      frameHeight: 600,
    },
    { caption: 'Update your profile', draw: () => <IdentitySignIn page="updateProfile" />, frameHeight: 720 },
    { caption: 'Terms and privacy', draw: () => <IdentitySignIn page="terms" />, frameHeight: 600 },
    {
      caption: 'Terms not accepted',
      draw: () => (
        <SubmittedOnMount>
          <IdentitySignIn page="terms" />
        </SubmittedOnMount>
      ),
      frameHeight: 600,
    },
    { caption: 'Sign out', draw: () => <IdentitySignIn page="signOut" />, frameHeight: 600 },
    { caption: 'Notice', draw: () => <IdentitySignIn page="notice" />, frameHeight: 600 },
    { caption: 'Error', draw: () => <IdentitySignIn page="error" />, frameHeight: 600 },
    {
      caption: 'Language and theme',
      draw: () => (
        <ClickOnMount selector='button[aria-label="Language and theme"]'>
          <IdentitySignIn page="signIn" />
        </ClickOnMount>
      ),
      frameHeight: 600,
    },
  ],
  signUp: [
    {
      caption: 'Typical',
      draw: () => <SignUpPreview />,
      frameHeight: 1200,
      routes: {
        '/api/sign-up/applications': () => signUpApplications,
        // No challenge, so the page sends the form without a proof of work and solves nothing in the preview.
        '/api/sign-up/challenge': () => new Response(null, { status: 404 }),
        '/api/sign-up/documents': () => signUpDocuments,
        '/api/sign-up/region': () => signUpRegion,
      },
    },
  ],
}

/** The fixture answers that the states of the previews bring, in one record. */
export function stateRoutes(all: Record<string, readonly PreviewState[]>): Record<string, FixtureRoute> {
  return Object.fromEntries(
    Object.values(all).flatMap((states) => states.flatMap((state) => Object.entries(state.routes ?? {}))),
  )
}

/** The answers of the state that the preview shows. */
let chosen: Record<string, FixtureRoute> = {}

/** Makes `state` the one whose `fixtures` answer, before it is drawn, and forgets the loaded user. */
export function chooseFixtures(state: PreviewState): void {
  chosen = state.fixtures ?? {}
  // The shell keeps the user it loaded for the page, so a state that answers `/api/me` itself makes it load again.
  resetCurrentUser()
}

/**
 * The fixture paths that states answer for themselves, each answered by the chosen state, or by the shared `routes` when
 * the chosen state has no answer on it. The request's `URL` goes to the answer too. A path that neither answers is logged
 * as a missing fixture and answered with a 404, as a path with no route is.
 */
export function chosenRoutes(
  all: Record<string, readonly PreviewState[]>,
  shared: Record<string, FixtureRoute>,
): Record<string, FixtureRoute> {
  const paths = Object.values(all).flatMap((states) => states.flatMap((state) => Object.keys(state.fixtures ?? {})))
  return Object.fromEntries(
    paths.map((path) => [
      path,
      (init, url) => {
        const answer = chosen[path] ?? shared[path]
        if (answer) {
          return answer(init, url)
        }
        console.error('No design-system fixture for', path)
        return new Response(null, { status: 404 })
      },
    ]),
  )
}

export const catalogs = [
  { texts: siteTexts, fallbackTexts: siteTexts },
  { texts: platformEnglish, fallbackTexts: platformEnglish },
]
