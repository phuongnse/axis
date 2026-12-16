import { TranslationOutlined } from '@ant-design/icons'
import { Flex, Input, Modal } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisField, FieldHelp } from '../platform/AxisField'
import { useContext, useState } from 'react'
import { AxisButton } from '../platform/AxisButton'
import { getAt } from '../platform/jsonPatch'
import { labelKey } from '../platform/labelKeys'
import { languageName, type StudioNames } from '../platform/studio'
import { StudioNamesContext, textsOf } from '../platform/studioNames'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { PlatformContext } from './context'
import type { ChangeHandler } from './SchemaForm'
import { LabelTextsContext, type LabelTextsValue } from './labelTextsContext'
import { DialogFooter } from '../platform/DialogFooter'

type Resource = LabelTextsValue

/** The sizes of a text area that grows from three lines to ten with its text, see `multiline`. */
const growing = { minRows: 3, maxRows: 10 }

/**
 * The editor of a label, an object whose only property is `textKey`, see
 * docs/reference/studio-resource-form.md#labels. It shows one box in the author's language, a Translations… dialog
 * that shows each language as a field, the box's language first, and one general line when a language lacks a text.
 * Typing is a change of the draft, so the
 * draft names the key once a text is typed, and Save writes the texts before the patch, see
 * docs/reference/studio.md#label-texts. A label with no key, or an empty one, gets a key made from the resource and the
 * path, which is never shown. Other labels that use the key are counted, because writing the texts changes them too.
 * Outside the resource's context, as in the module editor, it is the plain key box, because a module layer's label is
 * a key and a save there writes no text. `invalid` marks the box that a person types in as in error, once the screen
 * refuses the label, as the caller's field does, see docs/reference/actions-and-controls.md#fields. `multiline` draws
 * the boxes as text areas that grow from three lines to ten with their text, for a text of a sentence or more, see
 * docs/reference/studio.md#label-texts.
 */
export function LabelTexts({
  pointer,
  value,
  onChange,
  invalid,
  multiline,
}: {
  pointer: string
  value: unknown
  onChange: ChangeHandler
  invalid?: boolean
  multiline?: boolean
}) {
  const t = useText()
  const names = useContext(StudioNamesContext)
  const resource = useContext(LabelTextsContext)
  const textKey = getAt(value, '/textKey')

  if (resource === null) {
    return (
      <Input
        aria-label={t('shell.studio.labelKey')}
        aria-invalid={invalid || undefined}
        status={invalid ? 'error' : undefined}
        value={typeof textKey === 'string' ? textKey : ''}
        onChange={(event) => onChange(`${pointer}/textKey`, event.target.value)}
      />
    )
  }
  if (names === undefined) {
    return (
      <div data-testid="studio-label">
        {multiline === true ? (
          <Input.TextArea disabled aria-busy="true" autoSize={growing} />
        ) : (
          <Input disabled aria-busy="true" />
        )}
      </div>
    )
  }
  return (
    <LabelEditor
      pointer={pointer}
      value={value}
      onChange={onChange}
      names={names}
      resource={resource}
      invalid={invalid}
      multiline={multiline === true}
    />
  )
}

