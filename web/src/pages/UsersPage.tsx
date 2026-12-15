import { Flex, Modal, Result, Typography } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import type { AxisAction } from '../platform/menuActions'
import { PageLayout } from '../platform/PageLayout'
import { PersonName } from '../platform/PersonName'
import { updatedColumns } from '../platform/updatedColumns'
import { SectionParts } from '../platform/SectionParts'
import { localized } from '../platform/site'
import { type Term, TermList } from '../platform/TermList'
import { recordQuery, tablePageSizes } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { fetchTenantAiAuthoring, type TenantAiAuthoring } from '../platform/tenantAiAuthoring'
import { fetchTenantApplicationPackages, type TenantApplicationPackages } from '../platform/tenantApplicationPackages'
import { fetchTenantHosts } from '../platform/tenantHosts'
import { fetchTenantOutsideClients, type TenantOutsideClients } from '../platform/tenantOutsideClients'
import { fetchPackageRunners, type PackageRunner } from '../platform/tenantPackageRunners'
import type { TenantAnswer, TenantRead } from '../platform/tenantRead'
import { fetchTenantUsage, formatQuotaAmount, type TenantUsage } from '../platform/tenantUsage'
import type { CellHostRequestState } from '../platform/cell'
import { StatusTag, type StatusTone } from '../platform/StatusTag'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'
import { useAddressTab } from '../platform/useAddressTab'
import { useCurrentUserLoad } from '../platform/currentUser'
import { ShellNavigation, type ShellNavigationEntry } from '../platform/ShellNavigation'
import { ShellSidebar } from '../platform/shellSidebar'
import { useShellSidebar } from '../platform/shellSidebarContext'
import {
  fetchUsers,
  resendInvitation,
  runUserCommand,
  type UserCommand,
  type UserList,
  type UserListItem,
  type UserListResult,
} from '../platform/users'
import { ConnectedAppsTab } from './ConnectedAppsTab'
import { usePlatform } from './context'
import { InviteUserModal } from './InviteUserModal'
import { NotFoundPage } from './NotFoundPage'
import { TenantApplicationPackagesSection } from './TenantApplicationPackagesSection'
import { TenantPackageRunnersSection } from './TenantPackageRunnersSection'
import { TenantExportSection } from './TenantExportSection'
import { TenantHostsSection } from './TenantHostsSection'
import { TenantAiAuthoringSection } from './TenantAiAuthoringSection'
import { TenantUsageSection } from './TenantUsageSection'
import { DialogFooter } from '../platform/DialogFooter'

/** The columns the view's filter and sort can name, in table order, see `docs/reference/user-administration.md#read-routes`. */
const userFields = [
  { name: 'displayName', type: 'text' },
  { name: 'email', type: 'text' },
  { name: 'provider', type: 'text' },
  { name: 'status', type: 'enum' },
  { name: 'lastSignedInAt', type: 'date' },
  { name: 'updatedAt', type: 'date' },
  { name: 'updatedBy', type: 'text' },
] as const

/** What `GET /api/users` came to: its list, a refusal or a failure to load. */
type Access = UserListResult['kind'] | 'failed'

/** What the page read from the six tenant routes, each stored as soon as its answer arrives. */
interface TenantReads {
  usage?: TenantRead<TenantUsage>
  hosts?: TenantRead<CellHostRequestState[]>
  aiAuthoring?: TenantRead<TenantAiAuthoring>
  applicationPackages?: TenantRead<TenantApplicationPackages>
  packageRunners?: TenantRead<PackageRunner[]>
  outsideClients?: TenantRead<TenantOutsideClients>
}

/** The answer a section mounts with: the read when it is `ok` or `failed`, and nothing while it is unanswered or `unavailable`. */
function answer<T>(read: TenantRead<T> | undefined): TenantAnswer<T> | undefined {
  return read && read.kind !== 'unavailable' ? read : undefined
}

const userStatuses: UserListItem['status'][] = ['invited', 'active', 'disabled']

