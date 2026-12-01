import { Form, Typography, type FormItemProps } from 'antd'
import type { ReactNode } from 'react'
import { FormItemCheckbox } from './AxisCheckboxField'
import { FilledText } from './FilledText'
import { setOwn } from './ownProperty'
import { useDesignTokens } from './themeMode'

/** A document the box names: its name in the sentence and its address. Without an address the name shows as plain text. */
export interface AcceptTermsDocument {
  label: string
  href?: string
}

/**
 * A legal document named in a sentence: a link that opens in a new tab, so the person keeps the page, or the plain name
 * while its address is not known. The terms box and the lines that tell the Privacy policy draw it.
 */
export function DocumentLink({ label, href }: AcceptTermsDocument) {
  const { colour } = useDesignTokens()
  return href ? (
    <Typography.Link href={href} target="_blank" rel="noopener noreferrer" style={{ color: colour.primaryText }}>
      {label}
    </Typography.Link>
  ) : (
    label
  )
}

/**
 * A required box that accepts terms, see docs/reference/legal.md#accepting-the-terms. It never starts ticked, names each
 * document as a link that opens in a new tab and marks itself with its message when the form is finished unticked.
 */
export function AcceptTermsField({
  name,
  text,
  documents,
  requiredMessage,
}: {
  name: NonNullable<FormItemProps['name']>
  /** The sentence, with a `{key}` placeholder for each document. */
  text: string
  documents: Record<string, AcceptTermsDocument>
  /** The message under the box when the form is finished unticked. */
  requiredMessage: string
}) {
  const parts: Record<string, ReactNode> = {}
  for (const [key, document] of Object.entries(documents)) {
    setOwn(parts, key, <DocumentLink {...document} />)
  }
  return (
    <Form.Item
      name={name}
      valuePropName="checked"
      rules={[
        {
          validator: (_, value) => (value === true ? Promise.resolve() : Promise.reject(new Error(requiredMessage))),
        },
      ]}
    >
      <FormItemCheckbox>
        <FilledText text={text} parts={parts} />
      </FormItemCheckbox>
    </Form.Item>
  )
}
