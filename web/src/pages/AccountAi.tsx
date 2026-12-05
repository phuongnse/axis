import { Flex, Form, Input, Modal, Select, Typography } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisField, type AxisFieldStatus } from '../platform/AxisField'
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
  fetchOwnAiConnections,
  removeOwnAiConnection,
  updateOwnAiConnection,
  type AiConnectionSaveFailure,
  type AiProviderKind,
  type OwnAiConnection,
  type OwnAiConnections,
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

const providerKinds: AiProviderKind[] = ['anthropic', 'openai-compatible']

const connectionFields = [
  { name: 'name', type: 'text' },
  { name: 'provider', type: 'enum' },
  { name: 'endpoint', type: 'text' },
  { name: 'secretName', type: 'text' },
  { name: 'lastUsedAt', type: 'date' },
  { name: 'updatedAt', type: 'date' },
] as const

type Dialog = { kind: 'add' } | { kind: 'remove'; connection: OwnAiConnection }

/** Proposed (#3926): the address that opens an AI connection in its edit dialog, see docs/reference/tables.md#tables. */
function connectionAddress(id: string): string {
  return `/account?tab=ai&connection=${encodeURIComponent(id)}`
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Proposed (#3926): the account page's AI tab, where a person manages their AI connections: each connection chooses a
 * provider (`anthropic` or `openai-compatible`), an optional custom endpoint, and an optional secret from the Secrets
 * tab that holds its API key. Removing a connection leaves the secret intact. See
 * docs/reference/model-bindings.md#a-persons-own-key.
 */
export function AccountAi() {
  const t = useText()
  const { size } = useDesignTokens()
  const { locale } = usePlatform().current
  const [search, setSearch] = useSearchParams()
  const [connections, setConnections] = useState<OwnAiConnections | 'failed'>()
  const [secrets, setSecrets] = useState<OwnSecret[]>()
  const [dialog, setDialog] = useState<Dialog>()
  const [removing, setRemoving] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const view = useTableView(connectionFields, recordPageSize, noParameters, false, true, false, 'ai.')

  useEffect(() => {
    const controller = new AbortController()
    fetchOwnAiConnections(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setConnections(answer)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading your AI connections failed', error)
          setConnections('failed')
        }
      },
    )
    fetchOwnSecrets(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setSecrets(answer.secrets)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading your secrets failed', error)
        }
      },
    )
    return () => controller.abort()
  }, [reload])

  const loaded = connections && connections !== 'failed' ? connections : undefined
  const secretNames = secrets ? new Set(secrets.map((secret) => secret.name)) : undefined
  const providerLabel = (kind: AiProviderKind) => t(`shell.account.ai.provider.${kind}`)
  const editingId = search.get('connection')
  const editing = editingId ? loaded?.connections.find((connection) => connection.id === editingId) : undefined

  function closeEditor() {
    setDialog(undefined)
    if (search.has('connection')) {
      const next = new URLSearchParams(search)
      next.delete('connection')
      setSearch(next, { replace: true })
    }
  }

  function open(next: Dialog) {
    setRemoveFailed(false)
    setDialog(next)
  }

  function changed() {
    closeEditor()
    setReload((count) => count + 1)
  }

  async function remove(id: string) {
    setRemoving(true)
    try {
      if (await removeOwnAiConnection(id)) {
        changed()
        return
      }
      setRemoveFailed(true)
    } catch (error: unknown) {
      console.warn('Removing an AI connection failed', error)
      setRemoveFailed(true)
    } finally {
      setRemoving(false)
    }
    setDialog(undefined)
  }

  return (
    <SectionParts>
      <SectionPart
        testName="account-ai"
        busy={connections === undefined}
        heading={{ title: t('shell.account.ai.title'), line: t('shell.account.ai.line') }}
        message={
          <>
            {connections === 'failed' && (
              <AxisAlert data-testid="account-ai-load-failed" kind="error" message={t('shell.account.ai.loadFailed')} />
            )}
            {removeFailed && (
              <AxisAlert
                data-testid="account-ai-remove-failed"
                kind="error"
                message={t('shell.account.ai.removeFailed')}
              />
            )}
          </>
        }
      >
        {connections === undefined && <Typography.Text>{t('shell.account.ai.loading')}</Typography.Text>}
        {loaded && (
          <AxisTable<OwnAiConnection>
            rowKey={(connection) => connection.id}
            view={{ query: view.view, onChange: view.setView, paging: false }}
            dataSource={loaded.connections}
            emptyText={t('shell.account.ai.empty')}
            toolbar={{
              main: (
                <AxisButton role="main" data-testid="account-ai-add" onClick={() => open({ kind: 'add' })}>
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
                  <Link to={connectionAddress(connection.id)} data-testid={`account-ai-open-${connection.id}`}>
                    {connection.name}
                  </Link>
                ),
                filter: { kind: 'text', value: (connection) => connection.name },
              },
              {
                key: 'provider',
                kind: 'fixed',
                title: t('shell.account.ai.provider'),
                render: (_value, connection) => providerLabel(connection.provider),
                filter: {
                  kind: 'enum',
                  value: (connection) => connection.provider,
                  options: providerKinds.map((kind) => ({ value: kind, label: providerLabel(kind) })),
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
                    <Flex gap="small" align="center">
                      <span>{connection.secretName}</span>
                      {secretNames !== undefined && !secretNames.has(connection.secretName) && (
                        <StatusTag tone="attention">{t('shell.account.ai.secretMissing')}</StatusTag>
                      )}
                    </Flex>
                  ),
                filter: { kind: 'text', value: (connection) => connection.secretName },
              },
              {
                key: 'lastUsedAt',
                kind: 'fixed',
                title: t('shell.account.ai.lastUsed'),
                render: (_value, connection) =>
                  connection.lastUsedAt === null ? <EmptyDash /> : <EventTime value={connection.lastUsedAt} />,
                filter: {
                  kind: 'date',
                  value: (connection) =>
                    connection.lastUsedAt ? dayjs(connection.lastUsedAt).format('YYYY-MM-DD') : null,
                },
              },
              {
                key: 'updatedAt',
                kind: 'fixed',
                title: t('shell.account.ai.updatedAt'),
                render: (_value, connection) =>
                  formatValue({ name: 'updatedAt', type: 'date-time' }, connection.updatedAt, {}, { locale, text: t }),
                filter: { kind: 'date', value: (connection) => dayjs(connection.updatedAt).format('YYYY-MM-DD') },
              },
            ]}
            rowActions={{
              configured: 1,
              actions: (connection) => [
                {
                  key: 'remove',
                  labelKey: 'shell.account.ai.remove',
                  meaning: 'remove',
                  attributes: { 'data-testid': `account-ai-remove-${connection.id}` },
                  onClick: () => open({ kind: 'remove', connection }),
                },
              ],
            }}
          />
        )}
        {(dialog?.kind === 'add' || editing !== undefined) && (
          <AiConnectionDialog connection={editing} secrets={secrets ?? []} onSaved={changed} onCancel={closeEditor} />
        )}
        <Modal
          open={dialog?.kind === 'remove'}
          width={size.dialog.small}
          title={
            dialog?.kind === 'remove'
              ? fillText(t('shell.account.ai.removeTitle'), { name: dialog.connection.name })
              : undefined
          }
          footer={
            <DialogFooter
              destructive
              finishText={t('shell.account.ai.removeOk')}
              cancelText={t('shell.account.ai.cancel')}
              finishing={removing}
              finishTestId="account-ai-remove-ok"
              onFinish={() => dialog?.kind === 'remove' && void remove(dialog.connection.id)}
              onCancel={() => setDialog(undefined)}
            />
          }
          onCancel={() => setDialog(undefined)}
        >
          <Typography.Text>{t('shell.account.ai.removeEffect')}</Typography.Text>
        </Modal>
      </SectionPart>
    </SectionParts>
  )
}

