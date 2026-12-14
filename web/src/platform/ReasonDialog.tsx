import { Form, Input, Modal } from 'antd'
import { AxisForm } from './AxisForm'
import { AxisAlert } from './AxisAlert'
import { AxisField } from './AxisField'
import { DialogFooter } from './DialogFooter'
import { useState, type ReactNode } from 'react'
import type { CommandResult } from './inspection'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

interface ReasonDialogProps {
  title: string
  /**
   * Sends the command with the text the user typed, or an empty text when the field is `optional`. It gets the values of the
   * dialog's other fields, such as the choices in `children`, under their names.
   */
  onSend: (reason: string, values: Record<string, unknown>) => Promise<CommandResult>
  onClose: () => void
  /** Called after the command was accepted, so the caller reads its data again. */
  onChanged: () => void
  /** What the dialog shows inside its form, after its error and above the field, such as a warning. */
  children?: ReactNode
  /** Whether the text may stay empty. Without it the field must be filled in. */
  optional?: boolean
  /** The field's label. Defaults to the operator's "Reason". */
  label?: string
  /** The field's help. Defaults to the operator's help. */
  help?: string
  /** The words of the send button. Defaults to the operator's "Send". */
  finishText?: string
  /** The words of the button that closes the dialog. Defaults to the operator's "Close". */
  cancelText?: string
  /** What the field says when it is empty. */
  requiredMessage?: string
  /** What the field says when the text is longer than `maxLength`. */
  tooLongMessage?: string
  /** The most characters the text takes. Defaults to 500. */
  maxLength?: number
  /** The text the field starts with, such as the current name in a rename. Defaults to empty. */
  initialValue?: string
  /** What the dialog shows when the command fails with no answer from the server. */
  failedText?: string
}

/**
 * The dialog that asks for one text, such as the reason of an operator command, and sends it. The text is required unless
 * `optional` says it may stay empty. Its `children` are fields of the same form, and their values reach `onSend`. A refusal
 * shows the server's problem title, and any other failure shows a generic text, inside the dialog. Without its optional
 * props it asks for an operator's reason, and a reply on a request's page gives its own words, see
 * docs/reference/ai-authoring-in-studio.md#replies, where an answer to AI's questions adds its choices as `children`.
 */
export function ReasonDialog({
  title,
  onSend,
  onClose,
  onChanged,
  children,
  optional = false,
  label,
  help,
  finishText,
  cancelText,
  requiredMessage,
  tooLongMessage,
  maxLength = 500,
  initialValue,
  failedText,
}: ReasonDialogProps) {
  const t = useText()
  const { size } = useDesignTokens()
  const [form] = Form.useForm<Record<string, unknown>>()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()

  const send = async (reason: string, values: Record<string, unknown>) => {
    setSending(true)
    setError(undefined)
    try {
      const result = await onSend(reason, values)
      if (result.ok) {
        onClose()
        onChanged()
      } else {
        setError(result.problem.title)
      }
    } catch (failure) {
      console.warn(`Sending '${title}' failed`, failure)
      setError(failedText ?? t('shell.inspector.commands.failed'))
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      open
      width={size.dialog.medium}
      title={title}
      footer={
        <DialogFooter
          finishText={finishText ?? t('shell.inspector.commands.send')}
          cancelText={cancelText ?? t('shell.inspector.commands.close')}
          finishing={sending}
          onFinish={() => form.submit()}
          onCancel={onClose}
        />
      }
      onCancel={onClose}
      destroyOnHidden
    >
      <AxisForm
        form={form}
        initialValues={{ reason: initialValue }}
        onFinish={({ reason, ...values }) => void send((reason as string | undefined) ?? '', values)}
        message={
          error !== undefined && <AxisAlert data-testid="inspector-command-error" kind="error" message={error} />
        }
      >
        {children}
        <AxisField
          name="reason"
          label={label ?? t('shell.inspector.commands.reason')}
          help={help ?? t('shell.inspector.commands.reason.help')}
          requiredMessage={optional ? undefined : (requiredMessage ?? t('shell.inspector.commands.reasonRequired'))}
          rules={[{ max: maxLength, message: tooLongMessage ?? t('shell.inspector.commands.reasonTooLong') }]}
        >
          <Input.TextArea rows={3} showCount maxLength={maxLength} />
        </AxisField>
      </AxisForm>
    </Modal>
  )
}
