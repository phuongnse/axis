import { Flex, Modal, Result, Tabs, Typography } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { useEffect, useMemo, useState } from 'react'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import type { AxisAction } from '../platform/menuActions'
import { PageLayout } from '../platform/PageLayout'
import { PersonName } from '../platform/PersonName'
import { SectionParts } from '../platform/SectionParts'
import { recordQuery, tablePageSizes } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { fetchTenantAiAuthoring, type TenantAiAuthoring } from '../platform/tenantAiAuthoring'
import { fetchTenantApplicationPackages, type TenantApplicationPackages } from '../platform/tenantApplicationPackages'
import { fetchTenantHosts } from '../platform/tenantHosts'
import { fetchTenantModelKey, type TenantModelKey } from '../platform/tenantModelKey'
import { fetchTenantOutsideClients, type TenantOutsideClients } from '../platform/tenantOutsideClients'
import { fetchPackageRunners, type PackageRunner } from '../platform/tenantPackageRunners'
import type { TenantAnswer, TenantRead } from '../platform/tenantRead'
import { fetchTenantUsage, type TenantUsage } from '../platform/tenantUsage'
import type { CellHostRequestState } from '../platform/cell'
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

/** What the page read from the seven tenant routes, each stored as soon as its answer arrives. */
interface TenantReads {
  usage?: TenantRead<TenantUsage>
  hosts?: TenantRead<CellHostRequestState[]>
  modelKey?: TenantRead<TenantModelKey>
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
 * The tenant's users for an administrator: a table that the server searches, filters, sorts and pages. It has Search, which
 * looks in the name and the email, Filter, Columns, a sort on every column, and a pager with a page size. All of them live in
 * the address, so reload and Back keep them, and a new search, filter or sort goes back to page 1, see
 * docs/reference/platform-pages.md#the-list and docs/reference/tables.md#tables. The display name is drawn by `PersonName`: a link
 * to the person's page, which shows their roles, followed by (you) on the administrator's own row. The Invite button opens the form that invites a person. A row's commands
 * are icon buttons named by their tooltips, see docs/reference/tables.md#tables. An invited account has Resend invitation. A row that is not disabled has Disable,
 * a disabled row has Enable, and an account has Reset authenticator. Each of these asks for a confirmation, then reloads
 * the list, because a resend gives the person a new id. Refresh, in the People table's toolbar, loads the list again. The page has two tabs. People holds the list and, below it, the
 * Export data and Usage sections for an administrator in a cell tenant and the Model key section where the installation
 * allows tenant keys. Connected apps holds the outside MCP clients switch and the apps with consent. The page reads each of
 * the seven tenant routes once, after the first `GET /api/users` answers `200`, and none after a `403` or `404`. It hands
 * each answer to its section, which stays out for a `403` or `404` and shows its load error for any other failure, see
 * docs/reference/platform-pages.md#users-page and docs/reference/platform-pages.md#connected-apps.
 */
export function UsersPage() {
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
  // Set once, when the first `GET /api/users` answers `200`. Later searches, pages and Refresh leave it as it is.
  const [access, setAccess] = useState<'ok'>()
  const [reads, setReads] = useState<TenantReads>({})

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
    void keep('modelKey', fetchTenantModelKey(controller.signal))
    void keep('aiAuthoring', fetchTenantAiAuthoring(controller.signal))
    void keep('applicationPackages', fetchTenantApplicationPackages(controller.signal))
    void keep('packageRunners', fetchPackageRunners(controller.signal))
    void keep('outsideClients', fetchTenantOutsideClients(controller.signal))
    return () => controller.abort()
  }, [access])

  useEffect(() => {
    const controller = new AbortController()
    fetchUsers(query, controller.signal).then(
      (result) => {
        setLoadFailed(false)
        if (result.kind === 'ok') {
          setRefusal(undefined)
          setList(result.list)
          setAccess('ok')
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

  return (
    <PageLayout title={t('shell.users.title')} band>
      {refusal === 'forbidden' && (
        <div data-testid="users-forbidden">
          <Result status="403" title={t('shell.users.forbidden')} />
        </div>
      )}
      {loadFailed && <AxisAlert data-testid="users-error" kind="error" message={t('shell.users.loadFailed')} />}
      {list && !refusal && (
        <Tabs
          defaultActiveKey="people"
          items={[
            {
              key: 'people',
              label: t('shell.users.people'),
              children: (
                <SectionParts>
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
                  <TenantExportSection />
                  {answer(reads.usage) && <TenantUsageSection initial={answer(reads.usage)!} />}
                  {answer(reads.hosts) && <TenantHostsSection initial={answer(reads.hosts)!} />}
                  {answer(reads.modelKey) && <TenantModelKeySection initial={answer(reads.modelKey)!} />}
                  {answer(reads.aiAuthoring) && <TenantAiAuthoringSection initial={answer(reads.aiAuthoring)!} />}
                  {answer(reads.applicationPackages) && (
                    <TenantApplicationPackagesSection initial={answer(reads.applicationPackages)!} />
                  )}
                  {answer(reads.packageRunners) && (
                    <TenantPackageRunnersSection initial={answer(reads.packageRunners)!} />
                  )}
                </SectionParts>
              ),
            },
            ...(answer(reads.outsideClients)
              ? [
                  {
                    key: 'connectedApps',
                    label: t('shell.users.connectedApps.title'),
                    children: <ConnectedAppsTab initial={answer(reads.outsideClients)!} />,
                  },
                ]
              : []),
          ]}
        />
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