interface ConnectionValues {
  name: string
  provider: AiProviderKind
  endpoint?: string
  secretName?: string
}

/**
 * Proposed (#3926): the dialog that adds or edits an AI connection. The Secret select lists the person's saved secrets
 * by name and ends with `ChoiceActions` offering "Manage secrets…" to jump to `/account?tab=secrets`.
 */
function AiConnectionDialog({
  connection,
  secrets,
  onSaved,
  onCancel,
}: {
  connection?: OwnAiConnection
  secrets: OwnSecret[]
  onSaved: () => void
  onCancel: () => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const [form] = Form.useForm<ConnectionValues>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<AiConnectionSaveFailure>()
  const [secretOpen, setSecretOpen] = useState(false)
  const adding = connection === undefined

  async function save(values: ConnectionValues) {
    setBusy(true)
    setFailure(undefined)
    const input = {
      name: values.name.trim(),
      provider: values.provider,
      endpoint: values.endpoint?.trim() ? values.endpoint.trim() : null,
      secretName: values.secretName?.trim() ? values.secretName.trim() : null,
    }
    try {
      const failed = adding ? await addOwnAiConnection(input) : await updateOwnAiConnection(connection.id, input)
      if (failed === null) {
        onSaved()
        return
      }
      setFailure(failed)
    } catch (error: unknown) {
      console.warn('Saving an AI connection failed', error)
      setFailure('failed')
    } finally {
      setBusy(false)
    }
  }

  const nameStatus: AxisFieldStatus =
    failure === 'taken' ? { state: 'refused', message: t('shell.account.ai.nameTaken') } : { state: 'idle' }

  const secretOptions = secrets.map((secret) => ({ value: secret.name, label: secret.name }))
  if (connection?.secretName && !secrets.some((secret) => secret.name === connection.secretName)) {
    secretOptions.unshift({ value: connection.secretName, label: connection.secretName })
  }

  return (
    <Modal
      open
      width={size.dialog.medium}
      title={
        adding ? t('shell.account.ai.addTitle') : fillText(t('shell.account.ai.editTitle'), { name: connection.name })
      }
      footer={
        <DialogFooter
          finishText={t(adding ? 'shell.account.ai.addOk' : 'shell.account.ai.editOk')}
          cancelText={t('shell.account.ai.cancel')}
          finishing={busy}
          finishTestId="account-ai-save"
          onFinish={() => form.submit()}
          onCancel={onCancel}
        />
      }
      onCancel={onCancel}
    >
      <AxisForm
        form={form}
        initialValues={
          adding
            ? { provider: 'anthropic' }
            : {
                name: connection.name,
                provider: connection.provider,
                endpoint: connection.endpoint ?? undefined,
                secretName: connection.secretName ?? undefined,
              }
        }
        onFinish={(values) => void save(values)}
        onValuesChange={() => failure === 'taken' && setFailure(undefined)}
        message={
          failure === 'failed' && (
            <AxisAlert
              data-testid="account-ai-save-failed"
              kind="error"
              message={t(adding ? 'shell.account.ai.addFailed' : 'shell.account.ai.editFailed')}
            />
          )
        }
      >
        <AxisField
          name="name"
          label={t('shell.account.ai.name')}
          help={t('shell.account.ai.nameHelp')}
          requiredMessage={t('shell.account.ai.nameRequired')}
          status={nameStatus}
        >
          <Input autoComplete="off" />
        </AxisField>
        <AxisField
          name="provider"
          label={t('shell.account.ai.provider')}
          help={t('shell.account.ai.providerHelp')}
          requiredMessage={t('shell.account.ai.providerRequired')}
        >
          <Select<AiProviderKind>
            options={providerKinds.map((kind) => ({ value: kind, label: t(`shell.account.ai.provider.${kind}`) }))}
          />
        </AxisField>
        <AxisField
          name="endpoint"
          label={t('shell.account.ai.endpoint')}
          help={t('shell.account.ai.endpointHelp')}
          rules={[
            {
              validator: (_rule, value: string | undefined) =>
                !value?.trim() || isHttpUrl(value.trim())
                  ? Promise.resolve()
                  : Promise.reject(new Error(t('shell.account.ai.endpointInvalid'))),
            },
          ]}
        >
          <Input type="url" autoComplete="off" spellCheck={false} />
        </AxisField>
        <AxisField name="secretName" label={t('shell.account.ai.secret')} help={t('shell.account.ai.secretHelp')}>
          <Select<string>
            allowClear
            open={secretOpen}
            onOpenChange={setSecretOpen}
            options={secretOptions}
            notFoundContent={t('shell.account.ai.noSecrets')}
            popupRender={(list) => (
              <ChoiceActions
                list={list}
                close={() => setSecretOpen(false)}
                actions={[
                  {
                    key: 'manage-secrets',
                    labelKey: 'shell.account.ai.manageSecrets',
                    href: '/account?tab=secrets',
                    onClick: onCancel,
                  },
                ]}
              />
            )}
          />
        </AxisField>
      </AxisForm>
    </Modal>
  )
}
