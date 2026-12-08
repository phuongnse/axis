import { Flex, Modal, Result, Typography } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { useCurrentUser } from '../platform/currentUser'
import { fillText } from '../platform/fillText'
import type { AxisAction } from '../platform/menuActions'
import { PageLayout } from '../platform/PageLayout'
import { PersonName } from '../platform/PersonName'
import { SectionParts } from '../platform/SectionParts'
import { ShellNavigation, type ShellNavigationEntry } from '../platform/ShellNavigation'
import { ShellSidebar } from '../platform/shellSidebar'
import { useShellSidebar } from '../platform/shellSidebarContext'
import { localized } from '../platform/site'
import { recordQuery, tablePageSizes } from '../platform/tableQuery'
import { fetchTenantAiAuthoring } from '../platform/tenantAiAuthoring'
import { fetchTenantApplicationPackages } from '../platform/tenantApplicationPackages'
import { fetchTenantHosts } from '../platform/tenantHosts'
import { fetchTenantModelKey } from '../platform/tenantModelKey'
import { fetchTenantOutsideClients, type TenantOutsideClients } from '../platform/tenantOutsideClients'
import { fetchPackageRunners } from '../platform/tenantPackageRunners'
import { fetchTenantUsage, type TenantUsage } from '../platform/tenantUsage'
import { TermList } from '../platform/TermList'
import { useText } from '../platform/texts'
import { StatusTag, type StatusTone } from '../platform/StatusTag'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'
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
import { TenantModelKeySection } from './TenantModelKeySection'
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
] as const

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
 * The tenant's users for an administrator: a table that the server searches, filters, sorts and pages. It has Search, which
 * looks in the name and the email, Filter, Columns, a sort on every column, and a pager with a page size. All of them live in
 * the address, so reload and Back keep them, and a new search, filter or sort goes back to page 1, see
 * docs/reference/platform-pages.md#the-list and docs/reference/tables.md#tables. The display name is drawn by `PersonName`: a link
 * to the person's page, which shows their roles, followed by (you) on the administrator's own row. The Invite button opens the form that invites a person. A row's commands
 * are icon buttons named by their tooltips, see docs/reference/tables.md#tables. An invited account has Resend invitation. A row that is not disabled has Disable,
 * a disabled row has Enable, and an account has Reset authenticator. Each of these asks for a confirmation, then reloads
 * the list, because a resend gives the person a new id. Refresh, in the People table's toolbar, loads the list again. The page has two tabs. People holds the list and, below it, the
 * Export data and Usage sections for an administrator in a cell tenant and the Model key section where the installation
 * allows tenant keys. Connected apps holds the outside MCP clients switch and the apps with consent, and shows only when
 * `GET /api/tenant/outside-clients` answers `200`. See docs/reference/platform-pages.md#connected-apps.
 */
type AdminSection = 'people' | 'usage' | 'hosts' | 'ai-and-packages' | 'connected-apps' | 'export'

function adminSectionOf(value: string | null): AdminSection {
  switch (value) {
    case 'usage':
    case 'hosts':
    case 'ai-and-packages':
    case 'connected-apps':
    case 'export':
      return value
    default:
      return 'people'
  }
}

/** Proposed (#5392): claims the shell's sidebar for tenant administration entries when more than People is available. */
function UsersSidebar({ entries, activeKey }: { entries: readonly ShellNavigationEntry[]; activeKey: string }) {
  const { collapsed } = useShellSidebar()
  return (
    <ShellSidebar>
      <ShellNavigation entries={entries} activeKey={activeKey} collapsed={collapsed} />
    </ShellSidebar>
  )
}

