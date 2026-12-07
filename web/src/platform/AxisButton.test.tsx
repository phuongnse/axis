import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PlusOutlined } from '@ant-design/icons'
import { ConfigProvider, theme } from 'antd'
import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AxisActionRow, AxisButton, AxisButtonGroup, AxisSplitButton, TitleRowActions } from './AxisButton'
import { antThemeFor, textButtonClass } from './antTheme'
import { buttonRoles } from './buttonRoles'
import { designTokensFor } from './designTokens'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import type { ThemeMode } from './themeMode'
import { buttonColor, buttonVariant, compactGroupOf, flexWraps, isDangerItem } from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { expectNothingHappened } from '../test/nothingHappened'
import { platformCatalog, text } from '../test/texts'

const texts = {
  'test.add': 'Add a row',
  'test.added': 'Included',
  'test.validate': 'Check draft',
  'test.preview': 'Peek',
  'test.runTests': 'Try checks',
  'test.discard': 'Drop changes',
  'test.decision': 'Verdict',
}
const catalogs = [{ texts, fallbackTexts: texts }, platformCatalog]

afterEach(() => {
  vi.useRealTimers()
})

function renderIn(mode: ThemeMode, ui: React.ReactNode) {
  return render(
    <ThemeModeProvider initialMode={mode}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          {ui}
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
}

describe('the icon-only button', () => {
  it('has its accessible name and shows it as a tooltip on keyboard focus', async () => {
    renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />)

    expect(screen.getByRole('button', { name: 'Add a row' })).toBeInTheDocument()
    await userEvent.tab()

    expect(screen.getByRole('button', { name: 'Add a row' })).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add a row')
  })

  it('shows its tooltip again after Enter, when focus leaves and returns by Tab', async () => {
    renderIn(
      'light',
      <>
        <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />
        <AxisButton role="subtle">Afterwards</AxisButton>
      </>,
    )
    const button = screen.getByRole('button', { name: 'Add a row' })
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')

    await userEvent.tab()
    expect(button).not.toHaveFocus()
    await userEvent.tab({ shift: true })

    expect(button).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add a row')
  })

  it('shows its tooltip on hover', async () => {
    renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />)

    await userEvent.hover(screen.getByRole('button', { name: 'Add a row' }))

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add a row')
  })

  it('shows its tooltip on hover when disabled, which takes no focus', async () => {
    renderIn('light', <AxisButton role="subtle" disabled icon={<PlusOutlined />} nameKey="test.add" />)

    await userEvent.hover(screen.getByRole('button', { name: 'Add a row' }))

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add a row')
  })

  describe('with antd styles', () => {
    withAntdStyles()

    it('closes its tooltip on click and keeps it closed while the pointer stays on it', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />)
      const button = screen.getByRole('button', { name: 'Add a row' })
      await user.hover(button)
      await screen.findByRole('tooltip')

      await user.click(button)

      await expectNothingHappened(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
    })
  })

  it('opens no tooltip on focus that a script gives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />)

    act(() => screen.getByRole('button', { name: 'Add a row' }).focus())

    await expectNothingHappened(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('shows its tooltip again when the pointer leaves after a click and comes back', async () => {
    renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />)
    const button = screen.getByRole('button', { name: 'Add a row' })
    await userEvent.click(button)

    await userEvent.unhover(button)
    await userEvent.hover(button)

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add a row')
  })

  it('says its done text in the tooltip right after a pointer click, and keeps its name', async () => {
    function Copy() {
      const [done, setDone] = useState(false)
      return (
        <AxisButton
          role="subtle"
          icon={<PlusOutlined />}
          nameKey="test.add"
          doneKey={done ? 'test.added' : undefined}
          onClick={() => setDone(true)}
        />
      )
    }
    renderIn('light', <Copy />)
    const button = screen.getByRole('button', { name: 'Add a row' })
    await userEvent.hover(button)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add a row')

    await userEvent.click(button)

    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Included'))
    expect(screen.getByRole('button', { name: 'Add a row' })).toBeInTheDocument()
  })

  it('appends its suffix to the accessible name but shows the name alone as a tooltip', async () => {
    renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" nameSuffix="Category 2" />)

    await userEvent.tab()

    expect(screen.getByRole('button', { name: 'Add a row Category 2' })).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/^Add a row$/)
  })

  it('draws a plain icon borderless and a joined icon as a bordered default button', () => {
    renderIn(
      'light',
      <>
        <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />
        <AxisButton role="subtle" joined icon={<PlusOutlined />} nameKey="test.add" />
      </>,
    )

    const [plain, joined] = screen.getAllByRole('button', { name: 'Add a row' })
    expect(buttonVariant(plain)).toBe('text')
    expect(buttonColor(joined)).toBe('default')
    expect(buttonVariant(joined)).toBe('outlined')
  })

  it('draws a destructive icon in dangerText', () => {
    renderIn('dark', <AxisButton role="subtle" destructive icon={<PlusOutlined />} nameKey="test.add" />)

    expect(screen.getByRole('button', { name: 'Add a row' })).toHaveStyle({
      color: designTokensFor('dark').colour.dangerText,
    })
  })
})

