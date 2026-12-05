import { Form, Input, Modal, Typography } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisField, type AxisFieldStatus } from '../platform/AxisField'
import { AxisForm } from '../platform/AxisForm'
import { AxisTable } from '../platform/AxisTable'
import { DialogFooter } from '../platform/DialogFooter'
import { EmptyDash } from '../platform/EmptyValue'
import { EventTime } from '../platform/EventTime'
import { fillText } from '../platform/fillText'
import { formatValue } from '../platform/formatValue'
import {
  addOwnSecret,
  changeOwnSecret,
  fetchOwnSecrets,
  removeOwnSecret,
  secretNamePattern,
  type OwnSecret,
  type OwnSecrets,
  type SecretSaveFailure,
} from '../platform/ownSecrets'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { studioRequestAddress } from '../platform/studioAddress'
import { recordPageSize } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'
import { usePlatform } from './context'

const noParameters: string[] = []

const secretFields = [
  { name: 'name', type: 'text' },
  { name: 'updatedAt', type: 'date' },
  { name: 'lastUsedAt', type: 'date' },
  { name: 'lastUsedBy', type: 'text' },
] as const

type Dialog = { kind: 'add' } | { kind: 'change'; name: string } | { kind: 'remove'; name: string }

/**
 * Proposed (#3926): the account page's Secrets tab, where a person keeps the values that Axis uses on their behalf, such
 * as their AI provider's API key. A setting that needs one, such as a model binding, reads it by its name. The tab lists
 * each secret's name and when its value was last changed, never the value, and offers Add secret…, and
 * Change value… and Remove on each row. After each change the tab reads the secrets again, so it shows what the server
 * stored. See docs/reference/model-bindings.md#a-persons-own-key.
 */
export function AccountSecrets() {
  const t = useText()
  const { size } = useDesignTokens()
  const { locale } = usePlatform().current
  const [secrets, setSecrets] = useState<OwnSecrets | 'failed'>()
  const [dialog, setDialog] = useState<Dialog>()
  const [removing, setRemoving] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const view = useTableView(secretFields, recordPageSize, noParameters, false, true, false, 'secrets.')

  useEffect(() => {
    const controller = new AbortController()
    fetchOwnSecrets(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setSecrets(answer)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading your secrets failed', error)
          setSecrets('failed')
        }
      },
    )
    return () => controller.abort()
  }, [reload])

  const loaded = secrets && secrets !== 'failed' ? secrets : undefined

  function open(next: Dialog) {
    setRemoveFailed(false)
    setDialog(next)
  }

  function changed() {
    setDialog(undefined)
    setReload((count) => count + 1)
  }

  async function remove(name: string) {
    setRemoving(true)
    try {
      if (await removeOwnSecret(name)) {
        changed()
        return
      }
      setRemoveFailed(true)
    } catch (error: unknown) {
      console.warn('Removing a secret failed', error)
      setRemoveFailed(true)
    } finally {
      setRemoving(false)
    }
    setDialog(undefined)
  }

  return (
    <SectionParts>
      <SectionPart
        testName="account-secrets"
        busy={secrets === undefined}
        heading={{ title: t('shell.account.secrets.title'), line: t('shell.account.secrets.line') }}
        message={
          <>
            {secrets === 'failed' && (
              <AxisAlert
                data-testid="account-secrets-load-failed"
                kind="error"
                message={t('shell.account.secrets.loadFailed')}
              />
            )}
            {removeFailed && (
              <AxisAlert
                data-testid="account-secrets-remove-failed"
                kind="error"
                message={t('shell.account.secrets.removeFailed')}
              />
            )}
          </>
        }
      >
        {secrets === undefined && <Typography.Text>{t('shell.account.secrets.loading')}</Typography.Text>}
        {loaded && (
          <AxisTable<OwnSecret>
            rowKey={(secret) => secret.name}
            view={{ query: view.view, onChange: view.setView, paging: false }}
            dataSource={loaded.secrets}
            emptyText={t('shell.account.secrets.empty')}
            toolbar={{
              main: (
                <AxisButton role="main" data-testid="account-secrets-add" onClick={() => open({ kind: 'add' })}>
                  {t('shell.account.secrets.add')}
                </AxisButton>
              ),
            }}
            columns={[
              {
                key: 'name',
                kind: 'freeText',
                title: t('shell.account.secrets.name'),
                render: (_value, secret) => secret.name,
                filter: { kind: 'text', value: (secret) => secret.name },
              },
              {
                key: 'updatedAt',
                kind: 'fixed',
                title: t('shell.account.secrets.updatedAt'),
                render: (_value, secret) =>
                  formatValue({ name: 'updatedAt', type: 'date-time' }, secret.updatedAt, {}, { locale, text: t }),
                filter: { kind: 'date', value: (secret) => dayjs(secret.updatedAt).format('YYYY-MM-DD') },
              },
              {
                key: 'lastUsedAt',
                kind: 'fixed',
                title: t('shell.account.secrets.lastUsed'),
                render: (_value, secret) =>
                  secret.lastUsedAt === null ? <EmptyDash /> : <EventTime value={secret.lastUsedAt} />,
                filter: {
                  kind: 'date',
                  value: (secret) => (secret.lastUsedAt ? dayjs(secret.lastUsedAt).format('YYYY-MM-DD') : null),
                },
              },
              {
                key: 'lastUsedBy',
                kind: 'freeText',
                title: t('shell.account.secrets.lastUsedBy'),
                render: (_value, secret) =>
                  secret.lastUsedBy === null ? (
                    <EmptyDash />
                  ) : (
                    <Link to={studioRequestAddress(secret.lastUsedBy.application, secret.lastUsedBy.requestId)}>
                      {secret.lastUsedBy.title}
                    </Link>
                  ),
                filter: { kind: 'text', value: (secret) => secret.lastUsedBy?.title ?? null },
              },
            ]}
            rowActions={{
              configured: 2,
              actions: (secret) => [
                {
                  key: 'change',
                  labelKey: 'shell.account.secrets.change',
                  meaning: 'change',
                  attributes: { 'data-testid': `account-secrets-change-${secret.name}` },
                  onClick: () => open({ kind: 'change', name: secret.name }),
                },
                {
                  key: 'remove',
                  labelKey: 'shell.account.secrets.remove',
                  meaning: 'remove',
                  attributes: { 'data-testid': `account-secrets-remove-${secret.name}` },
                  onClick: () => open({ kind: 'remove', name: secret.name }),
                },
              ],
            }}
          />
        )}
        {(dialog?.kind === 'add' || dialog?.kind === 'change') && (
          <SecretDialog
            name={dialog.kind === 'change' ? dialog.name : undefined}
            onSaved={changed}
            onCancel={() => setDialog(undefined)}
          />
        )}
        <Modal
          open={dialog?.kind === 'remove'}
          width={size.dialog.small}
          title={
            dialog?.kind === 'remove'
              ? fillText(t('shell.account.secrets.removeTitle'), { name: dialog.name })
              : undefined
          }
          footer={
            <DialogFooter
              destructive
              finishText={t('shell.account.secrets.removeOk')}
              cancelText={t('shell.account.secrets.cancel')}
              finishing={removing}
              finishTestId="account-secrets-remove-ok"
              onFinish={() => dialog?.kind === 'remove' && void remove(dialog.name)}
              onCancel={() => setDialog(undefined)}
            />
          }
          onCancel={() => setDialog(undefined)}
        >
          <Typography.Text>{t('shell.account.secrets.removeEffect')}</Typography.Text>
        </Modal>
      </SectionPart>
    </SectionParts>
  )
}