const statusTones: Record<UserListItem['status'], StatusTone> = {
  invited: 'attention',
  active: 'neutral',
  disabled: 'muted',
}

type Command = 'resend' | 'disable' | 'enable' | 'reset'

const commandFailedKey = 'shell.users.command.failed'

const resendProblemKeys = {
  forbidden: 'shell.users.forbidden',
  conflict: 'shell.users.resend.conflict',
}

// Only disable names its 403 and 409. Enable and reset have no row that can reach either one.
const disableProblemKeys = {
  forbidden: 'shell.users.disable.forbidden',
  conflict: 'shell.users.disable.conflict',
}

const userCommands: Record<Exclude<Command, 'resend'>, UserCommand> = {
  disable: 'disable',
  enable: 'enable',
  reset: 'reset-authenticator',
}

/**
 * The Users quota strip above the People table: the users the tenant has against its users quota, and with a subscription the
 * plan's name. The Plan term links to the Plan and usage view. Without a subscription the Users value is the link. It draws
 * nothing when the usage does not count users, see docs/reference/platform-pages.md#the-list.
 */
function UsersQuotaStrip({ usage }: { usage: TenantUsage }) {
  const t = useText()
  const { locale } = usePlatform().current
  const quota = usage.quotas.users
  if (!quota || quota.used === null) {
    return null
  }
  const amount = (value: number) => formatQuotaAmount('users', value, locale)
  const usersText =
    quota.limit === null
      ? t('shell.users.quota.usedUnlimited').replace('{used}', amount(quota.used))
      : t('shell.users.quota.usedOfLimit').replace('{used}', amount(quota.used)).replace('{limit}', amount(quota.limit))
  const subscription = usage.subscription
  const terms: Term[] = [
    {
      key: 'users',
      term: t('shell.users.usage.quota.users'),
      value: subscription ? usersText : <Link to="/users?section=usage">{usersText}</Link>,
    },
  ]
  if (subscription) {
    terms.push({
      key: 'plan',
      term: t('shell.users.usage.plan'),
      value: <Link to="/users?section=usage">{localized(subscription.planName, locale)}</Link>,
    })
  }
  return (
    <div data-testid="users-quota-strip">
      <TermList row terms={terms} />
    </div>
  )
}

/**
 * The tenant's users for an administrator: a table that the server searches, filters, sorts and pages. It has Search, which
 * looks in the name and the email, Filter, Columns, a sort on every column, and a pager with a page size. All of them live in
 * the address, so reload and Back keep them, and a new search, filter or sort goes back to page 1, see
 * docs/reference/platform-pages.md#the-list and docs/reference/tables.md#tables. Above the table, a strip shows the users quota
 * from the usage the page read, see docs/reference/platform-pages.md#the-list. The display name is drawn by `PersonName`: a link
 * to the person's page, which shows their roles, followed by (you) on the administrator's own row. The Invite button opens the form that invites a person. A row's commands
 * are icon buttons named by their tooltips, see docs/reference/tables.md#tables. An invited account has Resend invitation. A row that is not disabled has Disable,
 * a disabled row has Enable, and an account has Reset authenticator. Each of these asks for a confirmation, then reloads
 * the list, because a resend gives the person a new id. Refresh, in the People table's toolbar, loads the list again.
 * The People view alone holds the table and its loads, so no other view writes table settings into its address, see
 * docs/reference/platform-pages.md#users-page. The table ends with Updated and Updated by, the time and the administrator of the newest
 * action on the person, drawn by `updatedColumns` right before the row actions. It reports the kind of each answer of `GET /api/users` to the page.
 */
