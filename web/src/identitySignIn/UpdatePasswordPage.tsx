import { Form, Input, Typography } from 'antd'
import { AxisForm } from '../platform/AxisForm'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { useId, useRef } from 'react'
import { useDesignTokens } from '../platform/themeMode'
import { IdentityFrame } from './IdentityFrame'
import type { UpdatePasswordContext } from './signInContext'

/**
 * The page that sets a password, which an invitation and a reset link open. It is a real `<form method="post">` to the
 * login address, with `password-new` and `password-confirm`. The hidden `logout-sessions=on` keeps Keycloak's default
 * of signing the person out on other devices. The browser checks only that both fields are filled and that they match.
 * Keycloak checks the password rules and shows its error first in the form, under the title. When an application started
 * the step, a second form below posts `cancel-aia=true`, which skips these checks and returns to the application with nothing changed.
 */
export function UpdatePasswordPage({ context }: { context: UpdatePasswordContext }) {
  const { texts, error, loginAction, appInitiated } = context
  const { colour } = useDesignTokens()
  const formId = useId()
  const labelStyle = { fontWeight: 500, color: colour.textMuted }
  const submitRef = useRef<HTMLInputElement>(null)
  return (
    <IdentityFrame title={texts.title} frame={context}>
      <AxisForm
        name={formId}
        method="post"
        action={loginAction}
        unmarked
        message={error && <AxisAlert kind="error" message={error} />}
        // Ant Design validates and stops the submit event, so the native post happens here.
        onFinish={() => submitRef.current?.form?.submit()}
      >
        <Typography.Paragraph style={{ margin: 0 }}>{texts.message}</Typography.Paragraph>
        <Form.Item
          name="password-new"
          label={<span style={labelStyle}>{texts.newPassword}</span>}
          rules={[{ required: true, message: texts.newPasswordRequired }]}
          validateStatus={error ? 'error' : undefined}
        >
          <Input.Password name="password-new" autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="password-confirm"
          label={<span style={labelStyle}>{texts.confirmPassword}</span>}
          dependencies={['password-new']}
          rules={[
            { required: true, message: texts.passwordsDiffer },
            ({ getFieldValue }) => ({
              validator: (_, value) =>
                !value || getFieldValue('password-new') === value
                  ? Promise.resolve()
                  : Promise.reject(new Error(texts.passwordsDiffer)),
            }),
          ]}
        >
          <Input.Password name="password-confirm" autoComplete="new-password" />
        </Form.Item>
        <input ref={submitRef} type="hidden" name="logout-sessions" value="on" />
        <AxisButton role="finish" htmlType="submit" block>
          {texts.setPassword}
        </AxisButton>
      </AxisForm>
      {appInitiated && (
        <form method="post" action={loginAction}>
          <input type="hidden" name="cancel-aia" value="true" />
          <AxisButton role="secondary" htmlType="submit" name="cancel-aia" value="true" block>
            {texts.cancel}
          </AxisButton>
        </form>
      )}
    </IdentityFrame>
  )
}