function LabelEditor({
  pointer,
  value,
  onChange,
  names,
  resource,
  invalid,
  multiline,
}: {
  pointer: string
  value: unknown
  onChange: ChangeHandler
  names: StudioNames
  resource: Resource
  invalid?: boolean
  multiline: boolean
}) {
  const t = useText()
  const { size, spacing } = useDesignTokens()
  // The room the Translations button takes at a text area's end, so the text keeps clear of it,
  // see docs/reference/actions-and-controls.md#fields.
  const insideRoom = size.inputLine + spacing.sm
  const author = useContext(PlatformContext)?.current.locale ?? 'en'
  const draftValue = getAt(value, '/textKey')
  const draftKey = typeof draftValue === 'string' ? draftValue : ''
  const [key, setKey] = useState(() =>
    draftKey !== ''
      ? draftKey
      : labelKey(resource.file, resource.name, `${pointer}/textKey`, new Set(names.texts.map((text) => text.key))),
  )
  const [seenKey, setSeenKey] = useState(draftKey)
  // A key that the draft takes from outside, such as an Undo, replaces the key.
  if (draftKey !== seenKey) {
    setSeenKey(draftKey)
    if (draftKey !== '') {
      setKey(draftKey)
    }
  }
  // The dialog edits a copy of the texts that Done keeps and Cancel throws away.
  const [copy, setCopy] = useState<Record<string, string> | null>(null)
  const [open, setOpen] = useState(false)

  const texts = resource.texts[key] ?? textsOf(names, key)
  const keyUsable = key !== '' && !key.includes('/')
  const known = names.texts.find((text) => text.key === key)
  const others = known ? known.usedBy - (getAt(resource.saved, `${pointer}/textKey`) === key ? 1 : 0) : 0
  const shown = names.locales.includes(author) ? author : names.locales[0]
  const blank = (locale: string) => (texts[locale] ?? '').trim() === ''
  const missing = shown === undefined || blank(shown) ? [] : names.locales.filter((locale) => blank(locale))
  // The dialog lists the box's language first, then the application's other languages in their order.
  const modalLocales =
    shown === undefined ? names.locales : [shown, ...names.locales.filter((locale) => locale !== shown)]

  function changeTexts(next: Record<string, string>) {
    resource.onTextsChange(pointer, key, next)
    if (keyUsable && draftKey !== key) {
      onChange(pointer, { ...(isRecord(value) ? value : {}), textKey: key })
    }
  }

  const translations = (
    <AxisButton
      role="subtle"
      inside
      nameKey="shell.studio.label.translations"
      icon={<TranslationOutlined />}
      onClick={() => {
        setCopy({ ...texts })
        setOpen(true)
      }}
    />
  )
  const authorText = shown === undefined ? undefined : (texts[shown] ?? '')
  const onAuthorChange = (event: { target: { value: string } }) =>
    shown !== undefined && changeTexts({ ...texts, [shown]: event.target.value })
  // The dialog is drawn beside the label, not inside its element, see docs/reference/studio.md#label-texts.
  return (
    <>
      <Flex vertical gap="small" data-testid="studio-label">
        <div>
          {multiline ? (
            // A text area has no suffix, so its Translations button sits inside its top end, and the text keeps clear of it.
            <div style={{ position: 'relative' }}>
              <Input.TextArea
                autoSize={growing}
                aria-label={shown === undefined ? undefined : languageName(shown, author)}
                aria-invalid={invalid || undefined}
                status={invalid ? 'error' : undefined}
                style={{ paddingInlineEnd: insideRoom }}
                value={authorText ?? ''}
                onChange={onAuthorChange}
              />
              <div style={{ position: 'absolute', insetBlockStart: spacing.xs, insetInlineEnd: spacing.xs }}>
                {translations}
              </div>
            </div>
          ) : (
            <Input
              aria-label={shown === undefined ? undefined : languageName(shown, author)}
              aria-invalid={invalid || undefined}
              status={invalid ? 'error' : undefined}
              value={authorText ?? ''}
              onChange={onAuthorChange}
              suffix={translations}
            />
          )}
          {missing.length > 0 && (
            // The wrapper carries the test id, and FieldHelp stays the shared help line of a field.
            <div data-testid="studio-label-not-translated">
              <FieldHelp style={{ marginTop: spacing.xs }}>{t('shell.studio.label.notTranslated')}</FieldHelp>
            </div>
          )}
        </div>
        {others > 0 && (
          <AxisAlert
            data-testid="studio-label-used-by"
            kind="warning"
            message={
              <>
                {t('shell.studio.labelUsedBy')} <strong>{others}</strong>
              </>
            }
          />
        )}
      </Flex>
      <Modal
        open={open}
        width={size.dialog.medium}
        title={t('shell.studio.label.translationsTitle')}
        footer={
          <DialogFooter
            finishText={t('shell.studio.label.done')}
            cancelText={t('shell.studio.cancel')}
            onFinish={() => {
              if (copy !== null) {
                changeTexts(copy)
              }
              setOpen(false)
            }}
            onCancel={() => setOpen(false)}
          />
        }
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <Flex vertical gap={spacing.lg}>
          {modalLocales.map((locale) => {
            const language = languageName(locale, author)
            const boxText = copy?.[locale] ?? ''
            const onBoxChange = (event: { target: { value: string } }) =>
              setCopy((current) => ({ ...current, [locale]: event.target.value }))
            return (
              <AxisField
                key={locale}
                label={language}
                help={t('shell.studio.label.languageHelp').replace('{language}', language)}
              >
                {multiline ? (
                  <Input.TextArea autoSize={growing} value={boxText} onChange={onBoxChange} />
                ) : (
                  <Input value={boxText} onChange={onBoxChange} />
                )}
              </AxisField>
            )
          })}
        </Flex>
      </Modal>
    </>
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
