import { webcrypto } from 'node:crypto'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChartDrawingProps } from '../platform/ChartDrawing'
import { expectTitleAloneInBand } from '../test/pageBand'
import { selectRoot } from '../test/antd'
import { text } from '../test/texts'
import { installFixtureFetch } from './fixtureFetch'
import { categoryId, createdPackageRunner, fixtureScopes, requestId, routes } from './fixtures'
import { Preview, stateControlLabel } from './Preview'
import { ShellPreview } from './ShellPreview'
import { siteTexts } from './siteTexts'
import { chooseFixtures, chosenRoutes, previews, stateRoutes } from './previews'

// The chart library cannot draw in jsdom. The mock stands in for the drawing, and the real `Chart` and its data table render.
vi.mock('../platform/ChartDrawing', () => ({
  default: (props: ChartDrawingProps) => <div role="img" aria-label={props.title} />,
}))

describe('the design-system shell states', () => {
  const originalFetch = window.fetch

  beforeEach(() => {
    // The bundle installs the same fixture fetch, so the states are drawn as the preview draws them.
    installFixtureFetch({ ...routes, ...stateRoutes(previews), ...chosenRoutes(previews, routes) }, fixtureScopes)
  })

  afterEach(() => {
    window.fetch = originalFetch
  })

  it('draws only the state that the state query names, under a State control', async () => {
    window.history.replaceState({}, '', '/?state=platform-site')

    render(<Preview states={previews.shell} />)

    const control = await screen.findByRole('radiogroup', { name: stateControlLabel }, { timeout: 30000 })
    expect(screen.getByRole('radio', { name: 'Platform site' })).toBeChecked()
    expect(control).toBeInTheDocument()
    const figures = screen.getAllByRole('figure')
    expect(figures).toHaveLength(1)
    expect(figures[0].querySelector('figcaption')).toHaveTextContent('Platform site')
    expect(screen.queryByText('Application site', { selector: 'figcaption' })).toBeNull()
  }, 30000)

  it('opens a saved record on its form page at the site page address', async () => {
    const saved = {
      caption: 'Saved record',
      draw: () => <ShellPreview />,
      entry: `/sample/request/${requestId}`,
      frameHeight: 800,
    }

    render(<Preview states={[saved]} />)

    expect(await screen.findByDisplayValue('Standing desks for the new office', {}, { timeout: 15000 })).toBeVisible()
  }, 30000)

  it('opens a category on the default record page, with Requests marked in the sidebar', async () => {
    const recordPage = {
      caption: 'Default record page',
      draw: () => <ShellPreview />,
      entry: { pathname: `/sample/records/category/${categoryId}`, state: { from: '/sample/requests' } },
      frameHeight: 800,
    }

    render(<Preview states={[recordPage]} />)

    expect(await screen.findByDisplayValue('Office furniture', {}, { timeout: 15000 })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Requests' })).toHaveAttribute('aria-current', 'page')
  }, 30000)

  it("opens a saved request's Category on the default record page, not the not-found page", async () => {
    const saved = {
      caption: 'Saved record',
      draw: () => <ShellPreview />,
      entry: `/sample/request/${requestId}`,
      frameHeight: 800,
    }
    render(<Preview states={[saved]} />)
    // Each of the request's collection rows has its own Open link, so the link is found in the field's own group.
    const field = await screen.findByTestId('reference-category', {}, { timeout: 15000 })

    const open = await within(field).findByRole('link', { name: 'Open Office furniture' })
    expect(open).toHaveAttribute('href', `/sample/records/category/${categoryId}`)
    await userEvent.click(open)

    expect(await screen.findByRole('heading', { name: 'Office furniture' }, { timeout: 15000 })).toBeVisible()
    expect(screen.queryByTestId('not-found')).toBeNull()
  }, 30000)

  const state = (caption: string) => previews.shell.find((candidate) => candidate.caption === caption)!

  it("lists Privacy, Terms and Licences in the Account menu state's Legal group", async () => {
    window.history.replaceState({}, '', '/?state=account-menu')

    render(<Preview states={previews.shell} />)

    const menu = await screen.findByRole('menu', { name: text('shell.account.label') }, { timeout: 30000 })
    for (const name of [text('shell.legal.privacy'), text('shell.legal.terms'), text('shell.legal.licences')]) {
      expect(within(menu).getByRole('link', { name })).toBeVisible()
    }
  }, 30000)

  it.each([
    ['Account page', text('shell.account.title'), 'button', 'End all other sessions'],
    ['Users page', text('shell.users.people'), 'link', 'Priya Raman'],
    ['User page', 'Priya Raman', 'heading', 'Priya Raman'],
  ] as const)(
    'draws the %s with its title alone in the band over fixtures',
    async (caption, title, role, loaded) => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state(caption)]} />)

      // The page's own data is on screen, so every request it makes has been answered.
      expect(await screen.findByRole(role, { name: loaded }, { timeout: 15000 })).toBeVisible()
      expectTitleAloneInBand(title)
      expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
    },
    30000,
  )

  describe('Account secrets states', () => {
    const noMissingFixture = (error: { mock: { calls: unknown[][] } }) =>
      error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))

    beforeEach(() => {
      // jsdom has no Web Crypto, and the states seal a value in the browser as the app does.
      vi.stubGlobal('crypto', webcrypto)
      // A preview of one state chooses no fixtures, so the answers that Account secrets none chose would stay.
      chooseFixtures({ caption: 'No fixtures', draw: () => null })
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('shows the rows of Account secrets, and the empty text of Account secrets none', async () => {
      const error = vi.spyOn(console, 'error')

      const { unmount } = render(<Preview states={[state('Account secrets')]} />)
      expect(await screen.findByText('OPENAI_KEY', {}, { timeout: 15000 })).toBeVisible()
      expect(screen.getByText('GITHUB_TOKEN')).toBeVisible()
      unmount()

      render(<Preview states={[state('Account secrets none')]} />)
      expect(await screen.findByText(text('shell.account.secrets.empty'), {}, { timeout: 15000 })).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('opens the Add dialog in Account secrets add', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Account secrets add')]} />)

      const dialog = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(within(dialog).getByText(text('shell.account.secrets.addTitle'))).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('opens the Change and Remove dialogs of the first secret', async () => {
      const error = vi.spyOn(console, 'error')

      const { unmount } = render(<Preview states={[state('Account secrets change')]} />)
      const change = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(
        within(change).getByText(text('shell.account.secrets.changeTitle', { name: 'GITHUB_TOKEN' })),
      ).toBeVisible()
      unmount()

      render(<Preview states={[state('Account secrets remove')]} />)
      const remove = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(
        within(remove).getByText(text('shell.account.secrets.removeTitle', { name: 'GITHUB_TOKEN' })),
      ).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('draws Account secrets name taken with the refusal under Name inside the dialog', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Account secrets name taken')]} />)

      const dialog = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(
        await within(dialog).findByText(text('shell.account.secrets.nameTaken'), {}, { timeout: 15000 }),
      ).toBeVisible()
      expect(within(dialog).queryByTestId('secret-error')).toBeNull()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)
  })

  describe('Account AI states', () => {
    const noMissingFixture = (error: { mock: { calls: unknown[][] } }) =>
      error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))

    beforeEach(() => {
      // A preview of one state chooses no fixtures, so the answers that Account AI none chose would stay.
      chooseFixtures({ caption: 'No fixtures', draw: () => null })
    })

    it('shows the rows of Account AI with a Missing tag, and the empty text of Account AI none', async () => {
      const error = vi.spyOn(console, 'error')

      const { unmount } = render(<Preview states={[state('Account AI')]} />)
      expect(await screen.findByText('Work Claude', {}, { timeout: 15000 })).toBeVisible()
      expect(screen.getByText('Office gateway')).toBeVisible()
      expect(await screen.findByText(text('shell.account.ai.missing'))).toBeVisible()
      unmount()

      render(<Preview states={[state('Account AI none')]} />)
      expect(await screen.findByText(text('shell.account.ai.empty'), {}, { timeout: 15000 })).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('opens the Add dialog in Account AI add', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Account AI add')]} />)

      const dialog = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(within(dialog).getByText(text('shell.account.ai.addTitle'))).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('opens the Edit and Remove dialogs of the first connection', async () => {
      const error = vi.spyOn(console, 'error')

      const { unmount } = render(<Preview states={[state('Account AI edit')]} />)
      const edit = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(within(edit).getByText(text('shell.account.ai.editTitle', { name: 'Work Claude' }))).toBeVisible()
      unmount()

      render(<Preview states={[state('Account AI remove')]} />)
      const remove = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(within(remove).getByText(text('shell.account.ai.removeTitle', { name: 'Work Claude' }))).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)
  })

  it("draws the cell console's tenant page with its Quotas and daily usage tables over fixtures", async () => {
    const error = vi.spyOn(console, 'error')

    render(<Preview states={[state('Cell console tenant')]} />)

    const quotas = await screen.findByTestId('cell-tenant-quotas', {}, { timeout: 15000 })
    expect(quotas.querySelectorAll('tbody tr[data-row-key]')).toHaveLength(4)
    const usage = await screen.findByTestId('cell-tenant-usage', {}, { timeout: 15000 })
    await waitFor(() => expect(usage.querySelectorAll('tbody tr[data-row-key]')).toHaveLength(20), { timeout: 15000 })
    expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
  }, 30000)

  it('shows the users page with the quota table at every level and 30 days in each chart', async () => {
    const error = vi.spyOn(console, 'error')

    render(<Preview states={[state('Usage')]} />)

    const quotas = await screen.findByTestId('tenant-usage-quotas', {}, { timeout: 15000 })
    const tones = within(quotas)
      .getAllByRole('progressbar')
      .map((bar) => bar.getAttribute('data-tone'))
    expect(tones).toEqual(expect.arrayContaining(['primary', 'warning', 'danger']))
    const storage = await screen.findByRole(
      'table',
      { name: text('shell.users.usage.days.storage') },
      { timeout: 15000 },
    )
    expect(storage.querySelectorAll('tbody tr')).toHaveLength(30)
    expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
  }, 30000)

  it.each([
    ['Usage', 'Trial', 'Trial', 'Trial ends', 'neutral'],
    ['Usage active', 'Business', 'Active', 'Paid through', 'success'],
    ['Usage payment overdue', 'Business', 'Payment overdue', 'Read-only from', 'attention'],
    ['Usage read-only', 'Business', 'Expired', 'Deleted unless paid by', 'danger'],
    ['Usage cancelled', 'Business', 'Cancelled', 'Read-only from', 'muted'],
  ] as const)(
    'shows the %s state with its plan, tag and next date, and the billing link',
    async (caption, plan, tag, term, tone) => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state(caption)]} />)

      const strip = await screen.findByTestId('tenant-usage-plan', {}, { timeout: 15000 })
      // The trial's plan is named Trial too, so the tag is the last of the texts that match.
      expect(within(strip).getAllByText(plan)[0]).toBeVisible()
      expect(within(strip).getAllByText(tag).at(-1)).toHaveAttribute('data-tone', tone)
      expect(within(strip).getByText(term)).toBeVisible()
      // A read-only tenant's banner links the billing page too, so the link is the section's own.
      expect(
        within(screen.getByTestId('studio-section-tenant-plan')).getByRole('link', {
          name: text('shell.users.usage.billing'),
        }),
      ).toHaveAttribute('href', 'https://billing.example.com/tenants/acme')
      expect(screen.getByRole('heading', { name: text('shell.users.usage.plan'), level: 2 })).toBeVisible()
      // Only a read-only tenant's shell shows the banner.
      expect(screen.queryByTestId('read-only-banner') !== null).toBe(caption === 'Usage read-only')
      expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
    },
    30000,
  )

  it('shows the Usage without a plan state with Quotas and no plan and no billing link', async () => {
    const error = vi.spyOn(console, 'error')

    render(<Preview states={[state('Usage without a plan')]} />)

    await screen.findByTestId('tenant-usage-quotas', {}, { timeout: 15000 })
    expect(screen.getByRole('heading', { name: text('shell.users.usage.quotasTitle') })).toBeVisible()
    expect(screen.queryByTestId('tenant-usage-plan')).toBeNull()
    expect(screen.queryByRole('link', { name: text('shell.users.usage.billing') })).toBeNull()
    expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
  }, 30000)

  it('shows the Usage custom range state with Custom chosen and a chart row for each day of its span', async () => {
    const error = vi.spyOn(console, 'error')

    render(<Preview states={[state('Usage custom range')]} />)

    expect(await screen.findByRole('textbox', { name: text('shell.timeRange.from') }, { timeout: 15000 })).toBeVisible()
    const storage = await screen.findByRole(
      'table',
      { name: text('shell.users.usage.days.storage') },
      { timeout: 15000 },
    )
    // The span runs from 59 to 15 days before today, which is 45 days.
    expect(storage.querySelectorAll('tbody tr')).toHaveLength(45)
    expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
  }, 30000)

  it('shows the Usage empty state with no days, so neither chart is drawn', async () => {
    const error = vi.spyOn(console, 'error')

    render(<Preview states={[state('Usage empty')]} />)

    expect(await screen.findByText(text('shell.users.usage.noDays'), {}, { timeout: 15000 })).toBeVisible()
    expect(screen.queryByRole('table', { name: text('shell.users.usage.days.storage') })).toBeNull()
    expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
  }, 30000)

  it('shows a saved record with Submit for approval on the page heading and its history', async () => {
    render(<Preview states={[state('Saved record')]} />)

    const heading = await screen.findByTestId('page-actions', {}, { timeout: 15000 })
    expect(
      await within(heading).findByRole('button', { name: 'Submit for approval' }, { timeout: 15000 }),
    ).toBeVisible()
    expect(screen.queryByTestId('form-save-bar')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.save') })).toBeNull()
  }, 30000)

  it('shows the save bar for a saved record with a change typed into Title', async () => {
    render(<Preview states={[state('Saved record with a change')]} />)

    expect(await screen.findByTestId('form-save-bar', {}, { timeout: 15000 })).toBeVisible()
    // The sample application's own Title field, whose label is a site text, see docs/testing.md#rules-for-tests.
    expect(screen.getByRole('textbox', { name: siteTexts['request.title'] })).toHaveValue(
      'Standing desks for the new office (revised)',
    )
  }, 30000)

  it('shows one problem on the save bar when the save of the saved record fails on its title', async () => {
    const error = vi.spyOn(console, 'error')

    render(<Preview states={[state('Saved record save failed')]} />)

    const problems = await screen.findByRole(
      'button',
      { name: text('shell.studio.jsonView.problem') },
      { timeout: 15000 },
    )
    expect(problems).toBe(screen.getByTestId('save-bar-problems'))
    expect(error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))).toEqual([])
  }, 30000)

  it('shows the missing-record line with a link to Requests for an id the fixtures answer 404 for', async () => {
    render(<Preview states={[state('Record not found')]} />)

    expect(await screen.findByTestId('record-not-found', {}, { timeout: 15000 })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Go to Requests' })).toBeVisible()
  }, 30000)

  it('shows the task with its Decision group and its Overdue tag on the page heading', async () => {
    render(<Preview states={[state('Task')]} />)

    const actions = await screen.findByTestId('page-actions', {}, { timeout: 15000 })
    const decision = await within(actions).findByRole(
      'group',
      { name: text('shell.task.outcomes') },
      { timeout: 15000 },
    )
    expect(
      within(decision)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Approve', 'Reject'])
    expect(within(screen.getByTestId('page-heading')).getByText(text('shell.tasks.overdue'))).toBeVisible()
    expect(screen.getByRole('heading', { level: 1, name: 'Review the request' })).toBeVisible()
  }, 30000)

  it('shows the missing-task line with a link to Tasks for an id the fixtures answer 404 for', async () => {
    render(<Preview states={[state('Task not found')]} />)

    expect(await screen.findByTestId('record-not-found', {}, { timeout: 15000 })).toHaveTextContent(
      text('shell.task.notFound'),
    )
    expect(screen.getByRole('link', { name: 'Go to Tasks' })).toBeVisible()
  }, 30000)

  it('shows the waiting instance under its process title, with its Waiting tag and the Approvals entry marked', async () => {
    render(<Preview states={[state('Process instance')]} />)

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Purchase approval' }, { timeout: 15000 }),
    ).toBeVisible()
    expect(within(screen.getByTestId('page-heading')).getByText(text('shell.inspector.states.waiting'))).toBeVisible()
    expect(screen.getByRole('link', { name: 'Approvals' })).toHaveAttribute('aria-current', 'page')
  }, 30000)

  it('shows the instance History with its call on attempt 3 and its sub-process', async () => {
    render(<Preview states={[state('Process instance')]} />)

    await userEvent.click(
      await screen.findByRole('tab', { name: text('shell.inspector.tabs.history') }, { timeout: 15000 }),
    )

    expect(
      await screen.findByText('createPurchaseOrder (ERP) succeeded on attempt 3.', {}, { timeout: 15000 }),
    ).toBeVisible()
    expect(screen.getByText('Started Delivery.')).toBeVisible()
  }, 30000)

  it('shows a parallel block with its completion progress, and the menu of its two active steps', async () => {
    render(<Preview states={[state('Process instance parallel')]} />)

    expect(
      await screen.findByText(
        text('shell.inspector.graph.needsCountProgress', { count: 2, done: 1 }),
        {},
        { timeout: 15000 },
      ),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: text('shell.inspector.graph.current') }))

    expect(screen.getByRole('menuitem', { name: 'Approve the budget (budget)' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Approve the credit (credit)' })).toBeVisible()
  }, 30000)

  it('shows a repeat with its pass progress, its pass switcher and the taken Call error transition', async () => {
    render(<Preview states={[state('Process instance repeat')]} />)

    expect(
      await screen.findByText(
        text('shell.inspector.graph.passesOfTotalActive', { done: 2, total: 5, active: 3 }),
        {},
        { timeout: 15000 },
      ),
    ).toBeVisible()
    expect(
      selectRoot(screen.getByRole('combobox', { name: text('shell.inspector.graph.choosePass') })),
    ).toHaveTextContent(text('shell.inspector.graph.allPasses', { count: 5 }))
    expect(screen.getByText(text('shell.inspector.errorPaths.call'))).toBeVisible()
  }, 30000)

  it.each(['Console instance parallel block', 'Console instance repeat history'])(
    'opens %s under the labels of its instance release',
    async (caption) => {
      render(<Preview states={[state(caption)]} />)

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Purchase approval' }, { timeout: 15000 }),
      ).toBeVisible()
    },
    30000,
  )

  it('opens the console instance of the repeat on its History tab', async () => {
    render(<Preview states={[state('Console instance repeat history')]} />)

    expect(
      await screen.findByRole(
        'tab',
        { name: text('shell.inspector.tabs.history'), selected: true },
        { timeout: 15000 },
      ),
    ).toBeVisible()
  }, 30000)

  describe('Users page section states', () => {
    const noMissingFixture = (error: { mock: { calls: unknown[][] } }) =>
      error.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))

    beforeEach(() => {
      // A preview of one state chooses no fixtures, so the answers that a state chose would stay.
      chooseFixtures({ caption: 'No fixtures', draw: () => null })
    })

    it('lists all six views in the sidebar of Users page, with the Users quota strip above its people', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Users page')]} />)

      const sidebarLinks = () => within(document.getElementById('shell-sidebar')!).queryAllByRole('link')
      await waitFor(() => expect(sidebarLinks()).toHaveLength(6), { timeout: 15000 })
      expect(sidebarLinks().map((link) => link.textContent)).toEqual([
        text('shell.users.people'),
        text('shell.users.usage.titleWithPlan'),
        text('shell.users.hosts.title'),
        text('shell.users.nav.aiAndPackages'),
        text('shell.users.connectedApps.title'),
        text('shell.users.export.title'),
      ])
      expect(await screen.findByTestId('users-quota-strip', {}, { timeout: 15000 })).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('lists the runners in Package runners, with a dash for the one that has not connected', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Package runners')]} />)

      const region = await screen.findByRole(
        'region',
        { name: text('shell.users.packageRunners.title') },
        { timeout: 15000 },
      )
      expect(await within(region).findByText('Edge in Hanoi', {}, { timeout: 15000 })).toBeVisible()
      expect(within(region).getByText('1.2.0')).toBeVisible()
      const idle = within(region).getByText('Warehouse network').closest('tr')!
      expect(within(idle).getAllByText('—')).toHaveLength(2)
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('shows the empty text in Package runners empty', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Package runners empty')]} />)

      expect(await screen.findByText(text('shell.users.packageRunners.empty'), {}, { timeout: 15000 })).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('opens the Add dialog in Add package runner', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Add package runner')]} />)

      const dialog = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(within(dialog).getByText(text('shell.users.packageRunners.addTitle'))).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it('shows the client ID and the secret in Package runner created', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Package runner created')]} />)

      expect(await screen.findByText(createdPackageRunner.clientSecret, {}, { timeout: 15000 })).toBeVisible()
      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText(text('shell.users.packageRunners.addedTitle'))).toBeVisible()
      expect(within(dialog).getByText(createdPackageRunner.clientId)).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)

    it.each([
      ['AI authoring', 'true'],
      ['AI authoring off', 'false'],
    ])(
      'shows the switch in %s with its saved value',
      async (caption, checked) => {
        const error = vi.spyOn(console, 'error')

        render(<Preview states={[state(caption)]} />)

        const region = await screen.findByRole(
          'region',
          { name: text('shell.users.aiAuthoring.title') },
          { timeout: 15000 },
        )
        const control = within(region).getByRole('switch', { name: text('shell.users.aiAuthoring.switch') })
        expect(control.getAttribute('aria-checked')).toBe(checked)
        expect(noMissingFixture(error)).toEqual([])
      },
      30000,
    )

    it('opens the confirmation in Revoke package runner, naming the runner', async () => {
      const error = vi.spyOn(console, 'error')

      render(<Preview states={[state('Revoke package runner')]} />)

      const dialog = await screen.findByRole('dialog', {}, { timeout: 15000 })
      expect(within(dialog).getByText(text('shell.users.packageRunners.revokeTitle'))).toBeVisible()
      expect(within(dialog).getByText('Edge in Hanoi')).toBeVisible()
      expect(noMissingFixture(error)).toEqual([])
    }, 30000)
  })
})