function PeopleView({ onAccess, usage }: { onAccess: (kind: Access) => void; usage?: TenantUsage }) {
  const t = useText()
  const { size } = useDesignTokens()
  const platform = usePlatform()
  const { locale } = platform.current
  const { view, setView, saved } = useTableView(userFields, { tableKey: 'users' })
  const query = recordQuery(view)
  const [list, setList] = useState<UserList>()
  const [refusal, setRefusal] = useState<Exclude<UserListResult['kind'], 'ok'>>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [pending, setPending] = useState<{ command: Command; user: UserListItem } | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<'invite' | Command>()
  const [problem, setProblem] = useState<string>()
  // Counts the commands and Refresh, so each one loads the list again.
  const [reloads, setReloads] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetchUsers(query, controller.signal).then(
      (result) => {
        setLoadFailed(false)
        if (result.kind === 'ok') {
          setRefusal(undefined)
          setList(result.list)
        } else {
          setRefusal(result.kind)
        }
        onAccess(result.kind)
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the users failed', error)
          setLoadFailed(true)
          onAccess('failed')
        }
      },
    )
    return () => controller.abort()
    // `onAccess` is the page's setter of its first answer, so it is not a reason to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, reloads])

  async function run() {
    if (!pending) {
      return
    }
    const { command, user } = pending
    setBusy(true)
    setDone(undefined)
    setProblem(undefined)
    try {
      const result =
        command === 'resend' ? await resendInvitation(user.id) : await runUserCommand(user.id, userCommands[command])
      if (result === 'ok') {
        setDone(command)
      } else if (command === 'resend') {
        setProblem(resendProblemKeys[result])
      } else {
        setProblem(command === 'disable' ? disableProblemKeys[result] : commandFailedKey)
      }
    } catch (error: unknown) {
      console.warn(`Running ${command} on a person failed`, error)
      setProblem(command === 'resend' ? 'shell.users.invite.failed' : commandFailedKey)
    } finally {
      setBusy(false)
      setPending(null)
    }
    setReloads((count) => count + 1)
  }

  const columns = useMemo<AxisColumn<UserListItem>[]>(() => {
    const statusOptions = userStatuses.map((value) => ({ value, label: t(`shell.users.status.${value}`) }))
    return [
      {
        key: 'displayName',
        kind: 'freeText',
        title: t('shell.users.displayName'),
        sorter: true,
        filter: { kind: 'text' },
        render: (_value, row) => <PersonName id={row.id} name={row.displayName} />,
      },
      {
        key: 'email',
        kind: 'freeText',
        title: t('shell.users.email'),
        sorter: true,
        filter: { kind: 'text' },
        render: (_value, row) => row.email,
      },
      {
        key: 'provider',
        kind: 'fixed',
        title: t('shell.users.signIn'),
        sorter: true,
        filter: { kind: 'text' },
        render: (_value, row) => row.provider ?? t('shell.users.account'),
      },
      {
        key: 'status',
        kind: 'fixed',
        title: t('shell.users.status'),
        sorter: true,
        filter: { kind: 'enum', options: statusOptions },
        render: (_value, row) => (
          <StatusTag tone={statusTones[row.status]}>{t(`shell.users.status.${row.status}`)}</StatusTag>
        ),
      },
      {
        key: 'lastSignedInAt',
        kind: 'fixed',
        title: t('shell.users.lastSignedInAt'),
        sorter: true,
        filter: { kind: 'date' },
        render: (_value, row) => (row.lastSignedInAt ? new Date(row.lastSignedInAt).toLocaleString(locale) : null),
      },
      // The server sorts and filters these two, so the helper's row getters are not used, see docs/reference/tables.md#tables.
      ...updatedColumns<UserListItem>(t, {
        updatedAt: (row) => row.updatedAt,
        updatedBy: (row) => row.updatedBy,
        viewControls: true,
      }),
    ]
  }, [locale, t])

  // Brokered users get no Resend and no Reset: those routes answer 409 for them.
  function rowActions(row: UserListItem): AxisAction[] {
    const commands: Command[] = []
    if (row.status === 'invited' && row.provider === null) {
      commands.push('resend')
    }
    commands.push(row.status === 'disabled' ? 'enable' : 'disable')
    if (row.provider === null) {
      commands.push('reset')
    }
    return commands.map((command) => ({
      key: command,
      labelKey: `shell.users.${command}`,
      meaning: command,
      onClick: () => setPending({ command, user: row }),
    }))
  }

  if (refusal === 'notFound') {
    return <NotFoundPage />
  }

  return (
    <PageLayout title={t('shell.users.people')} band>
      {refusal === 'forbidden' && (
        <div data-testid="users-forbidden">
          <Result status="403" title={t('shell.users.forbidden')} />
        </div>
      )}
      {loadFailed && <AxisAlert data-testid="users-error" kind="error" message={t('shell.users.loadFailed')} />}
      {list && !refusal && (
        <>
          {usage && <UsersQuotaStrip usage={usage} />}
          <AxisTable<UserListItem>
            testId="users-people"
            rowKey={(row) => row.id}
            dataSource={list.items}
            emptyText={t('shell.users.empty')}
            view={{
              query: view,
              onChange: setView,
              saved,
              pageSizes: tablePageSizes(),
              total: list.totalCount,
              search: true,
            }}
            toolbar={{
              onRefresh: () => setReloads((count) => count + 1),
              main: (
                <AxisButton
                  role="main"
                  onClick={() => {
                    setDone(undefined)
                    setProblem(undefined)
                    setInviting(true)
                  }}
                >
                  {t('shell.users.invite')}
                </AxisButton>
              ),
            }}
            below={
              <>
                {done && <AxisAlert data-testid="users-done" kind="success" message={t(`shell.users.${done}.done`)} />}
                {problem && <AxisAlert data-testid="users-command-problem" kind="error" message={t(problem)} />}
              </>
            }
            columns={columns}
            rowActions={{ configured: 3, actions: rowActions }}
          />
        </>
      )}
      {inviting && (
        <InviteUserModal
          onClose={() => setInviting(false)}
          onInvited={() => {
            setInviting(false)
            setDone('invite')
            setReloads((count) => count + 1)
          }}
          onReload={() => setReloads((count) => count + 1)}
        />
      )}
      <Modal
        open={pending !== null}
        width={size.dialog.small}
        title={pending && t(`shell.users.${pending.command}.confirm`)}
        footer={
          <DialogFooter
            finishText={pending && t(`shell.users.${pending.command}.ok`)}
            cancelText={t('shell.users.roles.cancel')}
            finishing={busy}
            onFinish={() => void run()}
            onCancel={() => setPending(null)}
          />
        }
        onCancel={() => setPending(null)}
      >
        {pending && (
          <Flex vertical>
            <Typography.Text
              data-testid={pending.command === 'resend' ? 'users-resend-confirm' : 'users-command-confirm'}
            >
              {t('shell.users.roles.person')}: {pending.user.displayName}
            </Typography.Text>
            <Typography.Text>
              {t('shell.users.email')}: {pending.user.email}
            </Typography.Text>
            {(pending.command === 'disable' || pending.command === 'reset') && (
              <Typography.Text>{t(`shell.users.${pending.command}.effect`)}</Typography.Text>
            )}
          </Flex>
        )}
      </Modal>
    </PageLayout>
  )
}

