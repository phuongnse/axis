import { Form, Input, Modal, Select, Typography } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisField } from '../platform/AxisField'
import { AxisForm } from '../platform/AxisForm'
import { AxisTable } from '../platform/AxisTable'
import { ChoiceActions } from '../platform/ChoiceActions'
import { DialogFooter } from '../platform/DialogFooter'
import { EmptyDash } from '../platform/EmptyValue'
import { EventTime } from '../platform/EventTime'
import { fillText } from '../platform/fillText'
import { formatValue } from '../platform/formatValue'
import {
  addOwnAiConnection,
  aiProviderKinds,
  changeOwnAiConnection,
  fetchOwnAiConnections,
  removeOwnAiConnection,
  type AiProviderKind,
  type OwnAiConnection,
  type OwnAiConnectionBody,
} from '../platform/ownAiConnections'
import { fetchOwnSecrets, type OwnSecret } from '../platform/ownSecrets'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { StatusTag } from '../platform/StatusTag'
import { recordPageSize } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'
import { usePlatform } from './context'

const noParameters: string[] = []

const connectionFields = [
  { name: 'name', type: 'text' },
  { name: 'provider', type: 'enum' },
  { name: 'endpoint', type: 'text' },
  { name: 'secretName', type: 'text' },
  { name: 'lastUsedAt', type: 'date' },
  { name: 'updatedAt', type: 'date' },
] as const

/** The tab's own query names: `tab` is the account page's, `connection` opens the Edit dialog of one connection. */
const tabName = 'tab'
const connectionName = 'connection'

const providerTextKeys: Record<AiProviderKind, string> = {
  anthropic: 'shell.account.ai.providerAnthropic',
  'openai-compatible': 'shell.account.ai.providerOpenAiCompatible',
}

function dateOf(value: string | null): string | null {
  return value ? dayjs(value).format('YYYY-MM-DD') : null
}

