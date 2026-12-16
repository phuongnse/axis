import { ConfigProvider } from 'antd'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { buttonVariant } from '../test/antd'
import { AxisButton } from './AxisButton'
import { designTokensFor } from './designTokens'
import { HeadingAction } from './HeadingAction'
import { PartBoundary, SectionPart, SectionParts } from './SectionParts'
import { TextProvider } from './TextProvider'
import { platformCatalog, text } from '../test/texts'
import { ThemeModeProvider } from './theme'

const site = {
  'test.refresh': 'Renew',
}
const catalogs = [{ texts: site, fallbackTexts: site }, platformCatalog]

function renderSections(sections: React.ReactNode) {
  return render(
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          <SectionParts>{sections}</SectionParts>
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
}

describe('SectionPart', () => {
  it('finds a section by its title and shows its line and its fields', () => {
    renderSections(
      <SectionPart testName="basics" heading={{ title: 'Basics', line: 'What it is called.' }}>
        <span>Contents</span>
      </SectionPart>,
    )

    const section = screen.getByRole('region', { name: 'Basics' })
    expect(section).toBe(screen.getByTestId('studio-section-basics'))
    expect(within(section).getByRole('heading', { name: 'Basics', level: 2 })).toBeVisible()
    expect(within(section).getByRole('heading', { name: 'Basics' })).toHaveStyle({ fontSize: '16px' })
    expect(within(section).getByText('What it is called.')).toBeVisible()
    expect(within(section).getByText('Contents')).toBeVisible()
  })

  it('draws no line node for an empty line, so the heading block holds its title alone', () => {
    renderSections(
      <SectionPart testName="live" heading={{ title: 'Online', line: '' }}>
        <span>Contents</span>
      </SectionPart>,
    )

    const section = screen.getByRole('region', { name: 'Online' })
    expect(section).toBe(screen.getByTestId('studio-section-live'))
    const title = within(section).getByRole('heading', { name: 'Online' })
    expect(title).toBeVisible()
    expect(title.parentElement!.childElementCount).toBe(1)
    expect(section).toHaveTextContent(/^OnlineContents$/)
  })

  it('draws a section with no heading as its fields alone', () => {
    renderSections(
      <SectionPart testName="rest">
        <span>Contents</span>
      </SectionPart>,
    )

    expect(screen.getByTestId('studio-section-rest')).toHaveTextContent('Contents')
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('draws its message after the heading and before its content', () => {
    renderSections(
      <SectionPart
        testName="notes"
        heading={{ title: 'Notes', line: '' }}
        message={<span data-testid="part-message">Not saved</span>}
      >
        <span data-testid="part-content">Contents</span>
      </SectionPart>,
    )

    const heading = screen.getByRole('heading', { name: 'Notes' })
    const message = screen.getByTestId('part-message')
    const content = screen.getByTestId('part-content')
    expect(heading.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(message.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(message.parentElement).toHaveStyle({ gap: `${designTokensFor('light').spacing.sm}px` })
    expect(message.parentElement).toHaveStyle({ marginBottom: `${designTokensFor('light').spacing.md}px` })
  })

  it('draws its message first in its body when it has no heading', () => {
    renderSections(
      <SectionPart testName="rest" message={<span data-testid="part-message">Not saved</span>}>
        <span data-testid="part-content">Contents</span>
      </SectionPart>,
    )

    const message = screen.getByTestId('part-message')
    expect(
      message.compareDocumentPosition(screen.getByTestId('part-content')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByTestId('studio-section-rest').firstElementChild).toBe(message.parentElement)
  })

  it('adds nothing between the heading and its content when it has no message or an empty one', () => {
    renderSections(
      <>
        <SectionPart testName="none" heading={{ title: 'Nothing', line: '' }}>
          <span data-testid="content-none">Contents</span>
        </SectionPart>
        <SectionPart testName="false" heading={{ title: 'False', line: '' }} message={false}>
          <span data-testid="content-false">Contents</span>
        </SectionPart>
        <SectionPart
          testName="empty"
          heading={{ title: 'Vacant', line: '' }}
          message={
            <>
              {false}
              {null}
            </>
          }
        >
          <span data-testid="content-empty">Contents</span>
        </SectionPart>
      </>,
    )

    for (const name of ['none', 'false', 'empty']) {
      const content = screen.getByTestId(`content-${name}`)
      expect(content.previousElementSibling?.tagName).toBe('DIV')
      expect(content.previousElementSibling?.querySelector('h2')).not.toBeNull()
    }
  })

  it('gives a part the test id it names in place of the section test id', () => {
    renderSections(
      <SectionPart testId="console-tenant" heading={{ title: 'Workspace', line: '' }}>
        <span>Contents</span>
      </SectionPart>,
    )

    const section = screen.getByRole('region', { name: 'Workspace' })
    expect(section).toBe(screen.getByTestId('console-tenant'))
    expect(screen.queryByTestId('studio-section-console-tenant')).toBeNull()
  })

  it('shows its action beside the heading', () => {
    renderSections(
      <SectionPart
        testName="items"
        heading={{ title: 'Items', line: 'The list.' }}
        action={<button type="button">Insert</button>}
      >
        <span>Contents</span>
      </SectionPart>,
    )

    expect(within(screen.getByRole('region', { name: 'Items' })).getByRole('button', { name: 'Insert' })).toBeVisible()
  })

  it('draws each title-row action in its own role, a secondary Add with its border and a tool subtle', () => {
    const { colour } = designTokensFor('light')
    renderSections(
      <SectionPart
        testName="rows"
        heading={{ title: 'Rows', line: '' }}
        action={
          <>
            <AxisButton role="secondary">Insert field</AxisButton>
            <AxisButton role="main">Import</AxisButton>
            <AxisButton role="secondary" destructive>
              Wipe
            </AxisButton>
            <AxisButton role="subtle" icon={<span />} nameKey="test.refresh" />
          </>
        }
      >
        <span>Contents</span>
      </SectionPart>,
    )

    const section = screen.getByRole('region', { name: 'Rows' })
    expect(buttonVariant(within(section).getByRole('button', { name: 'Insert field' }))).toBe('outlined')
    expect(within(section).getByRole('button', { name: 'Import' })).toHaveStyle({
      color: colour.primaryText,
      borderColor: colour.primaryText,
    })
    expect(buttonVariant(within(section).getByRole('button', { name: 'Wipe' }))).toBe('outlined')
    expect(within(section).getByRole('button', { name: 'Wipe' })).toHaveStyle({
      color: colour.dangerText,
      borderColor: colour.dangerText,
    })
    const refresh = within(section).getByRole('button', { name: 'Renew' })
    expect(buttonVariant(refresh)).toBe('text')
    expect(refresh.style.borderColor).toBe('')
  })

  it('draws nothing in the heading when it has no action', () => {
    renderSections(
      <SectionPart testName="plain" heading={{ title: 'Plain', line: '' }} action={null}>
        <span>Contents</span>
      </SectionPart>,
    )

    const heading = screen.getByRole('heading', { name: 'Plain' })
    // Only the heading's own block and the empty slot that a HeadingAction would draw into.
    const row = heading.parentElement!.parentElement!
    expect(row.querySelectorAll('button')).toHaveLength(0)
    expect(row.lastElementChild).toBeEmptyDOMElement()
  })

  it('draws heading tags beside the h2, outside it, so the region is named by the title alone', () => {
    renderSections(
      <SectionPart
        testName="packages"
        heading={{ title: 'Ledger', line: 'What the ledger holds.', tags: <span data-testid="part-tag">On</span> }}
      >
        <span>Contents</span>
      </SectionPart>,
    )

    const section = screen.getByRole('region', { name: 'Ledger' })
    const heading = within(section).getByRole('heading', { name: 'Ledger', level: 2 })
    const tag = within(section).getByTestId('part-tag')
    expect(heading.contains(tag)).toBe(false)
    expect(heading.nextElementSibling).toBe(tag)
  })

  it('keeps the heading row spacing-lg apart, with the heading block shrinking and the action slot keeping its width', () => {
    const { spacing } = designTokensFor('light')
    renderSections(
      <SectionPart
        testName="rowed"
        heading={{ title: 'Rowed', line: '' }}
        action={<button type="button">Insert</button>}
      >
        <span>Contents</span>
      </SectionPart>,
    )

    const row = screen.getByRole('region', { name: 'Rowed' }).firstElementChild!
    expect(row).toHaveStyle({ gap: `${spacing.lg}px` })
    expect(row.firstElementChild).toHaveStyle({ minWidth: '0px' })
    expect(row.lastElementChild).toHaveStyle({ flexShrink: '0' })
  })

  it('keeps the same heading row spacing and widths with no action, the empty slot keeping its width', () => {
    const { spacing } = designTokensFor('light')
    renderSections(
      <SectionPart testName="bare" heading={{ title: 'Bare', line: '' }}>
        <span>Contents</span>
      </SectionPart>,
    )

    const row = screen.getByRole('region', { name: 'Bare' }).firstElementChild!
    expect(row).toHaveStyle({ gap: `${spacing.lg}px` })
    expect(row.firstElementChild).toHaveStyle({ minWidth: '0px' })
    expect(row.lastElementChild).toHaveStyle({ flexShrink: '0' })
  })

  it('gives a folding part a heading block that shrinks too, as the left child of its row', () => {
    renderSections(
      <SectionPart
        testName="folding"
        heading={{ title: 'Folding', line: '' }}
        fold={{ open: true, onToggle: () => {}, title: 'Folding' }}
      >
        <span>Contents</span>
      </SectionPart>,
    )

    const section = screen.getByRole('region', { name: 'Folding' })
    const row = section.firstElementChild!
    expect(row.firstElementChild).toHaveStyle({ minWidth: '0px' })
    expect(within(section).getByRole('heading', { name: 'Folding' }).parentElement).toHaveStyle({ minWidth: '0px' })
  })

  it('folds when given a fold: a button after the heading opens a body that is drawn only while open', async () => {
    function Folding() {
      const [open, setOpen] = useState(false)
      return (
        <SectionPart
          testName="totals"
          heading={{ title: 'Totals', line: '' }}
          fold={{ open, onToggle: () => setOpen(!open), title: 'Totals' }}
        >
          <span>Contents</span>
        </SectionPart>
      )
    }
    renderSections(<Folding />)

    const section = screen.getByRole('region', { name: 'Totals' })
    const show = within(section).getByRole('button', { name: text('shell.section.show', { title: 'Totals' }) })
    expect(show).toHaveAttribute('aria-expanded', 'false')
    expect(within(section).queryByText('Contents')).not.toBeInTheDocument()
    expect(within(section).getByRole('heading', { name: 'Totals' }).compareDocumentPosition(show)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )

    await userEvent.click(show)

    const hide = within(section).getByRole('button', { name: text('shell.section.hide', { title: 'Totals' }) })
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    expect(section.querySelector(`#${hide.getAttribute('aria-controls')}`)).toContainElement(
      within(section).getByText('Contents'),
    )

    await userEvent.click(hide)

    expect(within(section).queryByText('Contents')).not.toBeInTheDocument()
  })

  describe('fold', () => {
    function Folding({ summary, action }: { summary?: string; action?: React.ReactNode }) {
      const [open, setOpen] = useState(false)
      return (
        <SectionPart
          testName="reach"
          heading={{ title: 'Reach', line: '' }}
          fold={{ open, onToggle: () => setOpen(!open), title: 'Reach', summary }}
          action={action}
        >
          <span>Contents</span>
        </SectionPart>
      )
    }

    it('draws the fold button at the end of the heading row, after the action', () => {
      renderSections(<Folding action={<button type="button">Insert</button>} />)

      const section = screen.getByRole('region', { name: 'Reach' })
      const insert = within(section).getByRole('button', { name: 'Insert' })
      const show = within(section).getByRole('button', { name: text('shell.section.show', { title: 'Reach' }) })
      expect(section.firstElementChild).toContainElement(show)
      expect(insert.compareDocumentPosition(show)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(within(section).getByRole('heading', { name: 'Reach' }).compareDocumentPosition(insert)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    })

    it('toggles the body when the heading row is clicked, and not when its action is', async () => {
      const onInsert = vi.fn()
      renderSections(
        <Folding
          action={
            <button type="button" onClick={onInsert}>
              Insert
            </button>
          }
        />,
      )
      const section = screen.getByRole('region', { name: 'Reach' })
      expect(within(section).queryByText('Contents')).not.toBeInTheDocument()

      await userEvent.click(within(section).getByRole('heading', { name: 'Reach' }))
      expect(within(section).getByText('Contents')).toBeVisible()

      await userEvent.click(within(section).getByRole('button', { name: 'Insert' }))
      expect(onInsert).toHaveBeenCalledTimes(1)
      expect(within(section).getByText('Contents')).toBeVisible()

      await userEvent.click(within(section).getByRole('heading', { name: 'Reach' }))
      expect(within(section).queryByText('Contents')).not.toBeInTheDocument()
    })

    it('toggles once when the fold button itself is clicked', async () => {
      renderSections(<Folding />)
      const section = screen.getByRole('region', { name: 'Reach' })

      await userEvent.click(
        within(section).getByRole('button', { name: text('shell.section.show', { title: 'Reach' }) }),
      )

      expect(within(section).getByText('Contents')).toBeVisible()
    })

    it('shows "· summary" beside the heading, outside it, only while folded', async () => {
      renderSections(<Folding summary="Off" />)
      const section = screen.getByRole('region', { name: 'Reach' })
      const heading = within(section).getByRole('heading', { name: 'Reach' })

      const summary = within(section).getByText('· Off')
      expect(heading.contains(summary)).toBe(false)
      expect(summary).toHaveStyle({ color: designTokensFor('light').colour.textMuted })
      expect(heading.nextElementSibling).toBe(summary)

      await userEvent.click(heading)

      expect(within(section).queryByText('· Off')).not.toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Reach' })).toBe(section)
    })

    it('leaves no gap under a closed heading row, and spacing-sm under an open one', async () => {
      const { spacing } = designTokensFor('light')
      renderSections(<Folding />)
      const section = screen.getByRole('region', { name: 'Reach' })

      expect(section.firstElementChild).toHaveStyle({ marginBottom: '0px' })

      await userEvent.click(within(section).getByRole('heading', { name: 'Reach' }))

      expect(section.firstElementChild).toHaveStyle({ marginBottom: `${spacing.sm}px` })
    })

    it('keeps the fold button on in a read-only page', async () => {
      render(
        <ThemeModeProvider initialMode="light">
          <TextProvider catalogs={catalogs} development={false}>
            <ConfigProvider componentDisabled>
              <Folding />
            </ConfigProvider>
          </TextProvider>
        </ThemeModeProvider>,
      )
      const section = screen.getByRole('region', { name: 'Reach' })
      const show = within(section).getByRole('button', { name: text('shell.section.show', { title: 'Reach' }) })

      expect(show).toBeEnabled()
      await userEvent.click(show)

      expect(within(section).getByText('Contents')).toBeVisible()
    })

    it('rejects a fold with no heading', () => {
      renderSections(
        // @ts-expect-error A fold needs a heading.
        <SectionPart testName="x" fold={{ open: true, onToggle: () => {}, title: 'X' }} />,
      )

      expect(screen.getByTestId('studio-section-x')).toBeInTheDocument()
    })

    it('rejects a heading with no line', () => {
      renderSections(
        // @ts-expect-error A heading needs its line, even an empty one.
        <SectionPart testName="x" heading={{ title: 'X' }} />,
      )

      expect(screen.getByTestId('studio-section-x')).toBeInTheDocument()
    })
  })

  describe('HeadingAction', () => {
    it("draws a nested widget's button in the heading row and not in the body", async () => {
      renderSections(
        <SectionPart testName="items" heading={{ title: 'Items', line: 'The list.' }}>
          <span>Contents</span>
          <HeadingAction>
            <AxisButton role="secondary">Add item</AxisButton>
          </HeadingAction>
        </SectionPart>,
      )

      const section = screen.getByRole('region', { name: 'Items' })
      const add = await within(section).findByRole('button', { name: 'Add item' })
      const row = section.firstElementChild as HTMLElement
      expect(row).toContainElement(add)
      expect(row).toContainElement(within(section).getByRole('heading', { name: 'Items' }))
      expect(within(section).getByText('Contents')).toBeVisible()
    })

    it('draws nothing inside a PartBoundary within the part', async () => {
      renderSections(
        <SectionPart testName="items" heading={{ title: 'Items', line: '' }}>
          <PartBoundary>
            <HeadingAction>
              <AxisButton role="secondary">Add item</AxisButton>
            </HeadingAction>
          </PartBoundary>
          <HeadingAction>
            <AxisButton role="secondary">Add other</AxisButton>
          </HeadingAction>
        </SectionPart>,
      )

      const section = screen.getByRole('region', { name: 'Items' })
      // The second button shows once the slot is set, so the first has had its chance to draw.
      await within(section).findByRole('button', { name: 'Add other' })
      expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull()
    })

    it("keeps the part's own action and draws nothing for a nested widget", async () => {
      renderSections(
        <SectionPart
          testName="items"
          heading={{ title: 'Items', line: '' }}
          action={<AxisButton role="secondary">Own action</AxisButton>}
        >
          <HeadingAction>
            <AxisButton role="secondary">Add item</AxisButton>
          </HeadingAction>
        </SectionPart>,
      )

      const section = screen.getByRole('region', { name: 'Items' })
      expect(await within(section).findByRole('button', { name: 'Own action' })).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull()
    })

    it('draws nothing in a part with no heading', () => {
      renderSections(
        <SectionPart testName="rest">
          <HeadingAction>
            <AxisButton role="secondary">Add item</AxisButton>
          </HeadingAction>
        </SectionPart>,
      )

      expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull()
    })
  })

  it('puts a borderSubtle rule before every part but the first', () => {
    renderSections(
      ['one', 'two', 'three'].map((name) => (
        <SectionPart key={name} testName={name} heading={{ title: name, line: '' }}>
          <span>Contents</span>
        </SectionPart>
      )),
    )

    const rule = { borderTop: `1px solid ${designTokensFor('light').colour.borderSubtle}` }
    const rules = screen.getAllByRole('separator')
    expect(rules).toHaveLength(2)
    expect(screen.getByTestId('studio-section-one').previousElementSibling).toBeNull()
    expect(screen.getByTestId('studio-section-two').previousElementSibling).toBe(rules[0])
    expect(screen.getByTestId('studio-section-three').previousElementSibling).toBe(rules[1])
    expect(rules[0]).toHaveStyle(rule)
    expect(rules[1]).toHaveStyle(rule)
  })

  it('gives the rule no side margin with no ContentInsetContext, so it stays inside its boundary', () => {
    renderSections(
      ['one', 'two'].map((name) => (
        <SectionPart key={name} testName={name} heading={{ title: name, line: '' }}>
          <span>Contents</span>
        </SectionPart>
      )),
    )

    const rule = screen.getByRole('separator')
    expect(rule.style.marginLeft).toBe('')
    expect(rule.style.marginRight).toBe('')
  })

  it('draws no extra rule for a component child that renders nothing, in the middle or at the end', () => {
    const Hidden = () => null
    const part = (name: string) => (
      <SectionPart key={name} testName={name} heading={{ title: name, line: '' }}>
        <span>Contents</span>
      </SectionPart>
    )
    const { unmount } = renderSections([part('one'), <Hidden key="hidden" />, part('two')])

    expect(screen.getAllByRole('separator')).toHaveLength(1)
    expect(screen.getByTestId('studio-section-two').previousElementSibling).toBe(screen.getByRole('separator'))
    unmount()

    renderSections([part('one'), part('two'), <Hidden key="hidden" />])

    expect(screen.getAllByRole('separator')).toHaveLength(1)
    expect(screen.getByTestId('studio-section-two').previousElementSibling).toBe(screen.getByRole('separator'))
  })

  it('draws exactly one rule above the first part of a column that follows another part', () => {
    renderSections([
      <SectionPart key="one" testName="one" heading={{ title: 'one', line: '' }}>
        <span>Contents</span>
      </SectionPart>,
      <SectionParts key="nested">
        <SectionPart testName="two" heading={{ title: 'two', line: '' }}>
          <span>Contents</span>
        </SectionPart>
      </SectionParts>,
    ])

    expect(screen.getAllByRole('separator')).toHaveLength(1)
    expect(screen.getByTestId('studio-section-two').previousElementSibling).toBe(screen.getByRole('separator'))
  })

  it('draws no rule for a part nested in the body of another part', () => {
    renderSections([
      <SectionPart key="one" testName="one" heading={{ title: 'one', line: '' }}>
        <SectionParts>
          <SectionPart testName="inner" heading={{ title: 'inner', line: '' }}>
            <span>Contents</span>
          </SectionPart>
        </SectionParts>
      </SectionPart>,
    ])

    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('draws no rule for a single part', () => {
    renderSections(
      <SectionPart testName="only" heading={{ title: 'Only', line: '' }}>
        <span>Contents</span>
      </SectionPart>,
    )

    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('draws no rule for a part that a condition leaves out', () => {
    renderSections([
      false,
      <SectionPart key="one" testName="one">
        <span>Contents</span>
      </SectionPart>,
      null,
    ])

    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('draws a part with no background, border, radius or padding', () => {
    renderSections([
      <SectionPart key="named" testName="named" heading={{ title: 'Named', line: '' }}>
        <span>Contents</span>
      </SectionPart>,
      <SectionPart key="unnamed" testName="unnamed">
        <span>Contents</span>
      </SectionPart>,
    ])

    for (const name of ['named', 'unnamed']) {
      const part = screen.getByTestId(`studio-section-${name}`)
      for (const property of ['background', 'border', 'border-radius', 'padding']) {
        expect(part.style.getPropertyValue(property)).toBe('')
      }
    }
  })
})