export function UsersPage() {
  const t = useText()
  const { size } = useDesignTokens()
  const platform = usePlatform()
  const { locale } = platform.current
  const currentUser = useCurrentUser()
  const [searchParams] = useSearchParams()
  const requestedSection = adminSectionOf(searchParams.get('section'))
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
  const [outsideClients, setOutsideClients] = useState<TenantOutsideClients | null>(null)
  const [usage, setUsage] = useState<TenantUsage | null>(null)
  const [hasHosts, setHasHosts] = useState(false)
  const [aiAndPackages, setAiAndPackages] = useState({
    modelKey: false,
    aiAuthoring: false,
    applicationPackages: false,
    packageRunners: false,
  })
  const [probed, setProbed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const probe = <T,>(promise: Promise<T | null>): Promise<{ available: boolean; value: T | null }> =>
      promise.then(
        (value) => ({ available: value !== null, value }),
        (error: unknown) => {
          if (!signal.aborted) {
            console.warn('Probing a tenant administration section failed', error)
          }
          // Keep the section reachable on an unexpected load error so its own error alert can show.
          return { available: true, value: null }
        },
      )
    // Proposed (#5392): probe tenant administration routes once so the sidebar lists only sections available on this tenant.
    void Promise.all([
      probe(fetchTenantUsage(signal)),
      probe(fetchTenantHosts(signal)),
      probe(fetchTenantModelKey(signal)),
      probe(fetchTenantAiAuthoring(signal)),
      probe(fetchTenantApplicationPackages(signal)),
      probe(fetchPackageRunners(signal)),
      probe(fetchTenantOutsideClients(signal)),
    ]).then(([usageResult, hostsResult, modelKeyResult, aiResult, packagesResult, runnersResult, clientsResult]) => {
      if (signal.aborted) {
        return
      }
      setUsage(usageResult.value)
      setHasHosts(hostsResult.available)
      setAiAndPackages({
        modelKey: modelKeyResult.available,
        aiAuthoring: aiResult.available,
        applicationPackages: packagesResult.available,
        packageRunners: runnersResult.available,
      })
      setOutsideClients(clientsResult.value)
      setProbed(true)
    })
    return () => controller.abort()
  }, [])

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
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the users failed', error)
          setLoadFailed(true)
        }
      },
    )
    return () => controller.abort()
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

  const hasExport = currentUser?.tenantExports === true
  const hasAiAndPackages =
    aiAndPackages.modelKey ||
    aiAndPackages.aiAuthoring ||
    aiAndPackages.applicationPackages ||
    aiAndPackages.packageRunners
  const usageTitle = t(usage?.subscription ? 'shell.users.usage.titleWithPlan' : 'shell.users.usage.title')
  const entries: ShellNavigationEntry[] = [
    { key: 'people', path: '/users', label: t('shell.users.people'), icon: 'people' },
    ...(usage !== null ? [{ key: 'usage', path: '/users?section=usage', label: usageTitle, icon: 'chart' }] : []),
    ...(hasHosts
      ? [{ key: 'hosts', path: '/users?section=hosts', label: t('shell.users.hosts.title'), icon: 'device' }]
      : []),
    ...(hasAiAndPackages
      ? [
          {
            key: 'ai-and-packages',
            path: '/users?section=ai-and-packages',
            label: t('shell.users.nav.aiAndPackages'),
            icon: 'tool',
          },
        ]
      : []),
    ...(outsideClients !== null
      ? [
          {
            key: 'connected-apps',
            path: '/users?section=connected-apps',
            label: t('shell.users.connectedApps.title'),
            icon: 'settings',
          },
        ]
      : []),
    ...(hasExport
      ? [{ key: 'export', path: '/users?section=export', label: t('shell.users.export.title'), icon: 'document' }]
      : []),
  ]
  const activeSection: AdminSection =
    !probed || entries.some((entry) => entry.key === requestedSection) ? requestedSection : 'people'
  const pageTitle =
    {
      people: t('shell.users.people'),
      usage: usageTitle,
      hosts: t('shell.users.hosts.title'),
      'ai-and-packages': t('shell.users.nav.aiAndPackages'),
      'connected-apps': t('shell.users.connectedApps.title'),
      export: t('shell.users.export.title'),
    }[activeSection] ?? t('shell.users.people')

  const usersQuota = usage?.quotas.users
  const usersQuotaTerms =
    usage && usersQuota && usersQuota.used !== null
      ? [
          {
            key: 'users',
            term: t('shell.users.usage.quota.users'),
            value:
              usersQuota.limit === null
                ? fillText(t('shell.users.quota.usedUnlimited'), { used: usersQuota.used.toLocaleString(locale) })
                : fillText(t('shell.users.quota.usedOfLimit'), {
                    used: usersQuota.used.toLocaleString(locale),
                    limit: usersQuota.limit.toLocaleString(locale),
                  }),
          },
          {
            key: 'plan',
            term: usage.subscription ? t('shell.users.usage.plan') : t('shell.users.usage.title'),
            value: (
              <Link to="/users?section=usage">
                {usage.subscription ? localized(usage.subscription.planName, locale) : t('shell.users.usage.title')}
              </Link>
            ),
          },
        ]
      : null

  return (
    <>
      {!refusal && entries.length > 1 && <UsersSidebar entries={entries} activeKey={activeSection} />}
      <PageLayout title={refusal ? t('shell.users.title') : pageTitle} band>
        {refusal === 'forbidden' && (
          <div data-testid="users-forbidden">
            <Result status="403" title={t('shell.users.forbidden')} />
          </div>
        )}
        {loadFailed && activeSection === 'people' && (
          <AxisAlert data-testid="users-error" kind="error" message={t('shell.users.loadFailed')} />
        )}
        {!refusal && activeSection === 'people' && list && (
          <Flex vertical gap="middle">
            {usersQuotaTerms && (
              // Proposed (#5392): show Users quota consumption beside the People list with a real link to Plan and usage.
              <div data-testid="users-quota-strip">
                <TermList row terms={usersQuotaTerms} />
              </div>
            )}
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
                  {done && (
                    <AxisAlert data-testid="users-done" kind="success" message={t(`shell.users.${done}.done`)} />
                  )}
                  {problem && <AxisAlert data-testid="users-command-problem" kind="error" message={t(problem)} />}
                </>
              }
              columns={columns}
              rowActions={{ configured: 3, actions: rowActions }}
            />
          </Flex>
        )}
        {!refusal && activeSection === 'usage' && <TenantUsageSection standalone />}
        {!refusal && activeSection === 'hosts' && <TenantHostsSection standalone />}
        {!refusal && activeSection === 'ai-and-packages' && (
          <SectionParts>
            {aiAndPackages.modelKey && <TenantModelKeySection />}
            {aiAndPackages.aiAuthoring && <TenantAiAuthoringSection />}
            {aiAndPackages.applicationPackages && <TenantApplicationPackagesSection />}
            {aiAndPackages.packageRunners && <TenantPackageRunnersSection />}
          </SectionParts>
        )}
        {!refusal && activeSection === 'connected-apps' && outsideClients && (
          <ConnectedAppsTab initial={outsideClients} />
        )}
        {!refusal && activeSection === 'export' && <TenantExportSection standalone />}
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
    </>
  )
}
