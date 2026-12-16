import { Flex, Typography } from 'antd'
import { type ReactNode, useContext } from 'react'
import { EmptyState } from '../platform/EmptyState'
import { fillText } from '../platform/fillText'
import { formatDuration } from '../platform/formatValue'
import { SectionPart } from '../platform/SectionParts'
import { StatusTag } from '../platform/StatusTag'
import type {
  StudioPackageTestResult,
  StudioRequest,
  StudioScenarioResult,
  StudioSkippedScenarioResult,
} from '../platform/studio'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { PlatformContext } from './context'
import { FileAtLine } from './FileAtLine'
import { ResourceReference } from './ResourceReference'

/**
 * The results of a test request, or the contract scenarios of a publish or validate. Each scenario is a row: its outcome
 * tag in a column of its own, then its name with its kind and its time. A failure adds one sentence under the name, in
 * the text colour, from its step and message, such as "Failed at step 6: …". The rows share one grid, so the tags line
 * up, see docs/reference/ai-authoring-in-studio.md#scenario-results. A scenario's name is its only link, with "Test
 * scenario" muted after it. The link goes to the scenario at the path of its failing step, built by `scenarioAddressOf`
 * from the scenario's resource, or to its top for a pass, see docs/reference/actions-and-controls.md#opening-things. Under
 * a `DraftResourcesContext` that holds a scenario only the request's draft adds, the name links to its block in the
 * request's diff instead, see `ResourceReference`.
 * Without `scenarioAddressOf` the name is plain text. A skipped contract scenario shows the relaxed point it covers and
 * opens nothing. While the request is queued or running it shows a note instead of rows, so an empty list never reads as
 * a pass. An ended request with no scenario results says that no scenario ran.
 *
 * A package's `test` request, which holds `packageTests`, shows each test as a row of the same list, see
 * docs/reference/ai-authoring-in-studio.md#scenario-results: its outcome tag alone, then its name, its place as a link
 * through `FileAtLine` when `fileAddressOf` gives an address for the file, which opens the file at the line, and its
 * time when the host sent it, all on one line. A failure's message goes under them in the text colour. An ended run with
 * no test says that no test ran. With `titled` false the section has no heading, for a place that is named already, such
 * as the Tests tab. See docs/reference/studio-packages.md#a-packages-files.
 * With `titled` the results are one part, with its heading and line, see docs/reference/ai-authoring-in-studio.md#scenario-results
 * and docs/reference/shell.md#layout.
 */
export function StudioTestResults({
  request,
  scenarioAddressOf,
  fileAddressOf,
  titled = true,
}: {
  request: Pick<StudioRequest, 'kind' | 'status' | 'scenarios' | 'package' | 'packageTests'>
  scenarioAddressOf?: (resourceId: string, path: string) => string
  fileAddressOf?: (file: string, line?: number) => string | undefined
  titled?: boolean
}) {
  const t = useText()
  const pending = request.status === 'queued' || request.status === 'running'
  const scenarios = request.scenarios ?? []
  const packageTests = request.packageTests ?? null
  const isTest = request.kind === 'test'
  const content = pending ? (
    <Typography.Text type="secondary">{t('shell.studio.tests.pending')}</Typography.Text>
  ) : packageTests !== null ? (
    packageTests.length === 0 ? (
      <EmptyState text={t('shell.studio.tests.noPackageTests')} />
    ) : (
      <ResultList>
        {packageTests.map((test, index) => (
          <ResultItem key={`${index}:${test.name}`} outcome={test.outcome}>
            <PackageTestRow test={test} packageId={request.package ?? ''} fileAddressOf={fileAddressOf} />
          </ResultItem>
        ))}
      </ResultList>
    )
  ) : scenarios.length === 0 ? (
    <EmptyState text={t('shell.studio.tests.none')} />
  ) : (
    <ResultList>
      {scenarios.map((scenario) => (
        <ResultItem key={scenario.file} outcome={scenario.outcome}>
          <ScenarioRow scenario={scenario} scenarioAddressOf={scenarioAddressOf} />
        </ResultItem>
      ))}
    </ResultList>
  )
  return (
    <section data-testid="studio-test-results" data-status={request.status}>
      {titled ? (
        <SectionPart
          testName="test-results"
          heading={{
            title: t(isTest ? 'shell.studio.tests.title' : 'shell.studio.tests.contractTitle'),
            line: t(isTest ? 'shell.studio.tests.line' : 'shell.studio.tests.contractLine'),
          }}
        >
          {content}
        </SectionPart>
      ) : (
        content
      )}
    </section>
  )
}

/**
 * The one two-column list of every test result, a package's tests and a request's scenarios alike: the outcome tag in
 * the first column, the rest in the second, so the tags line up. Its rows share the grid through `ResultItem`.
 */