interface SecretValues {
  name: string
  value: string
}

/**
 * Proposed (#3926): the dialog that adds a secret, with its name and its value, or changes the value of the secret
 * `name`, whose name stays. It renders only while open, so closing it clears the value. A name the person already uses
 * is refused under the name, and any other failure says so above the fields and keeps the dialog open.
 */
function SecretDialog({ name, onSaved, onCancel }: { name?: string; onSaved: () => void; onCancel: () => void }) {
  const t = useText()
  const { size } = useDesignTokens()
  const [form] = Form.useForm<SecretValues>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<SecretSaveFailure>()
  const adding = name === undefined

  async function save(values: SecretValues) {
    setBusy(true)
    setFailure(undefined)
    try {
      const failed = adding ? await addOwnSecret(values.name, values.value) : await changeOwnSecret(name, values.value)
      if (failed === null) {
        onSaved()
        return
      }
      setFailure(failed)
    } catch (error: unknown) {
      console.warn('Saving a secret failed', error)
      setFailure('failed')
    } finally {
      setBusy(false)
    }
  }

  // The status stays set, idle when nothing is refused, since the field's input remounts when it comes or goes.
  const nameStatus: AxisFieldStatus =
    failure === 'taken' ? { state: 'refused', message: t('shell.account.secrets.nameTaken') } : { state: 'idle' }

  return (
    <Modal
      open
      width={size.dialog.medium}
      title={adding ? t('shell.account.secrets.addTitle') : fillText(t('shell.account.secrets.changeTitle'), { name })}
      footer={
        <DialogFooter
          finishText={t(adding ? 'shell.account.secrets.addOk' : 'shell.account.secrets.changeOk')}
          cancelText={t('shell.account.secrets.cancel')}
          finishing={busy}
          finishTestId="account-secrets-save"
          onFinish={() => form.submit()}
          onCancel={onCancel}
        />
      }
      onCancel={onCancel}
    >
      <AxisForm
        form={form}
        onFinish={(values) => void save(values)}
        onValuesChange={() => failure === 'taken' && setFailure(undefined)}
        message={
          failure === 'failed' && (
            <AxisAlert
              data-testid="account-secrets-save-failed"
              kind="error"
              message={t(adding ? 'shell.account.secrets.addFailed' : 'shell.account.secrets.changeFailed')}
            />
          )
        }
      >
        {adding && (
          <AxisField
            name="name"
            label={t('shell.account.secrets.name')}
            help={t('shell.account.secrets.nameHelp')}
            requiredMessage={t('shell.account.secrets.nameRequired')}
            rules={[{ pattern: secretNamePattern, message: t('shell.account.secrets.nameInvalid') }]}
            status={nameStatus}
          >
            <Input autoComplete="off" spellCheck={false} />
          </AxisField>
        )}
        <AxisField
          name="value"
          label={t('shell.account.secrets.value')}
          help={t('shell.account.secrets.valueHelp')}
          requiredMessage={t('shell.account.secrets.valueRequired')}
        >
          <Input.TextArea rows={3} autoComplete="off" spellCheck={false} />
        </AxisField>
      </AxisForm>
    </Modal>
  )
}
