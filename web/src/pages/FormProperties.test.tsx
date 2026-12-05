import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { setAt } from '../platform/jsonPatch'
import type { FieldMetadata } from '../platform/site'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { chooseOption } from '../test/antd'
import { FormProperties } from './FormProperties'
import { platformCatalog, text } from '../test/texts'

type Content = Record<string, unknown>

const english: Record<string, string> = platformEnglish

const helpOf = (path: string) => english[`shell.studio.field.form.${path}.help`]

/** Keeps the draft in state, like the editor does, and exposes it as JSON. */
function Harness({
  initial,
  selected,
  entityFields,
}: {
  initial: Content
  selected: string
  entityFields: FieldMetadata[]
}) {
  const [draft, setDraft] = useState(initial)
  const [announcement, setAnnouncement] = useState('')
  const [current, setCurrent] = useState<string | null>(selected)
  return (
    <>
      <FormProperties
        draft={draft}
        selected={current}
        entityFields={entityFields}
        onSelect={setCurrent}
        onAnnounce={setAnnouncement}
        onChange={(pointer, next) => setDraft((previous) => setAt(previous, pointer, next) as Content)}
      />
      <output data-testid="draft">{JSON.stringify(draft)}</output>
      <output data-testid="selected">{current}</output>
      <output data-testid="announcement">{announcement}</output>
    </>
  )
}

function renderHarness(initial: Content, selected: string, entityFields: FieldMetadata[] = []) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <Harness initial={initial} selected={selected} entityFields={entityFields} />
      </TextProvider>
    </ThemeModeProvider>,
  )
}

const stepped = {
  sections: [
    { name: 'a', fields: [] },
    { name: 'b', fields: [] },
  ],
  steps: [
    { title: { textKey: 'steps.one' }, sections: ['a', 'b'] },
    { title: { textKey: 'steps.two' }, sections: [] },
  ],
}