export function ResultList({ children }: { children: ReactNode }) {
  const { spacing } = useDesignTokens()
  return (
    <ul
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'grid',
        gridTemplateColumns: 'max-content minmax(0, 1fr)',
        columnGap: spacing.sm,
      }}
    >
      {children}
    </ul>
  )
}

/**
 * One result of a `ResultList`. Its padding is a compact table's cell padding, as `tableTheme` in `antTheme.ts` sets it,
 * so a result lines up with the tables round it. See docs/reference/ai-authoring-in-studio.md#scenario-results.
 */
function ResultItem({ outcome, children }: { outcome: string; children: ReactNode }) {
  const { spacing } = useDesignTokens()
  return (
    <li
      data-testid="studio-test-result"
      data-outcome={outcome}
      style={{
        display: 'grid',
        gridTemplateColumns: 'subgrid',
        gridColumn: '1 / -1',
        padding: `${spacing.xs}px ${spacing.sm}px`,
      }}
    >
      {children}
    </li>
  )
}

/** The one sentence a failure reads, from its step and message, or null when it has neither. Steps count from 1. */
function failureSentence(scenario: StudioScenarioResult, t: (key: string) => string): string | null {
  const { step, message } = scenario
  if (step !== null && message !== null) {
    return fillText(t('shell.studio.tests.failedAtStep'), { number: step + 1, message })
  }
  if (step !== null) {
    return fillText(t('shell.studio.tests.failedStepOnly'), { number: step + 1 })
  }
  if (message !== null) {
    return fillText(t('shell.studio.tests.failedBecause'), { message })
  }
  return null
}

/** A scenario's two cells in the list's grid: its outcome tag alone, then its name, kind, time and failure sentence. */
function ScenarioRow({
  scenario,
  scenarioAddressOf,
}: {
  scenario: StudioScenarioResult | StudioSkippedScenarioResult
  scenarioAddressOf?: (resourceId: string, path: string) => string
}) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const { colour, spacing } = useDesignTokens()
  if (scenario.outcome === 'skipped') {
    return (
      <>
        <div data-testid="studio-test-result-outcome">
          <StatusTag tone="muted">{t('shell.studio.tests.skipped')}</StatusTag>
        </div>
        <Flex vertical align="flex-start" data-testid="studio-test-result-detail">
          <Typography.Text>{scenario.name}</Typography.Text>
          <Typography.Text type="secondary">
            {fillText(t('shell.studio.tests.relaxedPoint'), { point: scenario.point })}
          </Typography.Text>
        </Flex>
      </>
    )
  }
  const failed = scenario.outcome === 'failed'
  const failure = failed ? failureSentence(scenario, t) : null
  return (
    <>
      <div data-testid="studio-test-result-outcome">
        <StatusTag tone={failed ? 'danger' : 'success'}>
          {t(failed ? 'shell.studio.tests.failed' : 'shell.studio.tests.passed')}
        </StatusTag>
      </div>
      <Flex vertical align="flex-start" data-testid="studio-test-result-detail">
        <Flex gap={spacing.xs} align="center" wrap>
          <ResourceReference
            resource={{ kind: 'scenario', name: scenario.name }}
            file={scenario.file}
            id={scenario.resourceId}
            href={scenarioAddressOf?.(scenario.resourceId, scenario.path ?? '')}
          />
          <Typography.Text style={{ color: colour.textMuted }}>
            {formatDuration(scenario.durationMs, locale, t)}
          </Typography.Text>
        </Flex>
        {failure !== null && <Typography.Text style={{ color: colour.text }}>{failure}</Typography.Text>}
      </Flex>
    </>
  )
}

/** A package test's two cells in the list's grid: its outcome tag alone, then its name, place and time, and its message under them. */
function PackageTestRow({
  test,
  packageId,
  fileAddressOf,
}: {
  test: StudioPackageTestResult
  packageId: string
  fileAddressOf?: (file: string, line?: number) => string | undefined
}) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const { colour, spacing } = useDesignTokens()
  const failed = test.outcome === 'failed'
  const file = test.file === undefined ? null : `packages/${packageId}/${test.file}`
  return (
    <>
      <div data-testid="studio-test-result-outcome">
        <StatusTag tone={failed ? 'danger' : 'success'}>
          {t(failed ? 'shell.studio.tests.failed' : 'shell.studio.tests.passed')}
        </StatusTag>
      </div>
      <Flex vertical align="flex-start" data-testid="studio-test-result-detail">
        <Flex gap={spacing.xs} align="center" wrap>
          <Typography.Text>{test.name}</Typography.Text>
          {file !== null && <FileAtLine file={file} line={test.line} href={fileAddressOf?.(file, test.line)} />}
          {test.durationMs !== undefined && (
            <Typography.Text style={{ color: colour.textMuted }}>
              {formatDuration(test.durationMs, locale, t)}
            </Typography.Text>
          )}
        </Flex>
        {test.message !== null && <Typography.Text style={{ color: colour.text }}>{test.message}</Typography.Text>}
      </Flex>
    </>
  )
}