/** Whether the text is empty or an absolute `http://` or `https://` address. */
function isHttpAddress(value: string): boolean {
  if (value.trim() === '') {
    return true
  }
  try {
    const { protocol } = new URL(value.trim())
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * The account page's AI tab: one table of the person's AI connections with Name, Provider, Endpoint, Secret, Last used
 * and Updated. The table loads and fails inside itself, so the toolbar stays. Add connection… opens a dialog. A
 * connection's Name is a link to `/account?tab=ai&connection=<id>` that keeps the table's own address names, and a plain
 * click opens Edit in place while Ctrl+click opens a new tab, so a row has no Edit icon and Remove alone as an action.
 * A connection that names a secret the person has since removed shows a Missing tag by the name, and when the secrets
 * do not load, no tag shows. An address whose `connection` is not in the list opens no dialog. Closing or saving Edit
 * clears `connection` from the address. Remove asks first and leaves the secret. See
 * docs/reference/platform-pages.md#ai and docs/reference/tables.md#tables.
 */
export function AccountAi() {
  const t = useText()
  const { locale } = usePlatform().current
  const { search } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [connections, setConnections] = useState<OwnAiConnection[] | 'failed'>()
  const [secrets, setSecrets] = useState<OwnSecret[] | 'failed'>()
  const [reload, setReload] = useState(0)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<OwnAiConnection>()
  const view = useTableView(connectionFields, recordPageSize, noParameters, false, true, false, 'ai.')

  useEffect(() => {
    const controller = new AbortController()
    const settle = <T,>(load: Promise<T>, set: (value: T | 'failed') => void, what: string) =>
      load.then(
        (loaded) => {
          if (!controller.signal.aborted) {
            set(loaded)
          }
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            console.warn(`Loading the ${what} failed`, error)
            set('failed')
          }
        },
      )
    void settle(fetchOwnAiConnections(controller.signal), setConnections, 'AI connections')
    void settle(fetchOwnSecrets(controller.signal), setSecrets, 'secrets')
    return () => controller.abort()
  }, [reload])

  const editing = Array.isArray(connections)
    ? connections.find((connection) => connection.id === searchParams.get(connectionName))
    : undefined

  /** The address of a connection's Edit dialog: the current address with `tab=ai` and `connection` set. */
  function editAddress(id: string): string {
    const next = new URLSearchParams(search)
    next.set(tabName, 'ai')
    next.set(connectionName, id)
    return `?${next.toString()}`
  }

  function closeEditor() {
    const next = new URLSearchParams(searchParams)
    next.delete(connectionName)
    setSearchParams(next, { replace: true, preventScrollReset: true })
  }

  function saved() {
    setAdding(false)
    if (editing !== undefined) {
      closeEditor()
    }
    setConnections(undefined)
    setReload((count) => count + 1)
  }

  const secretNames = Array.isArray(secrets) ? secrets.map((secret) => secret.name) : []

  return (
    <SectionParts>
      <SectionPart
        testName="ai-connections"
        heading={{ title: t('shell.account.ai.title'), line: t('shell.account.ai.line') }}
      >
        <AxisTable<OwnAiConnection>
          rowKey={(connection) => connection.id}
          view={{ query: view.view, onChange: view.setView, paging: false }}
          loading={connections === undefined}
          dataSource={Array.isArray(connections) ? connections : []}
          failure={
            connections === 'failed' ? (
              <AxisAlert data-testid="ai-connections-error" kind="error" message={t('shell.account.ai.loadFailed')} />
            ) : undefined
          }
          emptyText={t('shell.account.ai.empty')}
          toolbar={{
            main: (
              <AxisButton role="main" data-testid="ai-connections-add" onClick={() => setAdding(true)}>
                {t('shell.account.ai.add')}
              </AxisButton>
            ),
          }}
          columns={[
            {
              key: 'name',
              kind: 'freeText',
              title: t('shell.account.ai.name'),
              render: (_value, connection) => (
                <Link to={editAddress(connection.id)} data-testid="ai-connection-name">
                  {connection.name}
                </Link>
              ),
              filter: { kind: 'text', value: (connection) => connection.name },
            },
            {
              key: 'provider',
              kind: 'fixed',
              title: t('shell.account.ai.provider'),
              render: (_value, connection) => t(providerTextKeys[connection.provider]),
              filter: {
                kind: 'enum',
                value: (connection) => connection.provider,
                options: aiProviderKinds.map((kind) => ({ value: kind, label: t(providerTextKeys[kind]) })),
              },
            },
            {
              key: 'endpoint',
              kind: 'freeText',
              title: t('shell.account.ai.endpoint'),
              render: (_value, connection) => connection.endpoint ?? <EmptyDash />,
              filter: { kind: 'text', value: (connection) => connection.endpoint },
            },
            {
              key: 'secretName',
              kind: 'fixed',
              title: t('shell.account.ai.secret'),
              render: (_value, connection) =>
                connection.secretName === null ? (
                  <EmptyDash />
                ) : (
                  <>
                    {connection.secretName}
                    {Array.isArray(secrets) && !secretNames.includes(connection.secretName) && (
                      <>
                        {' '}
                        <StatusTag tone="attention">{t('shell.account.ai.missing')}</StatusTag>
                      </>
                    )}
                  </>
                ),
              filter: { kind: 'text', value: (connection) => connection.secretName },
            },
            {
              key: 'lastUsedAt',
              kind: 'fixed',
              title: t('shell.account.ai.lastUsed'),
              render: (_value, connection) =>
                connection.lastUsedAt ? <EventTime value={connection.lastUsedAt} /> : <EmptyDash />,
              filter: { kind: 'date', value: (connection) => dateOf(connection.lastUsedAt) },
            },
            {
              key: 'updatedAt',
              kind: 'fixed',
              title: t('shell.account.ai.updated'),
              render: (_value, connection) =>
                formatValue({ name: 'updatedAt', type: 'date-time' }, connection.updatedAt, {}, { locale, text: t }),
              filter: { kind: 'date', value: (connection) => dateOf(connection.updatedAt) },
            },
          ]}
          rowActions={{
            configured: 1,
            actions: (connection) => [
              {
                key: 'remove',
                labelKey: 'shell.account.ai.remove',
                meaning: 'remove',
                attributes: { 'data-testid': 'ai-connection-remove' },
                onClick: () => setRemoving(connection),
              },
            ],
          }}
        />
        {adding && (
          <ConnectionDialog
            secrets={secrets}
            onSaved={saved}
            onCancel={() => setAdding(false)}
            onManage={() => setAdding(false)}
          />
        )}
        {editing !== undefined && (
          <ConnectionDialog
            key={editing.id}
            connection={editing}
            secrets={secrets}
            onSaved={saved}
            onCancel={closeEditor}
          />
        )}
        {removing !== undefined && (
          <RemoveDialog
            key={removing.id}
            connection={removing}
            onRemoved={() => {
              setRemoving(undefined)
              setConnections(undefined)
              setReload((count) => count + 1)
            }}
            onCancel={() => setRemoving(undefined)}
          />
        )}
      </SectionPart>
    </SectionParts>
  )
}

type ConnectionValues = { name: string; provider: AiProviderKind; endpoint?: string; secretName?: string }

/**
 * The Add dialog, or, given the `connection`, the Edit dialog. It renders only while open, so closing it clears what was
 * typed. A `409` shows under Name until the person edits it. Any other failure shows an error first in the form and keeps
 * the dialog open. The Secret list ends with Manage secrets…, a link to the Secrets tab: the address change closes Edit,
 * and `onManage` closes Add. The secret need not exist, so a connection that names a removed secret keeps its value.
 */
function ConnectionDialog({
  connection,
  secrets,
  onSaved,
  onCancel,
  onManage,
}: {
  connection?: OwnAiConnection
  secrets: OwnSecret[] | 'failed' | undefined
  onSaved: () => void
  onCancel: () => void
  onManage?: () => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const [form] = Form.useForm<ConnectionValues>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [taken, setTaken] = useState(false)
  const [selectOpen, setSelectOpen] = useState(false)

  async function save(values: ConnectionValues) {
    setBusy(true)
    setFailed(false)
    setTaken(false)
    const body: OwnAiConnectionBody = {
      name: values.name.trim(),
      provider: values.provider,
      endpoint: values.endpoint?.trim() ? values.endpoint.trim() : null,
      secretName: values.secretName ? values.secretName : null,
    }
    try {
      const status =
        connection === undefined ? await addOwnAiConnection(body) : await changeOwnAiConnection(connection.id, body)
      if (status === 201 || status === 204) {
        onSaved()
      } else if (status === 409) {
        setTaken(true)
      } else {
        setFailed(true)
      }
    } catch (error: unknown) {
      console.warn('Saving the AI connection failed', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const secretOptions = (Array.isArray(secrets) ? secrets : []).map((secret) => ({
    value: secret.name,
    label: secret.name,
  }))

  return (
    <Modal
      open
      width={size.dialog.medium}
      title={
        connection === undefined
          ? t('shell.account.ai.addTitle')
          : fillText(t('shell.account.ai.editTitle'), { name: connection.name })
      }
      footer={
        <DialogFooter
          finishText={t(connection === undefined ? 'shell.account.ai.addFinish' : 'shell.account.ai.save')}
          cancelText={t('shell.account.ai.cancel')}
          finishing={busy}
          finishTestId="ai-connection-finish"
          onFinish={() => form.submit()}
          onCancel={onCancel}
        />
      }
      onCancel={onCancel}
    >
      <AxisForm
        form={form}
        message={
          failed && (
            <AxisAlert data-testid="ai-connection-error" kind="error" message={t('shell.account.ai.saveFailed')} />
          )
        }
        onValuesChange={(changed) => {
          if ('name' in changed) {
            setTaken(false)
          }
        }}
        onFinish={(values) => void save(values)}
      >
        <AxisField
          name="name"
          label={t('shell.account.ai.name')}
          help={t('shell.account.ai.nameHelp')}
          requiredMessage={t('shell.account.ai.nameRequired')}
          initialValue={connection?.name}
          status={taken ? { state: 'refused', message: t('shell.account.ai.nameTaken') } : undefined}
        >
          <Input autoComplete="off" spellCheck={false} />
        </AxisField>
        <AxisField
          name="provider"
          label={t('shell.account.ai.provider')}
          help={t('shell.account.ai.providerHelp')}
          requiredMessage={t('shell.account.ai.providerRequired')}
          initialValue={connection?.provider ?? 'anthropic'}
        >
          <Select
            virtual={false}
            options={aiProviderKinds.map((kind) => ({ value: kind, label: t(providerTextKeys[kind]) }))}
          />
        </AxisField>
        <AxisField
          name="endpoint"
          label={t('shell.account.ai.endpoint')}
          help={t('shell.account.ai.endpointHelp')}
          initialValue={connection?.endpoint ?? undefined}
          rules={[
            {
              validator: (_rule, value: string | undefined) =>
                isHttpAddress(value ?? '')
                  ? Promise.resolve()
                  : Promise.reject(new Error(t('shell.account.ai.endpointInvalid'))),
            },
          ]}
        >
          <Input type="url" autoComplete="off" spellCheck={false} />
        </AxisField>
        <AxisField
          name="secretName"
          label={t('shell.account.ai.secret')}
          help={t('shell.account.ai.secretHelp')}
          initialValue={connection?.secretName ?? undefined}
        >
          <Select
            allowClear
            virtual={false}
            open={selectOpen}
            onOpenChange={setSelectOpen}
            options={secretOptions}
            popupRender={(list) => (
              <ChoiceActions
                list={list}
                actions={[
                  {
                    key: 'manage',
                    labelKey: 'shell.account.ai.manageSecrets',
                    href: '/account?tab=secrets',
                    onClick: onManage,
                  },
                ]}
                close={() => setSelectOpen(false)}
              />
            )}
          />
        </AxisField>
      </AxisForm>
    </Modal>
  )
}

/** The confirmation of Remove. A failed remove keeps it open with an error above its body. */
function RemoveDialog({
  connection,
  onRemoved,
  onCancel,
}: {
  connection: OwnAiConnection
  onRemoved: () => void
  onCancel: () => void
}) {
  const t = useText()
  const { size, spacing } = useDesignTokens()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function remove() {
    setBusy(true)
    setFailed(false)
    try {
      if ((await removeOwnAiConnection(connection.id)) === 204) {
        onRemoved()
      } else {
        setFailed(true)
      }
    } catch (error: unknown) {
      console.warn('Removing the AI connection failed', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      width={size.dialog.small}
      title={fillText(t('shell.account.ai.removeTitle'), { name: connection.name })}
      footer={
        <DialogFooter
          destructive
          finishText={t('shell.account.ai.removeFinish')}
          cancelText={t('shell.account.ai.cancel')}
          finishing={busy}
          finishTestId="ai-connection-remove-finish"
          onFinish={() => void remove()}
          onCancel={onCancel}
        />
      }
      onCancel={onCancel}
    >
      {failed && (
        <div style={{ marginBottom: spacing.md }}>
          <AxisAlert
            data-testid="ai-connection-remove-error"
            kind="error"
            message={t('shell.account.ai.removeFailed')}
          />
        </div>
      )}
      <Typography.Text>{t('shell.account.ai.removeBody')}</Typography.Text>
    </Modal>
  )
}
