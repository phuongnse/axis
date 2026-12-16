import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { computeAccessibleName } from 'dom-accessibility-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import { languageName, type StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { ThemeModeProvider } from '../platform/theme'
import { PlatformContext, type Platform } from './context'
import { hasErrorStatus } from '../test/antd'
import { text } from '../test/texts'
import { LabelTexts } from './LabelTexts'
import type { ChangeHandler } from './SchemaForm'
import { LabelTextsContext } from './labelTextsContext'

const names = {
  locales: ['en', 'vi', 'fr', 'de'],
  texts: [
    { key: 'shop.title', texts: { en: 'Shop', vi: 'Cửa hàng', fr: 'Boutique', de: 'Laden' }, usedBy: 1 },
    { key: 'shop.partial', texts: { en: 'Partial', fr: 'Partiel', de: 'Teilweise' }, usedBy: 1 },
    { key: 'shop.two', texts: { en: 'Two', fr: 'Deux' }, usedBy: 1 },
    { key: 'shop.sparse', texts: { en: 'Sparse' }, usedBy: 1 },
    { key: 'shop.blankEnglish', texts: { vi: 'Chỉ tiếng Việt' }, usedBy: 1 },
    { key: 'shop.spaces', texts: { en: 'Spaces', vi: '   ', fr: 'Espaces', de: 'Leerzeichen' }, usedBy: 1 },
  ],
} as unknown as StudioNames

type TextsChange = (pointer: string, key: string, texts: Record<string, string>) => void

function renderLabel({
  textKey,
  withNames = true,
  withResource = true,
  locale,
  invalid,
  multiline,
  onChange = vi.fn<ChangeHandler>(),
  onTextsChange = vi.fn<TextsChange>(),
}: {
  textKey?: string
  withNames?: boolean
  withResource?: boolean
  locale?: string
  invalid?: boolean
  multiline?: boolean
  onChange?: ReturnType<typeof vi.fn<ChangeHandler>>
  onTextsChange?: ReturnType<typeof vi.fn<TextsChange>>
}) {
  const resource = {
    application: 'Shop',
    file: 'pages/home.json',
    name: 'Home',
    saved: {},
    texts: {},
    onTextsChange,
  }
  const label = (
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <StudioNamesContext.Provider value={withNames ? names : undefined}>
          <LabelTextsContext.Provider value={withResource ? resource : null}>
            <LabelTexts
              pointer="/title"
              value={textKey === undefined ? undefined : { textKey }}
              onChange={onChange}
              invalid={invalid}
              multiline={multiline}
            />
          </LabelTextsContext.Provider>
        </StudioNamesContext.Provider>
      </TextProvider>
    </ThemeModeProvider>
  )
  render(
    locale === undefined ? (
      label
    ) : (
      <PlatformContext.Provider value={{ current: { locale, texts: {} } } as Platform}>
        {label}
      </PlatformContext.Provider>
    ),
  )
  return { onChange, onTextsChange }
}

afterEach(() => localStorage.clear())

async function openTranslations() {
  await userEvent.click(screen.getByRole('button', { name: text('shell.studio.label.translations') }))
  return screen.findByRole('dialog')
}