describe.each(['light', 'dark'] as const)('the roles of the button in %s mode', (mode) => {
  const { colour } = designTokensFor(mode)
  const tint = theme.getDesignToken(antThemeFor(mode)).controlItemBgActive

  function renderRoles() {
    renderIn(
      mode,
      <>
        <AxisButton role="finish">Finish</AxisButton>
        <AxisButton role="main">Main</AxisButton>
        <AxisButton role="secondary">Secondary</AxisButton>
        <AxisButton role="subtle">Subtle</AxisButton>
        <AxisButton role="finish" destructive>
          Finish destructive
        </AxisButton>
        <AxisButton role="main" destructive>
          Main destructive
        </AxisButton>
        <AxisButton role="secondary" destructive>
          Secondary destructive
        </AxisButton>
        <AxisButton role="subtle" destructive>
          Subtle destructive
        </AxisButton>
      </>,
    )
  }

  it('draws main in primaryText with a border in primaryText', () => {
    renderRoles()

    const main = screen.getByRole('button', { name: 'Main' })
    expect(buttonVariant(main)).toBe('outlined')
    expect(main).toHaveStyle({ color: colour.primaryText, borderColor: colour.primaryText })
  })

  it('draws finish as solid primary, secondary as the default outline and subtle as borderless text', () => {
    renderRoles()

    const finish = screen.getByRole('button', { name: 'Finish' })
    expect(buttonColor(finish)).toBe('primary')
    expect(buttonVariant(finish)).toBe('solid')
    expect(finish.style.background).toBe('')
    const secondary = screen.getByRole('button', { name: 'Secondary' })
    expect(buttonColor(secondary)).toBe('default')
    expect(buttonVariant(secondary)).toBe('outlined')
    expect(secondary.style.color).toBe('')
    const subtle = screen.getByRole('button', { name: 'Subtle' })
    expect(buttonVariant(subtle)).toBe('text')
    expect(subtle.style.color).toBe('')
    expect(subtle.style.borderColor).toBe('')
  })

  it('draws a main or secondary button in the destructive tone in dangerText with a border in dangerText', () => {
    renderRoles()

    for (const name of ['Main destructive', 'Secondary destructive']) {
      const button = screen.getByRole('button', { name })
      expect(buttonVariant(button)).toBe('outlined')
      expect(button).toHaveStyle({ color: colour.dangerText, borderColor: colour.dangerText })
    }
  })

  it('draws a subtle button in the destructive tone as borderless text in dangerText', () => {
    renderRoles()

    const button = screen.getByRole('button', { name: 'Subtle destructive' })
    expect(buttonVariant(button)).toBe('text')
    expect(button).toHaveStyle({ color: colour.dangerText })
    expect(button.style.borderColor).toBe('')
  })

  it('draws a finish button in the destructive tone as a solid danger fill with white text', () => {
    renderRoles()

    const button = screen.getByRole('button', { name: 'Finish destructive' })
    expect(buttonVariant(button)).toBe('solid')
    expect(button).toHaveStyle({
      background: colour.danger,
      borderColor: colour.danger,
      color: colour.onPrimary,
    })
    expect(colour.onPrimary).toBe('#ffffff')
  })

  it('keeps no inline colour on a disabled button in the destructive tone', () => {
    renderIn(
      mode,
      <>
        <AxisButton role="finish" destructive disabled>
          Finish
        </AxisButton>
        <AxisButton role="secondary" destructive disabled>
          Secondary
        </AxisButton>
      </>,
    )

    expect(screen.getByRole('button', { name: 'Finish' }).style.background).toBe('')
    expect(screen.getByRole('button', { name: 'Secondary' }).style.color).toBe('')
  })

  it('does not set the role on the DOM', () => {
    renderRoles()

    expect(screen.getByRole('button', { name: 'Main' })).not.toHaveAttribute('role')
  })

  describe('with selected', () => {
    it('draws a subtle button on the selected tint in primaryText with one aria-pressed', () => {
      renderIn(
        mode,
        <AxisButton role="subtle" selected>
          Tile
        </AxisButton>,
      )

      const button = screen.getByRole('button', { name: 'Tile' })
      expect(button).toHaveStyle({ background: tint, color: colour.primaryText })
      expect(button).toHaveAttribute('aria-pressed', 'true')
      expect(button).not.toHaveAttribute('aria-current')
    })

    it('draws a subtle button that is not selected with no tint and aria-pressed false', () => {
      renderIn(
        mode,
        <AxisButton role="subtle" selected={false}>
          Tile
        </AxisButton>,
      )

      const button = screen.getByRole('button', { name: 'Tile' })
      expect(button).toHaveAttribute('aria-pressed', 'false')
      expect(button.style.background).toBe('')
      expect(button.style.color).toBe('')
    })

    it('sets aria-current for a page or a step, and no aria-pressed', () => {
      renderIn(
        mode,
        <>
          <AxisButton role="subtle" selected="page">
            Home page
          </AxisButton>
          <AxisButton role="subtle" selected="step">
            Second step
          </AxisButton>
        </>,
      )

      const page = screen.getByRole('button', { name: 'Home page' })
      expect(page).toHaveAttribute('aria-current', 'page')
      expect(page).not.toHaveAttribute('aria-pressed')
      expect(page).toHaveStyle({ background: tint, color: colour.primaryText })
      expect(screen.getByRole('button', { name: 'Second step' })).toHaveAttribute('aria-current', 'step')
    })

    it('drops the attributes the caller passes, so there is exactly one', () => {
      renderIn(
        mode,
        <>
          <AxisButton role="subtle" selected="page" aria-current="true" aria-pressed>
            Home page
          </AxisButton>
          <AxisButton role="subtle" selected aria-current="true" aria-pressed="false">
            Chosen
          </AxisButton>
        </>,
      )

      const page = screen.getByRole('button', { name: 'Home page' })
      expect(page).toHaveAttribute('aria-current', 'page')
      expect(page).not.toHaveAttribute('aria-pressed')
      const chosen = screen.getByRole('button', { name: 'Chosen' })
      expect(chosen).toHaveAttribute('aria-pressed', 'true')
      expect(chosen).not.toHaveAttribute('aria-current')
    })

    it('keeps the attributes of the caller without selected', () => {
      renderIn(
        mode,
        <AxisButton role="subtle" aria-pressed>
          Tile
        </AxisButton>,
      )

      expect(screen.getByRole('button', { name: 'Tile' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('draws an icon-only subtle button on the selected tint with its one attribute', () => {
      renderIn(
        mode,
        <AxisButton role="subtle" selected aria-current="true" icon={<PlusOutlined />} nameKey="test.add" />,
      )

      const button = screen.getByRole('button', { name: 'Add a row' })
      expect(button).toHaveStyle({ background: tint, color: colour.primaryText })
      expect(button).toHaveAttribute('aria-pressed', 'true')
      expect(button).not.toHaveAttribute('aria-current')
    })
  })
})

describe('the roles of the button in the docs', () => {
  it('are the roles AxisButton defines', () => {
    // Vitest runs from the web folder, as `npm test --prefix web` does.
    const doc = readFileSync(join(process.cwd(), '..', 'docs/reference/actions-and-controls.md'), 'utf8')
    const start = doc.indexOf('## Buttons')
    const end = doc.indexOf('\n## ', start + 1)
    const documented = doc
      .slice(start, end === -1 ? undefined : end)
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .slice(2)
      .map((line) => line.split('|')[1].trim().toLowerCase())

    expect(documented).toEqual([...buttonRoles])
  })
})

describe('the text button with a caret', () => {
  it('ends in an aria-hidden down caret and keeps its name', () => {
    renderIn(
      'light',
      <AxisButton role="subtle" caret>
        Profile
      </AxisButton>,
    )

    const button = screen.getByRole('button', { name: 'Profile' })
    expect(button.lastElementChild).toHaveClass('anticon-down')
    expect(button.lastElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(buttonVariant(button)).toBe('text')
    expect(button).not.toHaveAttribute('caret')
  })
})

describe.each(['light', 'dark'] as const)('the roles of the button inside an action row in %s mode', (mode) => {
  const { colour } = designTokensFor(mode)

  function renderRow() {
    renderIn(
      mode,
      <AxisActionRow>
        <AxisButton role="finish">Finish</AxisButton>
        <AxisButton role="main">Main</AxisButton>
        <AxisButton role="secondary">Secondary</AxisButton>
        <AxisButton role="secondary" destructive>
          Destructive
        </AxisButton>
      </AxisActionRow>,
    )
  }

  it('keeps finish solid and draws secondary and destructive as text buttons', () => {
    renderRow()

    expect(buttonVariant(screen.getByRole('button', { name: 'Finish' }))).toBe('solid')
    for (const name of ['Secondary', 'Destructive']) {
      const button = screen.getByRole('button', { name })
      expect(buttonVariant(button)).toBe('text')
      expect(button.style.borderColor).toBe('')
    }
  })

  it('keeps main outlined with its border in primaryText beside a finish button', () => {
    renderRow()

    const main = screen.getByRole('button', { name: 'Main' })
    expect(buttonVariant(main)).toBe('outlined')
    expect(main).toHaveStyle({ color: colour.primaryText, borderColor: colour.primaryText })
  })

  it('draws main in primaryText, destructive in dangerText and secondary in the default colour', () => {
    renderRow()

    expect(screen.getByRole('button', { name: 'Main' })).toHaveStyle({ color: colour.primaryText })
    expect(screen.getByRole('button', { name: 'Destructive' })).toHaveStyle({ color: colour.dangerText })
    expect(screen.getByRole('button', { name: 'Secondary' }).style.color).toBe('')
  })
})

describe('a disabled button', () => {
  it('keeps no inline colour', () => {
    renderIn(
      'light',
      <AxisButton role="main" disabled>
        Main
      </AxisButton>,
    )

    expect(screen.getByRole('button', { name: 'Main' }).style.color).toBe('')
  })
})

// jsdom has no layout, so the widths are faked: the row is `box` wide, and its content `content` wide.
describe('an action row that folds', () => {
  let box = 0
  let content = 0
  let resize: () => void = () => {}

  function fakeWidths(boxWidth: number, contentWidth: number) {
    box = boxWidth
    content = contentWidth
    const onRow = (element: HTMLElement, width: number) => (element.hasAttribute('data-fold-row') ? width : 0)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return onRow(this, box)
    })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return onRow(this, Math.max(box, content))
    })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = () => act(callback)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const actions = (disabled = false, onClick: () => void = () => {}) => [
    { key: 'validate', labelKey: 'test.validate', disabled, onClick },
    { key: 'preview', labelKey: 'test.preview', disabled, onClick },
    { key: 'run', labelKey: 'test.runTests', disabled, onClick },
  ]
  const renderFolding = (fold = actions()) =>
    renderIn(
      'light',
      <AxisActionRow fold={fold} end={<AxisButton role="finish">Send live…</AxisButton>}>
        <AxisButton role="main">Make a resource…</AxisButton>
      </AxisActionRow>,
    )

  it('wraps a row whose fold names one action, with no More actions menu, at narrow width', () => {
    fakeWidths(300, 400)
    renderIn(
      'light',
      <AxisActionRow fold={actions().slice(0, 1)} end={<AxisButton role="finish">Send live…</AxisButton>}>
        <AxisButton role="main">Make a resource…</AxisButton>
      </AxisActionRow>,
    )

    const validate = screen.getByRole('button', { name: 'Check draft' })
    expect(flexWraps(validate.parentElement as HTMLElement)).toBe(true)
    expect(validate.parentElement).not.toHaveAttribute('data-fold-row')
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()
  })

  it('keeps one line, and a row without fold still wraps', () => {
    fakeWidths(500, 400)
    const { container } = renderFolding()

    expect(flexWraps(container.querySelector<HTMLElement>('[data-fold-row]')!)).toBe(false)
    renderIn('light', <AxisActionRow>Row</AxisActionRow>)
    expect(flexWraps(screen.getByText('Row'))).toBe(true)
    expect(screen.getByText('Row')).not.toHaveAttribute('data-fold-row')
  })

  it('shows every action as a button, in order, while they fit', () => {
    fakeWidths(500, 400)
    renderFolding()

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Make a resource…',
      'Check draft',
      'Peek',
      'Try checks',
      'Send live…',
    ])
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()
  })

  it('folds the named actions, in order, into one More actions menu when they do not fit, and unfolds them when they do', async () => {
    fakeWidths(300, 400)
    renderFolding()

    expect(screen.getAllByRole('button').map((button) => button.textContent ?? button.ariaLabel)).toEqual([
      'Make a resource…',
      '',
      'Send live…',
    ])
    await userEvent.click(screen.getByRole('button', { name: text('shell.actionRow.more') }))
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Check draft',
      'Peek',
      'Try checks',
    ])
    expect(screen.queryByRole('button', { name: 'Check draft' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    // The row is only as wide as the content was before it folded, so it unfolds once it is that wide.
    box = 399
    resize()
    expect(screen.getByRole('button', { name: text('shell.actionRow.more') })).toBeInTheDocument()
    box = 400
    resize()
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Make a resource…',
      'Check draft',
      'Peek',
      'Try checks',
      'Send live…',
    ])
  })

  it('draws a destructive fold action in dangerText as a button, and as a danger entry of the menu after a divider', async () => {
    const discard = { key: 'discard', labelKey: 'test.discard', destructive: true, disabled: false, onClick: () => {} }
    fakeWidths(300, 400)
    renderFolding([...actions().slice(0, 1), discard])

    await userEvent.click(screen.getByRole('button', { name: text('shell.actionRow.more') }))
    const menu = await screen.findByRole('menu', { name: text('shell.actionRow.more') })
    expect(isDangerItem(within(menu).getByRole('menuitem', { name: 'Drop changes' }))).toBe(true)
    expect(within(menu).getByRole('separator')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    box = 1000
    resize()
    expect(screen.getByRole('button', { name: 'Drop changes' })).toHaveStyle({
      color: designTokensFor('light').colour.dangerText,
    })
  })

  it('folds when the row shrinks after it drew', () => {
    fakeWidths(500, 400)
    renderFolding()
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()

    box = 200
    resize()

    expect(screen.getByRole('button', { name: text('shell.actionRow.more') })).toBeInTheDocument()
  })

  it('keeps the disabled state of a folded entry', async () => {
    fakeWidths(300, 400)
    const onClick = vi.fn()
    renderFolding(actions(true, onClick))

    await userEvent.click(screen.getByRole('button', { name: text('shell.actionRow.more') }))
    const entry = await screen.findByRole('menuitem', { name: 'Check draft' })
    expect(entry).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(entry)

    expect(onClick).not.toHaveBeenCalled()
  })

  it('opens from the More actions button and runs an entry by keyboard alone', async () => {
    fakeWidths(300, 400)
    const onClick = vi.fn()
    renderFolding(actions(false, onClick))

    await userEvent.tab()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: text('shell.actionRow.more') })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('menu', { name: text('shell.actionRow.more') })).toBeInTheDocument()
    // The menu takes focus once it has opened, on its first entry.
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Check draft' })).toHaveFocus())
    // jsdom gives user-event's keys no key code, which the menu reads, so Enter is fired with it.
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', keyCode: 13 })

    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe("a heading's actions", () => {
  const beta = (onClick = () => {}) => ({ key: 'b', label: 'Beta', onClick })
  const gamma = (onClick = () => {}) => ({ key: 'c', label: 'Gamma', onClick })

  it('folds two fold actions beside one child into one More actions menu, in their order', async () => {
    const onBeta = vi.fn()
    renderIn(
      'light',
      <TitleRowActions fold={[beta(onBeta), gamma()]}>
        <AxisButton role="main">Alpha</AxisButton>
      </TitleRowActions>,
    )

    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: text('shell.actionRow.more') }))
    const menu = await screen.findByRole('menu', { name: text('shell.actionRow.more') })
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Beta', 'Gamma'])
    expect(screen.queryByRole('button', { name: 'Beta' })).not.toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Beta' }))
    expect(onBeta).toHaveBeenCalledTimes(1)
  })

  it('does not shrink its row beside a long heading', () => {
    renderIn(
      'light',
      <TitleRowActions>
        <AxisButton role="main">Alpha</AxisButton>
      </TitleRowActions>,
    )

    expect(screen.getByRole('button', { name: 'Alpha' }).parentElement).toHaveStyle({ flexShrink: '0' })
  })

  it('keeps one child and one fold action as two buttons, with no More actions menu', () => {
    renderIn(
      'light',
      <TitleRowActions fold={[beta()]}>
        <AxisButton role="main">Alpha</AxisButton>
      </TitleRowActions>,
    )

    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Beta' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()
  })

  it('keeps two fold actions as buttons with no child, and folds three of them into a menu', async () => {
    const { unmount } = renderIn('light', <TitleRowActions fold={[beta(), gamma()]} />)

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Beta', 'Gamma'])
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()
    unmount()

    renderIn('light', <TitleRowActions fold={[beta(), gamma(), { key: 'd', label: 'Delta' }]} />)
    await userEvent.click(screen.getByRole('button', { name: text('shell.actionRow.more') }))
    const menu = await screen.findByRole('menu', { name: text('shell.actionRow.more') })
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Beta', 'Gamma', 'Delta'])
    expect(screen.queryByRole('button', { name: 'Beta' })).not.toBeInTheDocument()
  })

  it('keeps a fold of one action as a button at three actions in all, as a menu of one is never drawn', () => {
    renderIn(
      'light',
      <TitleRowActions fold={[beta()]}>
        <AxisButton role="main">Alpha</AxisButton>
        <AxisButton role="main">Epsilon</AxisButton>
      </TitleRowActions>,
    )

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Alpha', 'Epsilon', 'Beta'])
    expect(screen.queryByRole('button', { name: text('shell.actionRow.more') })).not.toBeInTheDocument()
  })
})