/** The views of the page, in sidebar order. The first is the default and has no `?section=`. */
const views = ['people', 'usage', 'hosts', 'ai-and-packages', 'connected-apps', 'export'] as const
type View = (typeof views)[number]

const viewIcons: Record<View, string> = {
  people: 'people',
  usage: 'chart',
  hosts: 'device',
  'ai-and-packages': 'tool',
  'connected-apps': 'settings',
  export: 'document',
}

const readKeys = ['usage', 'hosts', 'aiAuthoring', 'applicationPackages', 'packageRunners', 'outsideClients'] as const

/** Whether a read has an answer for its section: its value, or a failure that the section shows. */
const answered = (read: TenantRead<unknown> | undefined) => read?.kind === 'ok' || read?.kind === 'failed'

/** The page's own navigation, which reads whether the shell's sidebar is collapsed, see `StudioSidebar`. */
function UsersNavigation({ entries, activeKey }: { entries: readonly ShellNavigationEntry[]; activeKey: string }) {
  const { collapsed } = useShellSidebar()
  return <ShellNavigation entries={entries} activeKey={activeKey} collapsed={collapsed} />
}

/**
 * The tenant's Administration page, `/users`. A left sidebar opens its views, each with its own address in `?section=`:
 * People (the default), Plan and usage (Usage without a subscription), Hosts, AI and packages, Connected apps and Export
 * data. The sidebar lists only the views the tenant has, and it shows only when more than one is there. A `403` or `404`
 * from a tenant route hides its view, and any other failure keeps the view, which shows the section's load error. An address
 * that names a view the tenant lacks becomes `/users` once the page knows what is available, including `GET /api/me` for
 * Export data. Each view is a `PageLayout band` with its title alone.
 *
 * The page reads each of the six tenant routes once, after the first `GET /api/users` answers `200`, and none after a
 * `403` or `404`. It hands each answer to its section. A section reports a change it saved through `onSaved`, so the
 * view shows it again when the administrator leaves the view and comes back. The People view holds the table and its
 * loads, so no other view writes table settings into its address. Opened on another view, the page asks
 * `GET /api/users` itself once. See docs/reference/platform-pages.md#users-page and docs/reference/shell.md#layout.
 */