describe('FormProperties section', () => {
  it('moves the section to the step that the Step picker chooses', async () => {
    renderHarness(stepped, '/sections/0')

    expect(within(screen.getByTestId('studio-design-move-to-step')).getByTitle('steps.one')).toBeInTheDocument()
    const step = screen.getByRole('combobox', { name: text('shell.studio.field.form.sections.step') })
    expect(step).toHaveAccessibleDescription(english['shell.studio.field.form.sections.step.help'])
    await userEvent.click(step)
    await chooseOption('steps.two')

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.steps[0].sections).toEqual(['b'])
    expect(draft.steps[1].sections).toEqual(['a'])
    expect(draft.sections.map((section: { name: string }) => section.name)).toEqual(['b', 'a'])
    expect(screen.getByTestId('selected')).toHaveTextContent('/sections/1')
    expect(screen.getByTestId('announcement')).toHaveTextContent('Moved a to steps.two, position 1.')
  })

  it('names the name, the title and the visibility of a section by their labels and describes them by their help', () => {
    renderHarness(stepped, '/sections/0')

    expect(
      screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.name') }),
    ).toHaveAccessibleDescription(helpOf('sections.name'))
    expect(
      screen.getByRole('group', { name: text('shell.studio.field.form.sections.title') }),
    ).toHaveAccessibleDescription(helpOf('sections.title'))
    expect(
      screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.visibleWhen') }),
    ).toHaveAccessibleDescription(helpOf('sections.visibleWhen'))
  })

  it('has no Step picker on a form without steps', () => {
    renderHarness({ sections: [{ name: 'a', fields: [] }] }, '/sections/0')

    expect(screen.getByTestId('studio-design-section')).toBeInTheDocument()
    expect(screen.queryByTestId('studio-design-move-to-step')).toBeNull()
  })

  it('renames the section and the step entry that lists it in one edit', async () => {
    renderHarness(stepped, '/sections/0')

    const box = screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.name') })
    await userEvent.clear(box)
    await userEvent.type(box, 'first{Enter}')

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.sections[0].name).toBe('first')
    expect(draft.steps[0].sections).toEqual(['first', 'b'])
  })

  it('renames a section of a form without steps and adds no steps', async () => {
    renderHarness({ sections: [{ name: 'a', fields: [] }] }, '/sections/0')

    const box = screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.name') })
    await userEvent.clear(box)
    await userEvent.type(box, 'first{Enter}')

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.sections[0].name).toBe('first')
    expect(draft).not.toHaveProperty('steps')
  })

  it("refuses another section's name in different letter case and says why", async () => {
    renderHarness(stepped, '/sections/0')
    const before = screen.getByTestId('draft').textContent

    const box = screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.name') })
    await userEvent.clear(box)
    await userEvent.type(box, 'B{Enter}')

    expect(screen.getByTestId('draft').textContent).toBe(before)
    expect(screen.getByText(text('shell.studio.design.nameTaken'))).toBeInTheDocument()
    expect(box).toHaveAttribute('aria-invalid', 'true')
  })

  it('refuses an empty name and says why', async () => {
    renderHarness(stepped, '/sections/0')
    const before = screen.getByTestId('draft').textContent

    const box = screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.name') })
    await userEvent.clear(box)
    await userEvent.tab()

    expect(screen.getByTestId('draft').textContent).toBe(before)
    expect(screen.getByText(text('shell.studio.design.nameEmpty'))).toBeInTheDocument()
    expect(box).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('FormProperties removal', () => {
  it('removes a section from sections and from the step that lists it, and selects that step', async () => {
    renderHarness(stepped, '/sections/0')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.design.removeSection') }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.sections.map((section: { name: string }) => section.name)).toEqual(['b'])
    expect(draft.steps[0].sections).toEqual(['b'])
    expect(screen.getByTestId('selected')).toHaveTextContent('/steps/0')
    expect(screen.getByTestId('announcement')).toHaveTextContent('Removed a.')
  })

  it('removes a section of a form without steps and selects nothing', async () => {
    renderHarness({ sections: [{ name: 'a', fields: [] }] }, '/sections/0')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.design.removeSection') }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft).toEqual({ sections: [] })
    expect(screen.getByTestId('studio-design-hint')).toBeInTheDocument()
  })

  it('removes a step and keeps sections, then selects nothing', async () => {
    renderHarness(stepped, '/steps/0')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.design.removeStep') }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.sections).toEqual(stepped.sections)
    expect(draft.steps).toEqual([{ title: { textKey: 'steps.two' }, sections: [] }])
    expect(screen.getByTestId('studio-design-hint')).toBeInTheDocument()
    expect(screen.getByTestId('announcement')).toHaveTextContent('Removed steps.one.')
  })

  it('removes the last step and leaves the draft without steps', async () => {
    renderHarness({ sections: stepped.sections, steps: [stepped.steps[0]] }, '/steps/0')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.design.removeStep') }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft).not.toHaveProperty('steps')
    expect(draft.sections).toEqual(stepped.sections)
  })
})

describe('FormProperties field', () => {
  it('removes the field from its section, keeps the others in order and selects the section', async () => {
    renderHarness(
      { sections: [{ name: 'a', fields: [{ field: 'x' }] }, { fields: [{ field: 'p' }, { field: 'q' }] }] },
      '/sections/1/fields/0',
    )

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.design.removeField') }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.sections[1].fields).toEqual([{ field: 'q' }])
    expect(screen.getByTestId('selected')).toHaveTextContent('/sections/1')
    expect(screen.getByTestId('announcement')).toHaveTextContent('Removed p from Section 2.')
  })

  it('names the read-only checkbox and the conditions of a field by their labels and describes them by their help', () => {
    renderHarness({ sections: [{ name: 's', fields: [{ field: 'x' }] }] }, '/sections/0/fields/0')

    expect(
      screen.getByRole('checkbox', { name: text('shell.studio.field.form.sections.fields.readOnly') }),
    ).toHaveAccessibleDescription(helpOf('sections.fields.readOnly'))
    expect(
      screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.fields.visibleWhen') }),
    ).toHaveAccessibleDescription(helpOf('sections.fields.visibleWhen'))
    expect(
      screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.fields.requiredWhen') }),
    ).toHaveAccessibleDescription(helpOf('sections.fields.requiredWhen'))
    expect(
      screen.getByRole('textbox', { name: text('shell.studio.field.form.sections.fields.readOnlyWhen') }),
    ).toHaveAccessibleDescription(helpOf('sections.fields.readOnlyWhen'))
  })

  it('shows a read-only box the server locks checked and disabled, with the reason as its help', () => {
    const computed = { name: 'x', computed: true, sequence: false, creator: false, required: false } as FieldMetadata
    renderHarness({ sections: [{ name: 's', fields: [{ field: 'x' }] }] }, '/sections/0/fields/0', [computed])

    const box = screen.getByRole('checkbox', { name: text('shell.studio.field.form.sections.fields.readOnly') })
    expect(box).toBeChecked()
    expect(box).toBeDisabled()
    expect(box).toHaveAccessibleDescription(platformEnglish['shell.studio.design.readOnlyLocked'])
    expect(screen.getAllByText(platformEnglish['shell.studio.design.readOnlyLocked'])).toHaveLength(1)
  })

  it('writes the width of the field under width and removes it when the box is cleared', async () => {
    renderHarness({ sections: [{ name: 's', fields: [{ field: 'x' }] }] }, '/sections/0/fields/0')
    const width = screen.getByRole('spinbutton', { name: text('shell.studio.field.form.sections.fields.width') })
    expect(width).toHaveAccessibleDescription(english['shell.studio.field.form.sections.fields.width.help'])

    await userEvent.type(width, '8')
    expect(JSON.parse(screen.getByTestId('draft').textContent ?? '').sections[0].fields[0]).toEqual({
      field: 'x',
      width: 8,
    })

    await userEvent.clear(width)
    expect(JSON.parse(screen.getByTestId('draft').textContent ?? '').sections[0].fields[0]).toEqual({ field: 'x' })
  })

  it('removes a field with an empty name and announces its pointer', async () => {
    renderHarness({ sections: [{ title: { textKey: '' }, fields: [{ field: '' }] }] }, '/sections/0/fields/0')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.design.removeField') }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent ?? '')
    expect(draft.sections[0].fields).toEqual([])
    expect(screen.getByTestId('announcement')).toHaveTextContent('/sections/0/fields/0')
  })
})

describe('the texts of the form designer', () => {
  it.each([
    'sections.step',
    'sections.name',
    'sections.title',
    'sections.visibleWhen',
    'sections.fields.readOnly',
    'sections.fields.readOnlyWhen',
    'sections.fields.requiredWhen',
    'sections.fields.visibleWhen',
    'sections.fields.width',
    'steps.title',
    'steps.sections',
  ])('has a label and a help for %s in English and Vietnamese', (path) => {
    for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
      expect(catalogue[`shell.studio.field.form.${path}`]).toBeTruthy()
      expect(catalogue[`shell.studio.field.form.${path}.help`]).toBeTruthy()
    }
  })
})
