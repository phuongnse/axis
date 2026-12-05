import { Form, Input, Modal, Typography } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisField } from '../platform/AxisField'
import { AxisForm } from '../platform/AxisForm'
import { AxisTable } from '../platform/AxisTable'
import { useCurrentUser } from '../platform/currentUser'
import { DialogFooter } from '../platform/DialogFooter'
import { EmptyDash } from '../platform/EmptyValue'
import { EventTime } from '../platform/EventTime'
import { fillText } from '../platform/fillText'
import { formatValue } from '../platform/formatValue'
import { addOwnSecret, changeOwnSecret, fetchOwnSecrets, removeOwnSecret, type OwnSecret } from '../platform/ownSecrets'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { recordPageSize } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'
import { usePlatform } from './context'

const noParameters: string[] = []

const secretFields = [
  { name: 'name', type: 'text' },
  { name: 'lastUsedAt', type: 'date' },
  { name: 'updatedAt', type: 'date' },
] as const

/** The open dialog: Add, or Change and Remove of the secret `name`. */
type Dialog = { kind: 'add' } | { kind: 'change' | 'remove'; name: string }

const namePattern = /^[A-Za-z][A-Za-z0-9_]*$/

function dateOf(value: string | null): string | null {
  return value ? dayjs(value).format('YYYY-MM-DD') : null
}

/**
 * The account page's Secrets tab: one table of the person's secrets with Name, Last used and Updated, and never any part
 * of a value. The table loads and fails inside itself, so the toolbar stays. Add secret… opens a dialog that asks for a
 * name and a value, and a name the person already has shows under Name. Each row has Change value…, which asks for a new
 * value, and Remove, which asks first. The browser seals every value before it is sent, so a missing agent host key
 * fails the save, and any failed save or remove keeps its dialog open with an error. A save or remove that succeeds
 * closes the dialog and loads the list again. See docs/reference/platform-pages.md#secrets and
 * docs/reference/tables.md#tables.
 */
export function AccountSecrets() {
  const t = useText()
  const { locale } = usePlatform().current
  const [secrets, setSecrets] = useState<OwnSecret[] | 'failed'>()
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState<Dialog>()
  const view = useTableView(secretFields, recordPageSize, noParameters, false, true, false, 'secrets.')

  useEffect(() => {
    const controller = new AbortController()
    fetchOwnSecrets(controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) {
          setSecrets(loaded)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the secrets failed', error)
          setSecrets('failed')
        }
      },
    )
    return () => controller.abort()
  }, [reload])

  function saved() {
    setDialog(undefined)
    setSecrets(undefined)
    setReload((count) => count + 1)
  }

  const close = () => setDialog(undefined)

  return (
    <SectionParts>
      <SectionPart
        testName="secrets"
        heading={{ title: t('shell.account.secrets.title'), line: t('shell.account.secrets.line') }}
      >
        <AxisTable<OwnSecret>
          rowKey={(secret) => secret.name}
          view={{ query: view.view, onChange: view.setView, paging: false }}
          loading={secrets === undefined}
          dataSource={Array.isArray(secrets) ? secrets : []}
          failure={
            secrets === 'failed' ? (
              <AxisAlert data-testid="secrets-error" kind="error" message={t('shell.account.secrets.loadFailed')} />
            ) : undefined
          }
          emptyText={t('shell.account.secrets.empty')}
          toolbar={{
            main: (
              <AxisButton role="main" data-testid="secrets-add" onClick={() => setDialog({ kind: 'add' })}>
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
              key: 'lastUsedAt',
              kind: 'fixed',
              title: t('shell.account.secrets.lastUsed'),
              render: (_value, secret) => (secret.lastUsedAt ? <EventTime value={secret.lastUsedAt} /> : <EmptyDash />),
              filter: { kind: 'date', value: (secret) => dateOf(secret.lastUsedAt) },
            },
            {
              key: 'updatedAt',
              kind: 'fixed',
              title: t('shell.account.secrets.updated'),
              render: (_value, secret) =>
                formatValue({ name: 'updatedAt', type: 'date-time' }, secret.updatedAt, {}, { locale, text: t }),
              filter: { kind: 'date', value: (secret) => dateOf(secret.updatedAt) },
            },
          ]}
          rowActions={{
            configured: 2,
            actions: (secret) => [
              {
                key: 'change',
                labelKey: 'shell.account.secrets.change',
                meaning: 'change',
                attributes: { 'data-testid': 'secret-change' },
                onClick: () => setDialog({ kind: 'change', name: secret.name }),
              },
              {
                key: 'remove',
                labelKey: 'shell.account.secrets.remove',
                meaning: 'remove',
                attributes: { 'data-testid': 'secret-remove' },
                onClick: () => setDialog({ kind: 'remove', name: secret.name }),
              },
            ],
          }}
        />
        {dialog?.kind === 'add' && <SecretDialog onSaved={saved} onCancel={close} />}
        {dialog?.kind === 'change' && (
          <SecretDialog key={dialog.name} name={dialog.name} onSaved={saved} onCancel={close} />
        )}
        {dialog?.kind === 'remove' && (
          <RemoveDialog key={dialog.name} name={dialog.name} onRemoved={saved} onCancel={close} />
        )}
      </SectionPart>
    </SectionParts>
  )
}

