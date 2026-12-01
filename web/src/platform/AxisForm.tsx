import { Flex, Form, type FormProps } from 'antd'
import type { ReactNode } from 'react'
import { requiredMark } from './requiredMark'
import { useDesignTokens } from './themeMode'

export type AxisFormProps<Values> = Omit<
  FormProps<Values>,
  'children' | 'layout' | 'requiredMark' | 'scrollToFirstError'
> & {
  children?: ReactNode
  /** Marks no field as required, for the sign-in pages, see docs/reference/actions-and-controls.md#fields. */
  unmarked?: boolean
  /** A message about the whole form, of any kind, drawn first, see docs/reference/actions-and-controls.md#messages. */
  message?: ReactNode
}

/**
 * A form on a platform screen: its labels above the inputs, the shared required mark, the focus on its first field in
 * error and its fields `spacing-lg` apart, see docs/reference/actions-and-controls.md#fields. Its message, if it has
 * one, is drawn first, `spacing-md` above its parts, see docs/reference/actions-and-controls.md#messages. A form that sets fields in a row keeps
 * `AxisFieldRow` or `ColumnGrid` inside it.
 */
export function AxisForm<Values = unknown>({ unmarked = false, children, message, ...props }: AxisFormProps<Values>) {
  const { spacing } = useDesignTokens()
  return (
    <Form
      {...props}
      layout="vertical"
      requiredMark={requiredMark}
      {...(unmarked ? { requiredMark: false } : {})}
      scrollToFirstError={{ focus: true }}
    >
      {/* Proposed: a message is spacing-md above what it is about, as a section's is, see
          docs/reference/actions-and-controls.md#messages. The form's parts stay spacing-lg apart. */}
      <Flex vertical gap={spacing.md}>
        {message}
        <Flex vertical gap={spacing.lg}>
          {children}
        </Flex>
      </Flex>
    </Form>
  )
}