describe('LabelTexts', () => {
  it('draws a multiline box as a text area with its Translations button inside its end', () => {
    renderLabel({ textKey: 'shop.title', multiline: true })

    const box = screen.getByRole('textbox', { name: languageName('en', 'en') })
    expect(box.tagName).toBe('TEXTAREA')
    expect(box.parentElement).toContainElement(
      screen.getByRole('button', { name: text('shell.studio.label.translations') }),
    )
  })

  it('draws the boxes of Translations… as text areas too when the label is multiline', async () => {
    renderLabel({ textKey: 'shop.title', multiline: true })

    const dialog = await openTranslations()

    for (const box of within(dialog).getAllByRole('textbox')) {
      expect(box.tagName).toBe('TEXTAREA')
    }
  })

  it('draws a multiline label as a disabled text area while the names load', () => {
    renderLabel({ textKey: 'shop.title', multiline: true, withNames: false })

    const box = within(screen.getByTestId('studio-label')).getByRole('textbox')
    expect(box.tagName).toBe('TEXTAREA')
    expect(box).toBeDisabled()
    expect(box).toHaveAttribute('aria-busy', 'true')
  })

  it('keeps a single-line box an input, as a label without multiline is', () => {
    renderLabel({ textKey: 'shop.title' })

    expect(screen.getByRole('textbox', { name: languageName('en', 'en') }).tagName).toBe('INPUT')
  })

  it('marks a multiline box in error as the single-line one is', () => {
    renderLabel({ textKey: 'shop.title', multiline: true, invalid: true })

    const box = screen.getByRole('textbox', { name: languageName('en', 'en') })
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(hasErrorStatus(box)).toBe(true)
  })

  it('shows one box in the author language and no text key box', () => {
    renderLabel({ textKey: 'shop.title' })

    expect(screen.getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Shop')
    expect(screen.queryByRole('textbox', { name: languageName('vi', 'en') })).toBeNull()
    expect(screen.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
  })

  it('marks its box in error, in the error look, when the screen refuses the label', () => {
    renderLabel({ textKey: 'shop.title', invalid: true })

    const box = screen.getByRole('textbox', { name: languageName('en', 'en') })
    expect(box).toHaveAttribute('aria-invalid', 'true')
    // The box has a Translations… button, so Ant Design draws its error look on the box's wrapper.
    expect(hasErrorStatus(box)).toBe(true)
  })

  it('marks no box in error while the label is not refused', () => {
    renderLabel({ textKey: 'shop.title' })

    expect(screen.getByRole('textbox', { name: languageName('en', 'en') })).not.toHaveAttribute('aria-invalid')
  })

  it('marks the plain key box in error when the label has no resource to show its texts', () => {
    renderLabel({ textKey: 'shop.title', withResource: false, invalid: true })

    const box = screen.getByRole('textbox', { name: text('shell.studio.labelKey') })
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(hasErrorStatus(box)).toBe(true)
  })

  it('shows the box in the language of the author when the application has it', () => {
    renderLabel({ textKey: 'shop.title', locale: 'vi' })

    expect(screen.getByRole('textbox', { name: languageName('vi', 'vi') })).toHaveValue('Cửa hàng')
    expect(screen.queryByRole('textbox', { name: languageName('en', 'vi') })).toBeNull()
  })

  it('shows the first language of the application when it lacks the language of the author', () => {
    renderLabel({ textKey: 'shop.title', locale: 'ja' })

    const english = new Intl.DisplayNames(['ja'], { type: 'language' }).of('en')
    expect(screen.getByRole('textbox', { name: english })).toHaveValue('Shop')
  })

  it('edits every language in Translations… and keeps them as one change on Done', async () => {
    const { onChange, onTextsChange } = renderLabel({ textKey: 'shop.title' })

    const dialog = await openTranslations()
    const english = within(dialog).getByRole('textbox', { name: languageName('en', 'en') })
    const vietnamese = within(dialog).getByRole('textbox', { name: languageName('vi', 'en') })
    await userEvent.clear(english)
    await userEvent.type(english, 'Store')
    await userEvent.clear(vietnamese)
    await userEvent.type(vietnamese, 'Gian hàng')
    expect(onTextsChange).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.label.done') }))

    expect(onTextsChange).toHaveBeenCalledTimes(1)
    expect(onTextsChange).toHaveBeenCalledWith('/title', 'shop.title', {
      en: 'Store',
      vi: 'Gian hàng',
      fr: 'Boutique',
      de: 'Laden',
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('puts the texts back on Cancel', async () => {
    const { onChange, onTextsChange } = renderLabel({ textKey: 'shop.title' })

    const dialog = await openTranslations()
    const vietnamese = within(dialog).getByRole('textbox', { name: languageName('vi', 'en') })
    await userEvent.clear(vietnamese)
    await userEvent.type(vietnamese, 'Gian hàng')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.cancel') }))

    expect(onTextsChange).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    expect(
      within(screen.getByTestId('studio-label')).getByRole('textbox', { name: languageName('en', 'en') }),
    ).toHaveValue('Shop')
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.label.translations') }))
    for (const box of await screen.findAllByRole('textbox', { name: languageName('vi', 'en') })) {
      expect(box).toHaveValue('Cửa hàng')
    }
  })

  it.each(['shop.partial', 'shop.two', 'shop.sparse', 'shop.spaces'])(
    'shows one general line, with no language named, when a language lacks a text in %s',
    (textKey) => {
      renderLabel({ textKey })

      expect(screen.getByTestId('studio-label-not-translated').textContent).toBe(
        text('shell.studio.label.notTranslated'),
      )
    },
  )

  it('shows no line when every language has a text', () => {
    renderLabel({ textKey: 'shop.title' })

    expect(screen.queryByTestId('studio-label-not-translated')).toBeNull()
  })

  it('shows no line while the shown box is empty', () => {
    renderLabel({ textKey: 'shop.blankEnglish' })

    expect(screen.getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('')
    expect(screen.queryByTestId('studio-label-not-translated')).toBeNull()
  })

  it('names each Translations… box by its language, with the language help and no placeholder', async () => {
    renderLabel({ textKey: 'shop.title' })

    const dialog = await openTranslations()

    for (const locale of names.locales) {
      const box = within(dialog).getByRole('textbox', { name: languageName(locale, 'en') })
      expect(box).toHaveAccessibleDescription(
        text('shell.studio.label.languageHelp', { language: languageName(locale, 'en') }),
      )
      expect(box).not.toHaveAttribute('placeholder')
    }
  })

  it('lists the box language first in Translations…, then the other languages in order', async () => {
    renderLabel({ textKey: 'shop.title', locale: 'vi' })

    const dialog = await openTranslations()

    expect(
      within(dialog)
        .getAllByRole('textbox')
        .map((box) => computeAccessibleName(box)),
    ).toEqual(['vi', 'en', 'fr', 'de'].map((locale) => languageName(locale, 'vi')))
  })

  it('draws Translations… beside the label, not inside its element', async () => {
    renderLabel({ textKey: 'shop.title' })

    const dialog = await openTranslations()

    expect(screen.getByTestId('studio-label')).not.toContainElement(dialog)
  })

  it('shows a disabled empty box before the names load, with no key box', () => {
    renderLabel({ textKey: 'shop.title', withNames: false })

    const box = screen.getByRole('textbox')
    expect(box).toBeDisabled()
    expect(box).toHaveValue('')
    expect(screen.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.label.translations') })).toBeNull()
  })

  it('makes a key from the resource and the path when the label has none', async () => {
    const { onChange, onTextsChange } = renderLabel({})

    await userEvent.type(screen.getByRole('textbox', { name: languageName('en', 'en') }), 'H')

    expect(onTextsChange).toHaveBeenCalledWith('/title', 'pages.home.title', expect.objectContaining({ en: 'H' }))
    expect(onChange).toHaveBeenCalledWith('/title', { textKey: 'pages.home.title' })
  })

  it('draws the plain text key box where there is no resource to write texts to', async () => {
    const { onChange } = renderLabel({ textKey: 'shop.title', withResource: false })

    const key = screen.getByRole('textbox', { name: text('shell.studio.labelKey') })
    expect(key).toHaveValue('shop.title')
    await userEvent.type(key, 'x')

    expect(onChange).toHaveBeenLastCalledWith('/title/textKey', 'shop.titlex')
    expect(screen.queryByRole('button', { name: text('shell.studio.label.translations') })).toBeNull()
  })
})