describe('the button group', () => {
  const group = (labels: string[], onClick = vi.fn()) => (
    <AxisButtonGroup
      role="main"
      nameKey="test.decision"
      actions={labels.map((label) => ({ key: label, label, onClick: () => onClick(label) }))}
    />
  )

  it('is one named group of its buttons, in order, in the role of the group', async () => {
    const onClick = vi.fn()
    renderIn('light', group(['Approve', 'Return', 'Reject'], onClick))

    const named = screen.getByRole('group', { name: 'Verdict' })
    expect(
      within(named)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Approve', 'Return', 'Reject'])
    expect(buttonVariant(within(named).getByRole('button', { name: 'Approve' }))).toBe('outlined')
    await userEvent.click(within(named).getByRole('button', { name: 'Return' }))
    expect(onClick).toHaveBeenCalledWith('Return')
  })

  it('is a plain button when it holds one action', () => {
    renderIn('light', group(['Approve']))

    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })
})

describe('the split button', () => {
  const split = (onClick = vi.fn()) => (
    <AxisSplitButton
      nameSuffix="Mine"
      action={{ key: 'overwrite', label: 'Replace it', onClick: () => onClick('overwrite') }}
      menu={[
        { key: 'rename', label: 'Retitle', onClick: () => onClick('rename') },
        { key: 'delete', label: 'Remove for good', destructive: true, onClick: () => onClick('delete') },
      ]}
    />
  )

  it('does the main action from its text and opens no menu', async () => {
    const onClick = vi.fn()
    renderIn('light', split(onClick))

    await userEvent.click(screen.getByRole('button', { name: 'Replace it Mine' }))

    expect(onClick.mock.calls).toEqual([['overwrite']])
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('opens the other actions from its caret in their order, and does the one chosen', async () => {
    const onClick = vi.fn()
    renderIn('light', split(onClick))

    await userEvent.click(screen.getByRole('button', { name: `${text('shell.actionRow.more')} Mine` }))

    const menu = await screen.findByRole('menu', { name: text('shell.actionRow.more') })
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Retitle', 'Remove for good'])
    expect(onClick).not.toHaveBeenCalled()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Remove for good' }))
    expect(onClick.mock.calls).toEqual([['delete']])
  })

  it('is one joined shape of the text and the caret', () => {
    renderIn('light', split())

    const compact = compactGroupOf(screen.getByRole('button', { name: 'Replace it Mine' }))
    expect(within(compact).getAllByRole('button')).toHaveLength(2)
  })

  it('draws a destructive action of its menu as a danger entry, which the theme draws in dangerText', async () => {
    renderIn('dark', split())

    await userEvent.click(screen.getByRole('button', { name: `${text('shell.actionRow.more')} Mine` }))

    const menu = await screen.findByRole('menu', { name: text('shell.actionRow.more') })
    expect(isDangerItem(within(menu).getByRole('menuitem', { name: 'Remove for good' }))).toBe(true)
    expect(isDangerItem(within(menu).getByRole('menuitem', { name: 'Retitle' }))).toBe(false)
  })
})

describe('the class of a text button', () => {
  it('is on every text button AxisButton draws, and on no solid, outlined or joined one', () => {
    const { container } = renderIn(
      'light',
      <>
        <AxisButton role="subtle">Subtle</AxisButton>
        <AxisButton role="subtle" destructive>
          Subtle destructive
        </AxisButton>
        <AxisButton role="subtle" caret>
          Subtle caret
        </AxisButton>
        <AxisButton role="subtle" selected>
          Subtle selected
        </AxisButton>
        <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />
        <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.validate" joined />
        <AxisButton role="finish">Finish</AxisButton>
        <AxisButton role="finish" destructive>
          Finish destructive
        </AxisButton>
        <AxisButton role="main">Main</AxisButton>
        <AxisButton role="secondary">Outlined secondary</AxisButton>
        <AxisButton role="secondary" destructive>
          Outlined destructive
        </AxisButton>
        <AxisActionRow>
          <AxisButton role="secondary">Row secondary</AxisButton>
          <AxisButton role="secondary" destructive>
            Row destructive
          </AxisButton>
        </AxisActionRow>
      </>,
    )

    const buttons = [...container.querySelectorAll('button')]
    expect(buttons).toHaveLength(13)
    const textButtons = buttons.filter((button) => buttonVariant(button) === 'text')
    expect(textButtons).toHaveLength(7)
    for (const button of buttons) {
      expect(button.classList.contains(textButtonClass)).toBe(textButtons.includes(button))
    }
  })

  it('keeps a class the caller passes beside it', () => {
    renderIn(
      'light',
      <>
        <AxisButton role="subtle" className="mine">
          Subtle
        </AxisButton>
        <AxisButton role="finish" className="finish-mine">
          Finish
        </AxisButton>
        <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" className="icon-mine" />
      </>,
    )

    expect(screen.getByRole('button', { name: 'Subtle' })).toHaveClass('mine', textButtonClass)
    expect(screen.getByRole('button', { name: 'Finish' })).toHaveClass('finish-mine')
    expect(screen.getByRole('button', { name: 'Add a row' })).toHaveClass('icon-mine', textButtonClass)
  })
})

describe('the inside icon button', () => {
  it('is as tall and as wide as the line of an input, with no padding, so the input stays as tall as the others', () => {
    renderIn('light', <AxisButton role="subtle" inside icon={<PlusOutlined />} nameKey="test.add" />)

    const button = screen.getByRole('button', { name: 'Add a row' })
    // The line is Ant Design's font size times its line height, 22px in the default theme.
    expect(parseFloat(button.style.height)).toBeCloseTo(22, 0)
    expect(button.style.width).toBe(button.style.height)
    expect(button.style.padding).toBe('0px')
    expect(button.style.minWidth).toBe('0px')
  })

  it('keeps the default size of an icon button that is not inside an input', () => {
    renderIn('light', <AxisButton role="subtle" icon={<PlusOutlined />} nameKey="test.add" />)

    expect(screen.getByRole('button', { name: 'Add a row' }).style.height).toBe('')
  })
})
