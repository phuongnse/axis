import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { designTokensFor } from '../platform/designTokens'
import { studioFileAddress, studioResourceAddress } from '../platform/studioAddress'
import { TextProvider } from '../platform/TextProvider'
import type {
  StudioPackageTestResult,
  StudioRequest,
  StudioScenarioResult,
  StudioSkippedScenarioResult,
} from '../platform/studio'
import { ThemeModeProvider } from '../platform/theme'
import { emptyDescription } from '../test/antd'
import { platformCatalog, text } from '../test/texts'
import { StudioTestResults } from './StudioTestResults'

const approval: StudioScenarioResult = {
  name: 'ApprovalBelowThreshold',
  resourceId: '09d75317-fd9e-411e-8322-317778fc1b2b',
  file: 'scenarios/approval-below-threshold.json',
  outcome: 'failed',
  durationMs: 412,
  step: 5,
  path: '/steps/5',
  message: 'The record status is approved, not rejected.',
}

const finance: StudioScenarioResult = {
  name: 'FinanceApproval',
  resourceId: '7f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
  file: 'scenarios/finance-approval.json',
  outcome: 'passed',
  durationMs: 1234,
  step: null,
  path: null,
  message: null,
}

function request(overrides: Partial<StudioRequest>): StudioRequest {
  return {
    id: '5b6c7d8e-9f01-4a2b-8c3d-4e5f60718293',
    application: 'PurchaseRequests',
    kind: 'test',
    target: 'tenant',
    status: 'queued',
    label: null,
    note: null,
    releaseId: null,
    diagnostics: [],
    scenarios: null,
    ...overrides,
  }
}

const scenarioAddressOf = (resourceId: string, path: string) => studioResourceAddress('Shop', resourceId, path)

