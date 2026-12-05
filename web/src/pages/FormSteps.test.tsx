import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { platformCatalog, text } from '../test/texts'
import { designTokensFor } from '../platform/designTokens'
import { TextProvider } from '../platform/TextProvider'
import { languageName, type StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { ThemeModeProvider } from '../platform/theme'
import { useThemeMode } from '../platform/themeMode'
import { buttonVariant, chooseOption, emptyDescription, optionTexts, shownDropdown } from '../test/antd'
import { FormSteps } from './FormSteps'
import { LabelTextsContext } from './labelTextsContext'

const names = {
  locales: ['en', 'vi'],
  texts: [
    { key: 'review.stepOne', texts: { en: 'Request', vi: 'Yêu cầu' }, usedBy: 1 },
    { key: 'review.stepTwo', texts: { en: 'Decision', vi: 'Quyết định' }, usedBy: 1 },
  ],
} as unknown as StudioNames

const labelContext = {
  application: 'Shop',
  file: 'forms/review.json',
  name: 'Review',
  saved: {},
  texts: {},
  onTextsChange: vi.fn(),
}

const sections = [
  { name: 'request', fields: [] },
  { title: { textKey: 'review.unnamed' }, fields: [] },
  { name: 'decision', fields: [] },
]

const steps = [
  { name: 'step1', title: { textKey: 'review.stepOne' }, sections: ['request'] },
  { name: 'step2', title: { textKey: 'review.stepTwo' }, sections: ['decision'] },
]

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

function renderSteps(value: unknown, onChange = vi.fn(), available: unknown = sections, readOnly = false) {
  render(
    <ConfigProvider componentDisabled={readOnly}>
      <ThemeModeProvider>
        <ThemeRoot>
          <TextProvider catalogs={[platformCatalog]} development={false}>
            <StudioNamesContext.Provider value={names}>
              <LabelTextsContext.Provider value={labelContext}>
                <FormSteps steps={value} sections={available} onChange={onChange} />
              </LabelTextsContext.Provider>
            </StudioNamesContext.Provider>
          </TextProvider>
        </ThemeRoot>
      </ThemeModeProvider>
    </ConfigProvider>,
  )
  return onChange
}

/** The icon button `name` of the step at `index`: Move up, Move down or Delete step, named by its tooltip. */
function stepButton(index: number, name: string): HTMLElement {
  return within(screen.getByTestId(`studio-field-/steps/${index}`)).getByRole('button', { name })
}

afterEach(() => localStorage.clear())

describe.each(['light', 'dark'])('FormSteps in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('renders inside the theme root with a row per step and three icon buttons on each', () => {
    renderSteps(steps)

    const root = screen.getByTestId('studio-field-/steps')
    expect(root.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    expect(root).toBeVisible()
    for (const index of [0, 1]) {
      const row = screen.getByTestId(`studio-field-/steps/${index}`)
      expect(row).toBeVisible()
      for (const name of [
        text('shell.studio.formSteps.moveUp'),
        text('shell.studio.formSteps.moveDown'),
        text('shell.studio.formSteps.removeStep'),
      ]) {
        expect(within(row).getByRole('button', { name })).toBeVisible()
      }
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
    expect(screen.getByRole('button', { name: text('shell.studio.formSteps.addStep') })).toBeVisible()
  })
})

