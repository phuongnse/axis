import { Flex, Modal, Select, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { DialogFooter } from '../platform/DialogFooter'
import { AxisChoiceField } from '../platform/AxisChoiceField'
import { AxisField } from '../platform/AxisField'
import { AxisForm } from '../platform/AxisForm'
import { AxisTable } from '../platform/AxisTable'
import { FilledText } from '../platform/FilledText'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { useText } from '../platform/texts'
import { updatedColumns } from '../platform/updatedColumns'
import {
  fetchConnectedApps,
  fetchTenantOutsideClients,
  revokeConnectedApp,
  setTenantOutsideClients,
  type TenantConnectedApp,
  type TenantOutsideClients,
} from '../platform/tenantOutsideClients'
import type { TenantAnswer } from '../platform/tenantRead'
import { useDesignTokens } from '../platform/themeMode'
import { usePlatform } from './context'

type Notice = 'saved' | 'saveFailed' | 'notApplied'

type RevokeNotice = 'revokeNotFinished' | 'revokeFailed'

const modes: TenantOutsideClients['outsideClients'][] = ['all', 'allowList', 'none']

/**
 * The input of a free list of values that a person types and confirms with Enter, with blank entries dropped. It is a function
 * and not a component, so the field around it can give the `Select` its id and description.
 */
function tagsSelect(value: string[], onChange: (next: string[]) => void) {
  return (
    <Select
      mode="tags"
      virtual={false}
      open={false}
      style={{ minWidth: 200 }}
      value={value}
      onChange={(next: string[]) => onChange(next.filter((entry) => entry.trim() !== ''))}
    />
  )
}

/**
 * The "Connected apps" view of the users page, where an administrator chooses which outside MCP clients may connect:
 * All, Allow list or None, with the client ids of the list and the domains trusted for client metadata documents. The
 * client ids show only under Allow list and the domains only under All, but Save sends both lists under every mode,
 * because the server stores them under every mode. Save sends the three values with
 * `PUT /api/tenant/outside-clients`, then reads them again, so the view shows what the server stored, with the ids and the
 * domains trimmed and without repeats. A failed save keeps the edited values on screen, and a `502` says that the change is stored and
 * that saving again applies it. Each option has its own help. Below the choice, a table lists the apps that people consented to, read with
 * `GET /api/tenant/connected-apps`: the name, the client ID, the people who consented and the last use. The table is
 * small, so it has no Filter. The choice sits in an "Outside MCP clients" part, whose heading and line name it, so the
 * choice itself has no visible label or help. The table sits in an "Apps with consent" part, with its own line. See
 * docs/reference/platform-pages.md#connected-apps.
 * Each row has a Revoke button that asks for a confirmation naming the client, then sends
 * `POST /api/tenant/connected-apps/{clientId}/revoke` and reads the list again. A failed revoke keeps the row, and a
 * `502` says that revoking again finishes it. A list that does not load shows a message and leaves the choice working.
 * The users page reads `GET /api/tenant/outside-clients` once and shows the view with that answer, for `200` or a failure
 * and not for a `403` or `404`, see docs/reference/platform-pages.md#users-page. A failed answer shows the load error in
 * place of the choice, and the list of apps with consent still loads. A saved change goes to the page through `onSaved`, so the
 * view shows it again when the administrator leaves its view and comes back, see
 * docs/reference/platform-pages.md#users-page.
 * See docs/reference/platform-pages.md#connected-apps.
 */
export function ConnectedAppsTab({
  initial,
  onSaved,
}: {
  initial: TenantAnswer<TenantOutsideClients>
  onSaved?: (stored: TenantOutsideClients) => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const { locale } = usePlatform().current
  const loaded = initial.kind === 'ok' ? initial.value : null
  const [mode, setMode] = useState<TenantOutsideClients['outsideClients']>(loaded?.outsideClients ?? 'none')
  const [clients, setClients] = useState(loaded?.allowedClients ?? [])
  const [domains, setDomains] = useState(loaded?.clientDocumentDomains ?? [])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>()
  const [apps, setApps] = useState<TenantConnectedApp[]>()
  const [appsFailed, setAppsFailed] = useState(false)
  // Counts the successful revokes, so each one loads the list again.
  const [reloads, setReloads] = useState(0)
  const [pending, setPending] = useState<TenantConnectedApp | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeNotice, setRevokeNotice] = useState<RevokeNotice>()

  useEffect(() => {
    const controller = new AbortController()
    fetchConnectedApps(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setApps(answer ?? undefined)
          setAppsFailed(answer === null)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the connected apps failed', error)
          setAppsFailed(true)
        }
      },
    )
    return () => controller.abort()
  }, [reloads])

  async function revoke() {
    if (!pending) {
      return
    }
    setRevoking(true)
    setRevokeNotice(undefined)
    try {
      const result = await revokeConnectedApp(pending.clientId)
      if (result === 'ok') {
        setReloads((count) => count + 1)
      } else {
        setRevokeNotice(result === 'notFinished' ? 'revokeNotFinished' : 'revokeFailed')
      }
    } catch (error: unknown) {
      console.warn('Revoking the consent failed', error)
      setRevokeNotice('revokeFailed')
    } finally {
      setRevoking(false)
      setPending(null)
    }
  }

  async function save() {
    setBusy(true)
    setNotice(undefined)
    try {
      const result = await setTenantOutsideClients({
        outsideClients: mode,
        allowedClients: clients,
        clientDocumentDomains: domains,
      })
      if (result === 'ok') {
        const stored = await fetchTenantOutsideClients()
        if (stored.kind === 'ok') {
          setMode(stored.value.outsideClients)
          setClients(stored.value.allowedClients)
          setDomains(stored.value.clientDocumentDomains)
          onSaved?.(stored.value)
        }
        setNotice('saved')
      } else {
        setNotice(result === 'notApplied' ? 'notApplied' : 'saveFailed')
      }
    } catch (error: unknown) {
      console.warn('Saving the outside clients setting failed', error)
      setNotice('saveFailed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Flex vertical gap="middle" data-testid="connected-apps">
      <SectionParts>
        <SectionPart
          testName="connected-apps-mode"
          heading={{ title: t('shell.users.connectedApps.mode'), line: t('shell.users.connectedApps.modeHelp') }}
        >
          {initial.kind === 'failed' ? (
            <AxisAlert
              data-testid="connected-apps-mode-load-failed"
              kind="error"
              message={t('shell.users.connectedApps.modeLoadFailed')}
            />
          ) : (
            <AxisForm
              message={
                notice && (
                  <AxisAlert
                    data-testid="connected-apps-notice"
                    kind={notice === 'saved' ? 'success' : 'error'}
                    message={t(`shell.users.connectedApps.${notice}`)}
                  />
                )
              }
            >
              <AxisChoiceField
                label={t('shell.users.connectedApps.mode')}
                hideLabel
                help=""
                value={mode}
                onChange={(value) => {
                  const next = modes.find((candidate) => candidate === value)
                  if (next) {
                    setMode(next)
                  }
                }}
                options={modes.map((value) => ({
                  value,
                  label: t(`shell.users.connectedApps.${value}`),
                  help: t(`shell.users.connectedApps.${value}Help`),
                }))}
              />
              {mode === 'allowList' && (
                <AxisField
                  label={t('shell.users.connectedApps.clients')}
                  help={t('shell.users.connectedApps.clientsHelp')}
                >
                  {tagsSelect(clients, setClients)}
                </AxisField>
              )}
              {mode === 'all' && (
                <AxisField
                  label={t('shell.users.connectedApps.domains')}
                  help={t('shell.users.connectedApps.domainsHelp')}
                >
                  {tagsSelect(domains, setDomains)}
                </AxisField>
              )}
              <div>
                <AxisButton role="finish" loading={busy} onClick={() => void save()}>
                  {t('shell.users.connectedApps.save')}
                </AxisButton>
              </div>
            </AxisForm>
          )}
        </SectionPart>
        <SectionPart
          testId="connected-apps-list"
          heading={{ title: t('shell.users.connectedApps.apps'), line: t('shell.users.connectedApps.appsLine') }}
        >
          <AxisTable<TenantConnectedApp>
            rowKey={(app) => app.clientId}
            loading={apps === undefined && !appsFailed}
            dataSource={apps ?? []}
            emptyText={t('shell.users.connectedApps.empty')}
            failure={
              appsFailed ? (
                <AxisAlert
                  data-testid="connected-apps-load-error"
                  kind="error"
                  message={t('shell.users.connectedApps.loadFailed')}
                />
              ) : undefined
            }
            below={
              revokeNotice && (
                <AxisAlert
                  data-testid="connected-apps-revoke-notice"
                  kind="error"
                  message={t(`shell.users.connectedApps.${revokeNotice}`)}
                />
              )
            }
            rowActions={{
              configured: 1,
              actions: (app) => [
                {
                  key: 'revoke',
                  labelKey: 'shell.users.connectedApps.revoke',
                  meaning: 'revoke',
                  onClick: () => {
                    setRevokeNotice(undefined)
                    setPending(app)
                  },
                },
              ],
            }}
            columns={[
              {
                key: 'name',
                kind: 'freeText',
                title: t('shell.users.connectedApps.name'),
                render: (_value, app) => app.name,
              },
              {
                key: 'clientId',
                kind: 'freeText',
                title: t('shell.users.connectedApps.clientId'),
                render: (_value, app) => app.clientId,
              },
              {
                key: 'people',
                kind: 'freeText',
                title: t('shell.users.connectedApps.people'),
                render: (_value, app) => (
                  <Flex vertical>
                    {app.people.map((person) => (
                      <Flex key={person.userId} vertical>
                        <span>{person.displayName}</span>
                        {person.email && <Typography.Text type="secondary">{person.email}</Typography.Text>}
                      </Flex>
                    ))}
                  </Flex>
                ),
              },
              {
                key: 'lastUsedAt',
                kind: 'fixed',
                title: t('shell.users.connectedApps.lastUsedAt'),
                render: (_value, app) => (app.lastUsedAt ? new Date(app.lastUsedAt).toLocaleString(locale) : null),
              },
              ...updatedColumns<TenantConnectedApp>({
                t,
                at: (app) => app.updatedAt,
                by: (app) => app.updatedBy,
              }),
            ]}
          />
        </SectionPart>
      </SectionParts>
      <Modal
        open={pending !== null}
        width={size.dialog.small}
        title={t('shell.users.connectedApps.revokeConfirm')}
        footer={
          <DialogFooter
            destructive
            finishText={t('shell.users.connectedApps.revokeOk')}
            cancelText={t('shell.users.roles.cancel')}
            finishing={revoking}
            onFinish={() => void revoke()}
            onCancel={() => setPending(null)}
          />
        }
        onCancel={() => setPending(null)}
      >
        {pending && (
          <FilledText
            text={t('shell.users.connectedApps.revokeEffect')}
            parts={{ client: <strong>{pending.name ?? pending.clientId}</strong> }}
          />
        )}
      </Modal>
    </Flex>
  )
}