/**
 * The Add dialog, which asks for a name and a value, or, given the `name` of a secret, the Change dialog, which asks for
 * the value alone. It renders only while open, so closing it clears what was typed. The value is never trimmed. A `409`
 * on Add shows under Name until the person edits it. Any other failure, and an error thrown before anything is sent, such
 * as a missing agent host key, shows an error first in the form and keeps the dialog open.
 */
function SecretDialog({ name, onSaved, onCancel }: { name?: string; onSaved: () => void; onCancel: () => void }) {
  const t = useText()
  const { size } = useDesignTokens()
  const personId = useCurrentUser()?.id
  const [form] = Form.useForm<{ name: string; value: string }>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [taken, setTaken] = useState(false)

  async function save(values: { name: string; value: string }) {
    setBusy(true)
    setFailed(false)
    setTaken(false)
    try {
      if (personId === undefined) {
        throw new Error('The signed-in person is not known, so the secret cannot be sealed for them.')
      }
      const status =
        name === undefined
          ? await addOwnSecret(personId, values.name, values.value)
          : await changeOwnSecret(personId, name, values.value)
      if (status === 201 || status === 204) {
        onSaved()
      } else if (status === 409) {
        setTaken(true)
      } else {
        setFailed(true)
      }
    } catch (error: unknown) {
      console.warn('Saving the secret failed', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      width={size.dialog.medium}
      title={
        name === undefined
          ? t('shell.account.secrets.addTitle')
          : fillText(t('shell.account.secrets.changeTitle'), { name })
      }
      footer={
        <DialogFooter
          finishText={t(name === undefined ? 'shell.account.secrets.addFinish' : 'shell.account.secrets.save')}
          cancelText={t('shell.account.secrets.cancel')}
          finishing={busy}
          finishTestId="secret-finish"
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
            <AxisAlert data-testid="secret-error" kind="error" message={t('shell.account.secrets.saveFailed')} />
          )
        }
        onValuesChange={(changed) => {
          if ('name' in changed) {
            setTaken(false)
          }
        }}
        onFinish={(values) => void save(values)}
      >
        {name === undefined && (
          <AxisField
            name="name"
            label={t('shell.account.secrets.name')}
            help={t('shell.account.secrets.nameHelp')}
            requiredMessage={t('shell.account.secrets.nameRequired')}
            rules={[{ pattern: namePattern, message: t('shell.account.secrets.namePattern') }]}
            status={taken ? { state: 'refused', message: t('shell.account.secrets.nameTaken') } : undefined}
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

/** The confirmation of Remove. A failed remove keeps it open with an error above its body. */
function RemoveDialog({ name, onRemoved, onCancel }: { name: string; onRemoved: () => void; onCancel: () => void }) {
  const t = useText()
  const { size, spacing } = useDesignTokens()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function remove() {
    setBusy(true)
    setFailed(false)
    try {
      if ((await removeOwnSecret(name)) === 204) {
        onRemoved()
      } else {
        setFailed(true)
      }
    } catch (error: unknown) {
      console.warn('Removing the secret failed', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      width={size.dialog.small}
      title={fillText(t('shell.account.secrets.removeTitle'), { name })}
      footer={
        <DialogFooter
          destructive
          finishText={t('shell.account.secrets.removeFinish')}
          cancelText={t('shell.account.secrets.cancel')}
          finishing={busy}
          finishTestId="secret-remove-finish"
          onFinish={() => void remove()}
          onCancel={onCancel}
        />
      }
      onCancel={onCancel}
    >
      {failed && (
        <div style={{ marginBottom: spacing.md }}>
          <AxisAlert data-testid="secret-remove-error" kind="error" message={t('shell.account.secrets.removeFailed')} />
        </div>
      )}
      <Typography.Text>{t('shell.account.secrets.removeBody')}</Typography.Text>
    </Modal>
  )
}