describe('FormSteps', () => {
  it('says the form is one page when it has no steps key', () => {
    renderSteps(undefined)

    expect(
      emptyDescription('No steps, so the form is one page.', screen.getByTestId('studio-field-/steps')),
    ).toBeVisible()
  })

  it('says the form is one page when its list of steps is empty', () => {
    renderSteps([])

    expect(
      emptyDescription('No steps, so the form is one page.', screen.getByTestId('studio-field-/steps')),
    ).toBeVisible()
  })

  it('puts Add step on the right of the heading and nowhere else in the part', () => {
    renderSteps(steps)

    const part = screen.getByTestId('studio-section-steps')
    const body = screen.getByTestId('studio-field-/steps')
    expect(within(part).getAllByRole('button', { name: text('shell.studio.formSteps.addStep') })).toHaveLength(1)
    expect(within(body).queryByRole('button', { name: text('shell.studio.formSteps.addStep') })).toBeNull()
    expect(
      within(part)
        .getByRole('button', { name: text('shell.studio.formSteps.addStep') })
        .compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('draws Add step as a secondary button in the title row', () => {
    renderSteps(steps)

    const part = screen.getByTestId('studio-section-steps')
    expect(buttonVariant(within(part).getByRole('button', { name: text('shell.studio.formSteps.addStep') }))).toBe(
      'outlined',
    )
  })

  it('shows Move up, Move down and Delete step as three icon buttons in that order, with no Actions menu', () => {
    renderSteps(steps)

    const row = screen.getByTestId('studio-field-/steps/0')
    expect(
      within(row)
        .getAllByRole('button', { name: /^(Move up|Move down|Delete step)$/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Move up', 'Move down', 'Delete step'])
    expect(stepButton(0, 'Move up').querySelector('.anticon-arrow-up')).not.toBeNull()
    expect(stepButton(0, 'Move down').querySelector('.anticon-arrow-down')).not.toBeNull()
    expect(stepButton(0, 'Delete step').querySelector('.anticon-delete')).not.toBeNull()
    expect(stepButton(0, 'Delete step')).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
    expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('hides Add step and every step button when the editor is read-only', () => {
    renderSteps(steps, vi.fn(), sections, true)

    expect(screen.getByTestId('studio-field-/steps/0')).toBeVisible()
    expect(screen.queryByRole('button', { name: text('shell.studio.formSteps.addStep') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.formSteps.moveUp') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.formSteps.removeStep') })).toBeNull()
  })

  it('adds the first step by creating the steps', async () => {
    const onChange = renderSteps(undefined)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.formSteps.addStep') }))

    expect(onChange).toHaveBeenLastCalledWith('/steps', [{ name: 'step1', title: { textKey: '' }, sections: [] }])
  })

  it('adds a step after the last one', async () => {
    const onChange = renderSteps(steps)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.formSteps.addStep') }))

    expect(onChange).toHaveBeenLastCalledWith('/steps', [
      ...steps,
      { name: 'step3', title: { textKey: '' }, sections: [] },
    ])
  })

  it('names a new step with the first free name, ignoring letter case', async () => {
    const existing = [{ name: 'Step1', title: { textKey: 'review.stepOne' }, sections: ['request'] }]
    const onChange = renderSteps(existing)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.formSteps.addStep') }))

    expect(onChange).toHaveBeenLastCalledWith('/steps', [
      ...existing,
      { name: 'step2', title: { textKey: '' }, sections: [] },
    ])
  })

  it('moves a step down and up by swapping it with its neighbour', async () => {
    const onChange = renderSteps(steps)

    await userEvent.click(stepButton(0, 'Move down'))
    expect(onChange).toHaveBeenLastCalledWith('/steps', [steps[1], steps[0]])

    await userEvent.click(stepButton(1, 'Move up'))
    expect(onChange).toHaveBeenLastCalledWith('/steps', [steps[1], steps[0]])
  })

  it('cannot move the first step up or the last step down', () => {
    renderSteps(steps)

    expect(stepButton(0, 'Move up')).toBeDisabled()
    expect(stepButton(1, 'Move down')).toBeDisabled()
    expect(stepButton(0, 'Move down')).toBeEnabled()
    expect(stepButton(1, 'Move up')).toBeEnabled()
  })

  it('lists only the named sections and gives the step the one picked', async () => {
    const onChange = renderSteps(steps)
    const row = screen.getByTestId('studio-field-/steps/0')

    const sections = within(row).getByRole('combobox', { name: text('shell.studio.field.form.steps.sections') })
    expect(sections).toHaveAccessibleDescription(platformEnglish['shell.studio.field.form.steps.sections.help'])
    await userEvent.click(sections)
    await waitFor(() => expect(optionTexts(shownDropdown()!)).toEqual(['request', 'decision']))
    await chooseOption('decision')

    expect(onChange).toHaveBeenLastCalledWith('/steps/0/sections', ['request', 'decision'])
  })

  it('removes one step by its place and removes the steps when the last one goes', async () => {
    const onChange = renderSteps(steps)

    await userEvent.click(stepButton(1, 'Delete step'))

    expect(onChange).toHaveBeenLastCalledWith('/steps/1', undefined)
  })

  it('removes /steps when the only step is removed', async () => {
    const onChange = renderSteps([steps[0]])

    await userEvent.click(stepButton(0, 'Delete step'))

    expect(onChange).toHaveBeenLastCalledWith('/steps', undefined)
  })

  it('shows the title texts of a step', () => {
    renderSteps(steps)

    const row = screen.getByTestId('studio-field-/steps/1')
    expect(
      within(row).getByRole('group', { name: text('shell.studio.field.form.steps.title') }),
    ).toHaveAccessibleDescription(platformEnglish['shell.studio.field.form.steps.title.help'])
    expect(within(row).getByRole('textbox', { name: languageName('en', 'en') })).toHaveValue('Decision')
  })

  it('leaves steps that are not a list to the JSON view', () => {
    renderSteps({ title: 'x' })

    expect(screen.getByTestId('studio-json-only')).toBeVisible()
    expect(screen.queryByRole('button', { name: text('shell.studio.formSteps.addStep') })).toBeNull()
  })
})