export function UsersPage() {
  const t = useText()
  const navigate = useNavigate()
  const { search } = useLocation()
  // `useAddressTab` returns one of `views`.
  const [tab] = useAddressTab('section', views)
  const view = tab as View
  const { user, failed: userFailed } = useCurrentUserLoad()
  // The first answer of `GET /api/users`. Once it is `ok` it stays, so later searches, pages and Refresh leave it as it is.
  const [access, setAccess] = useState<Access>()
  const [reads, setReads] = useState<TenantReads>({})
  const setFirstAccess = useCallback(
    (kind: Access) => setAccess((previous) => (previous === 'ok' ? previous : kind)),
    [],
  )
  const keepAsked = view !== 'people'

  // Opened on another view, the People view has not asked yet, so the page does.
  useEffect(() => {
    if (!keepAsked || access !== undefined) {
      return
    }
    const controller = new AbortController()
    fetchUsers('', controller.signal).then(
      (result) => setFirstAccess(result.kind),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the users failed', error)
          setFirstAccess('failed')
        }
      },
    )
    return () => controller.abort()
  }, [keepAsked, access, setFirstAccess])

  useEffect(() => {
    if (access !== 'ok') {
      return
    }
    const controller = new AbortController()
    const keep = <K extends keyof TenantReads>(key: K, read: Promise<NonNullable<TenantReads[K]>>) =>
      read.then(
        (value) => {
          if (!controller.signal.aborted) {
            setReads((previous) => ({ ...previous, [key]: value }))
          }
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            console.warn(`Reading the ${key} failed`, error)
          }
        },
      )
    void keep('usage', fetchTenantUsage(controller.signal))
    void keep('hosts', fetchTenantHosts(controller.signal))
    void keep('aiAuthoring', fetchTenantAiAuthoring(controller.signal))
    void keep('applicationPackages', fetchTenantApplicationPackages(controller.signal))
    void keep('packageRunners', fetchPackageRunners(controller.signal))
    void keep('outsideClients', fetchTenantOutsideClients(controller.signal))
    return () => controller.abort()
  }, [access])

  // What the tenant has is known once `/api/users` has answered and, when it answered `200`, every route and `/api/me` have.
  const resolved =
    access !== undefined &&
    (access !== 'ok' || (readKeys.every((key) => reads[key] !== undefined) && (user !== undefined || userFailed)))
  const available: Record<View, boolean> = {
    people: true,
    usage: access === 'ok' && answered(reads.usage),
    hosts: access === 'ok' && answered(reads.hosts),
    'ai-and-packages':
      access === 'ok' && [reads.aiAuthoring, reads.applicationPackages, reads.packageRunners].some(answered),
    'connected-apps': access === 'ok' && answered(reads.outsideClients),
    export: access === 'ok' && user?.tenantExports === true,
  }
  const asked = new URLSearchParams(search).get('section')

  // An address that names a view the tenant lacks becomes `/users`, with no history entry, as the table fixes its own address.
  useEffect(() => {
    if (resolved && asked !== null && !(views.includes(asked as View) && available[asked as View])) {
      navigate('/users', { replace: true })
    }
  })

  const subscribed = reads.usage?.kind === 'ok' && reads.usage.value.subscription !== null
  const labels: Record<View, string> = {
    people: t('shell.users.people'),
    usage: t(subscribed ? 'shell.users.usage.titleWithPlan' : 'shell.users.usage.title'),
    hosts: t('shell.users.hosts.title'),
    'ai-and-packages': t('shell.users.nav.aiAndPackages'),
    'connected-apps': t('shell.users.connectedApps.title'),
    export: t('shell.users.export.title'),
  }
  const entries: ShellNavigationEntry[] = views
    .filter((key) => available[key])
    .map((key) => ({
      key,
      path: key === 'people' ? '/users' : `/users?section=${key}`,
      icon: viewIcons[key],
      label: labels[key],
    }))
  const sidebar = resolved && access === 'ok' && entries.length > 1 && (
    <ShellSidebar>
      <UsersNavigation entries={entries} activeKey={view} />
    </ShellSidebar>
  )

  const hostsAnswer = answer(reads.hosts)
  const usageAnswer = answer(reads.usage)
  const aiAuthoring = answer(reads.aiAuthoring)
  const applicationPackages = answer(reads.applicationPackages)
  const packageRunners = answer(reads.packageRunners)
  const outsideClients = answer(reads.outsideClients)
  // A change a section saved is the page's answer from then on, so the view shows it again after a return.
  const saved =
    <K extends keyof TenantReads>(key: K) =>
    (value: Extract<NonNullable<TenantReads[K]>, { kind: 'ok' }>['value']) =>
      setReads((previous) => ({ ...previous, [key]: { kind: 'ok', value } }))

  let content: ReactNode
  if (view === 'people') {
    content = (
      <PeopleView onAccess={setFirstAccess} usage={reads.usage?.kind === 'ok' ? reads.usage.value : undefined} />
    )
  } else if (!resolved || !available[view]) {
    // The page cannot tell yet whether the view exists, so its band draws with no parts.
    content = <PageLayout title={labels[view]} band />
  } else if (view === 'usage') {
    content = (
      <PageLayout title={labels.usage} band>
        {usageAnswer && <TenantUsageSection initial={usageAnswer} />}
      </PageLayout>
    )
  } else if (view === 'hosts') {
    content = (
      <PageLayout title={labels.hosts} band>
        <SectionParts>
          {hostsAnswer && <TenantHostsSection initial={hostsAnswer} onSaved={saved('hosts')} />}
        </SectionParts>
      </PageLayout>
    )
  } else if (view === 'ai-and-packages') {
    content = (
      <PageLayout title={labels['ai-and-packages']} band>
        <SectionParts>
          {aiAuthoring && <TenantAiAuthoringSection initial={aiAuthoring} onSaved={saved('aiAuthoring')} />}
          {applicationPackages && (
            <TenantApplicationPackagesSection initial={applicationPackages} onSaved={saved('applicationPackages')} />
          )}
          {packageRunners && <TenantPackageRunnersSection initial={packageRunners} onSaved={saved('packageRunners')} />}
        </SectionParts>
      </PageLayout>
    )
  } else if (view === 'connected-apps') {
    content = (
      <PageLayout title={labels['connected-apps']} band>
        {outsideClients && <ConnectedAppsTab initial={outsideClients} onSaved={saved('outsideClients')} />}
      </PageLayout>
    )
  } else {
    content = (
      <PageLayout title={labels.export} band>
        <SectionParts>
          <TenantExportSection />
        </SectionParts>
      </PageLayout>
    )
  }

  return (
    <>
      {sidebar}
      {content}
    </>
  )
}