function renderResults(
  value: StudioRequest,
  extra: { fileAddressOf?: (file: string, line?: number) => string | undefined; titled?: boolean } = {},
) {
  render(
    <MemoryRouter>
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioTestResults request={value} scenarioAddressOf={scenarioAddressOf} {...extra} />
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
  return { section: screen.getByTestId('studio-test-results') }
}

const passingTest: StudioPackageTestResult = { name: 'test_adds', outcome: 'passed', message: null, durationMs: 1234 }

const failingTest: StudioPackageTestResult = {
  name: 'test_greets',
  outcome: 'failed',
  message: 'AssertionError: Hello Ada != Hi Ada',
  durationMs: 30,
  file: 'lib/x.py',
  line: 3,
  column: 5,
}

afterEach(() => localStorage.clear())

describe.each(['light', 'dark'] as const)('StudioTestResults in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it.each(['queued', 'running'] as const)('shows a %s run as pending, with no rows', (status) => {
    const { section } = renderResults(request({ status }))

    expect(section).toHaveAttribute('data-status', status)
    expect(section).toHaveTextContent(text('shell.studio.tests.pending'))
    expect(screen.queryAllByTestId('studio-test-result')).toHaveLength(0)
  })

  it('shows every scenario of a succeeded run as passed, with its name as the only link', () => {
    const { section } = renderResults(request({ status: 'succeeded', scenarios: [finance] }))

    expect(section).toHaveAttribute('data-status', 'succeeded')
    const rows = screen.getAllByTestId('studio-test-result')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveAttribute('data-outcome', 'passed')
    expect(rows[0]).toHaveTextContent('1.2 sec')
    expect(within(rows[0]).getByText(text('shell.studio.tests.passed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'success',
    )
    expect(within(rows[0]).getByText(text('shell.studio.nav.kindOne.scenario'))).toBeInTheDocument()

    // A pass has no path, so its link opens the scenario at its top.
    expect(within(rows[0]).getByRole('link', { name: 'FinanceApproval' })).toHaveAttribute(
      'href',
      '/studio?app=Shop&resource=7f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
    )
    expect(within(rows[0]).queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows a failed scenario with its step and message, and links its name to the step', () => {
    renderResults(request({ status: 'failed', scenarios: [finance, approval] }))

    const rows = screen.getAllByTestId('studio-test-result')
    expect(rows).toHaveLength(2)
    const failed = rows[1]
    expect(failed).toHaveAttribute('data-outcome', 'failed')
    expect(failed).toHaveTextContent('ApprovalBelowThreshold')
    expect(failed).toHaveTextContent(text('shell.value.underSecond'))
    expect(within(failed).getByText(text('shell.studio.tests.failed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'danger',
    )
    expect(within(failed).getByText(text('shell.studio.nav.kindOne.scenario'))).toBeInTheDocument()
    const sentence = within(failed).getByText(
      text('shell.studio.tests.failedAtStep', { number: 6, message: 'The record status is approved, not rejected.' }),
    )
    expect(sentence).toBeVisible()
    expect(sentence).toHaveStyle({ color: designTokensFor(mode).colour.text })
    expect(sentence).not.toHaveStyle({ color: designTokensFor(mode).colour.dangerText })

    expect(within(failed).getAllByRole('link')).toHaveLength(1)
    expect(within(failed).getByRole('link', { name: 'ApprovalBelowThreshold' })).toHaveAttribute(
      'href',
      '/studio?app=Shop&resource=09d75317-fd9e-411e-8322-317778fc1b2b&path=%2Fsteps%2F5',
    )
  })

  it('draws the scenarios in one two-column list, each row with the padding of a compact table', () => {
    renderResults(request({ status: 'failed', scenarios: [finance, approval] }))

    const [passed, failed] = screen.getAllByTestId('studio-test-result')
    const list = passed.parentElement!
    expect(list.tagName).toBe('UL')
    expect(list).toHaveStyle({ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)' })
    for (const row of [passed, failed]) {
      expect(row.parentElement).toBe(list)
      expect(row).toHaveStyle({
        paddingTop: `${designTokensFor(mode).spacing.xs}px`,
        paddingBottom: `${designTokensFor(mode).spacing.xs}px`,
        paddingLeft: `${designTokensFor(mode).spacing.sm}px`,
        paddingRight: `${designTokensFor(mode).spacing.sm}px`,
      })
      expect(row.getAttribute('style')).not.toContain('4px 15px')
    }
  })

  it('shows a skipped contract scenario with its relaxed point, and opens nothing', () => {
    const skipped: StudioSkippedScenarioResult = {
      name: 'department-budgets/ApprovalRecordsDecision',
      file: 'scenarios/approval-records-decision.json',
      outcome: 'skipped',
      point: 'Budget/effects/decisionRecorded',
    }
    const { section } = renderResults(request({ kind: 'publish', status: 'succeeded', scenarios: [skipped, finance] }))

    expect(section).toHaveAttribute('data-status', 'succeeded')
    // The contract scenarios are a part named by their heading, with the contract line.
    const part = screen.getByRole('region', { name: text('shell.studio.tests.contractTitle') })
    expect(within(part).getByText(text('shell.studio.tests.contractLine'))).toBeVisible()
    const rows = screen.getAllByTestId('studio-test-result')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveAttribute('data-outcome', 'skipped')
    expect(rows[0]).toHaveTextContent(text('shell.studio.tests.skipped'))
    expect(within(rows[0]).getByText(text('shell.studio.tests.skipped')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'muted',
    )
    expect(rows[0]).toHaveTextContent('department-budgets/ApprovalRecordsDecision')
    expect(within(rows[0]).getByText('department-budgets/ApprovalRecordsDecision').closest('strong')).toBeNull()
    expect(
      within(rows[0]).getByText(text('shell.studio.tests.relaxedPoint', { point: 'Budget/effects/decisionRecorded' })),
    ).toBeInTheDocument()
    expect(within(rows[0]).queryByRole('link')).not.toBeInTheDocument()
    expect(within(rows[0]).queryByRole('button')).not.toBeInTheDocument()
  })

  it('says no scenario ran when a failed run has no results', () => {
    const { section } = renderResults(request({ status: 'failed', scenarios: [] }))

    expect(section).toHaveAttribute('data-status', 'failed')
    expect(emptyDescription(text('shell.studio.tests.none'))).toBeInTheDocument()
    expect(screen.queryAllByTestId('studio-test-result')).toHaveLength(0)
  })
})

describe('StudioTestResults rows', () => {
  const failedAt = (overrides: Partial<StudioScenarioResult>) => ({ ...approval, ...overrides })

  it('puts each outcome tag alone in its own cell, and the name, kind and time in a second cell', () => {
    renderResults(request({ status: 'failed', scenarios: [finance, approval] }))

    const [passed, failed] = screen.getAllByTestId('studio-test-result')
    const passedOutcome = within(passed).getByTestId('studio-test-result-outcome')
    expect(passedOutcome.textContent).toBe(text('shell.studio.tests.passed'))
    const passedDetail = within(passed).getByTestId('studio-test-result-detail')
    expect(within(passedDetail).getByText('FinanceApproval')).toBeInTheDocument()
    expect(within(passedDetail).getByText(text('shell.studio.nav.kindOne.scenario'))).toBeInTheDocument()
    expect(within(passedDetail).getByText('1.2 sec')).toBeInTheDocument()

    const failedOutcome = within(failed).getByTestId('studio-test-result-outcome')
    expect(failedOutcome.textContent).toBe(text('shell.studio.tests.failed'))
    const failedDetail = within(failed).getByTestId('studio-test-result-detail')
    expect(within(failedDetail).getByRole('link', { name: 'ApprovalBelowThreshold' })).toBeInTheDocument()
    expect(within(failedDetail).getByText(text('shell.studio.nav.kindOne.scenario'))).toBeInTheDocument()
    expect(within(failedDetail).getByText(text('shell.value.underSecond'))).toBeInTheDocument()
    expect(failedOutcome.parentElement).toBe(failed)
    expect(failed).toHaveStyle({ display: 'grid', gridTemplateColumns: 'subgrid' })
  })

  it('reads a failure with a step but no message as "Failed at step N."', () => {
    renderResults(request({ status: 'failed', scenarios: [failedAt({ message: null })] }))

    expect(screen.getByText(text('shell.studio.tests.failedStepOnly', { number: 6 }))).toBeVisible()
  })

  it('reads a failure with a message but no step as "Failed: <message>"', () => {
    renderResults(request({ status: 'failed', scenarios: [failedAt({ step: null, path: null })] }))

    expect(
      screen.getByText(
        text('shell.studio.tests.failedBecause', { message: 'The record status is approved, not rejected.' }),
      ),
    ).toBeVisible()
    expect(screen.queryByText(/at step/)).not.toBeInTheDocument()
  })
})

describe('StudioTestResults of a package test', () => {
  const packageTest = (overrides: Partial<StudioRequest> = {}) =>
    request({ status: 'failed', package: 'tools', packageTests: [passingTest, failingTest], ...overrides })

  it('shows a row a test with its result, name, duration and message, and the failed place links to its line', () => {
    renderResults(packageTest(), { fileAddressOf: (file, line) => studioFileAddress('Shop', file, line) })

    const [passed, failed] = screen.getAllByTestId('studio-test-result')
    expect(passed).toHaveAttribute('data-outcome', 'passed')
    expect(passed).toHaveTextContent('test_adds')
    expect(passed).toHaveTextContent('1.2 sec')
    expect(within(passed).getByText(text('shell.studio.tests.passed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'success',
    )
    expect(within(passed).queryByRole('button')).not.toBeInTheDocument()
    expect(failed).toHaveAttribute('data-outcome', 'failed')
    expect(failed).toHaveTextContent('test_greets')
    expect(failed).toHaveTextContent(text('shell.value.underSecond'))
    expect(failed).toHaveTextContent('AssertionError: Hello Ada != Hi Ada')
    expect(within(failed).getByText(text('shell.studio.tests.failed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'danger',
    )

    expect(
      within(failed).getByRole('link', {
        name: text('shell.studio.problems.fileAtLine', { file: 'packages/tools/lib/x.py', line: 3 }),
      }),
    ).toHaveAttribute('href', '/studio?app=Shop&view=packages&package=tools&file=lib%2Fx.py&line=3')
  })

  it('shows the place as plain text without fileAddressOf, and no duration or place that the host did not send', () => {
    renderResults(
      packageTest({
        packageTests: [{ name: 'test_old', outcome: 'failed', message: 'Boom', file: 'lib/x.py' }],
      }),
    )

    const row = screen.getByTestId('studio-test-result')
    expect(within(row).getByText('packages/tools/lib/x.py')).toBeVisible()
    expect(within(row).queryByRole('button')).not.toBeInTheDocument()
    expect(row).not.toHaveTextContent('sec')
  })

  it('draws the results as a part with its heading and line unless titled is off', () => {
    const { section } = renderResults(packageTest())
    const part = within(section).getByRole('region', { name: text('shell.studio.tests.title') })
    expect(within(part).getByText(text('shell.studio.tests.line'))).toBeInTheDocument()
  })

  it('has no heading and no part when titled is off', () => {
    const { section } = renderResults(packageTest(), { titled: false })
    expect(within(section).queryByRole('heading')).not.toBeInTheDocument()
    expect(within(section).queryByRole('region')).not.toBeInTheDocument()
    expect(within(section).getAllByTestId('studio-test-result')[0]).toBeInTheDocument()
  })

  it('says no test ran when an ended run has none', () => {
    renderResults(packageTest({ packageTests: [] }))
    expect(emptyDescription(text('shell.studio.tests.noPackageTests'))).toBeInTheDocument()
  })

  it('shows a running package test as pending', () => {
    const { section } = renderResults(packageTest({ status: 'running', packageTests: null }))
    expect(section).toHaveTextContent(text('shell.studio.tests.pending'))
  })
})

describe('StudioTestResults without scenarioAddressOf', () => {
  it('shows a failed scenario as plain text, with no link to open it', () => {
    render(
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioTestResults request={request({ status: 'failed', scenarios: [approval, finance] })} />
        </TextProvider>
      </ThemeModeProvider>,
    )

    const failed = screen.getAllByTestId('studio-test-result').find((row) => row.dataset.outcome === 'failed')!
    expect(within(failed).getByText('ApprovalBelowThreshold')).toBeVisible()
    expect(
      within(failed).getByText(
        text('shell.studio.tests.failedAtStep', { number: 6, message: 'The record status is approved, not rejected.' }),
      ),
    ).toBeVisible()
    expect(within(failed).queryByRole('link')).not.toBeInTheDocument()
    expect(within(failed).queryByRole('button')).not.toBeInTheDocument()
  })
})

describe.each(['light', 'dark'] as const)('StudioTestResults package rows in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('draws the tests in one two-column list, each outcome tag alone in its own cell', () => {
    renderResults(request({ status: 'failed', package: 'tools', packageTests: [passingTest, failingTest] }), {
      fileAddressOf: (file, line) => studioFileAddress('Shop', file, line),
    })

    const [passed, failed] = screen.getAllByTestId('studio-test-result')
    const list = failed.parentElement!
    expect(list.tagName).toBe('UL')
    expect(list).toHaveStyle({ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)' })
    expect(passed.parentElement).toBe(list)
    expect(within(passed).getByTestId('studio-test-result-outcome').parentElement).toBe(passed)
    expect(within(failed).getByTestId('studio-test-result-outcome').parentElement).toBe(failed)
    expect(within(passed).getByTestId('studio-test-result-outcome').textContent).toBe(text('shell.studio.tests.passed'))
    expect(within(failed).getByTestId('studio-test-result-outcome').textContent).toBe(text('shell.studio.tests.failed'))
    for (const row of [passed, failed]) {
      expect(row.getAttribute('style')).not.toContain('4px 15px')
      expect(row).toHaveStyle({
        paddingTop: `${designTokensFor(mode).spacing.xs}px`,
        paddingLeft: `${designTokensFor(mode).spacing.sm}px`,
      })
    }
  })

  it('draws a package test name in the text weight, with its time muted and its message in the text colour', () => {
    renderResults(request({ status: 'failed', package: 'tools', packageTests: [passingTest, failingTest] }))

    const [, failed] = screen.getAllByTestId('studio-test-result')
    const name = within(failed).getByText('test_greets')
    expect(name.closest('strong, b')).toBeNull()
    expect(within(failed).getByText('AssertionError: Hello Ada != Hi Ada')).toHaveStyle({
      color: designTokensFor(mode).colour.text,
    })
    expect(within(failed).getByText('AssertionError: Hello Ada != Hi Ada')).not.toHaveStyle({
      color: designTokensFor(mode).colour.dangerText,
    })
    expect(within(failed).getByText(text('shell.value.underSecond'))).toHaveStyle({
      color: designTokensFor(mode).colour.textMuted,
    })
    const passed = screen.getAllByTestId('studio-test-result')[0]
    expect(within(passed).getByText('test_adds').closest('strong, b')).toBeNull()
  })
})
