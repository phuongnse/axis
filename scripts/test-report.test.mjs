import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  buildReport,
  errorText,
  formatAnnotations,
  formatFailureBlock,
  formatSummary,
  pageSnapshot,
  parseJunit,
} from './test-report.mjs'

const script = fileURLToPath(new URL('./test-report.mjs', import.meta.url))
const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const fixtures = fileURLToPath(new URL('./fixtures/test-report/', import.meta.url))
const root = path.join(fixtures, 'tree')
const suites = ['passing:tests/Sample.Tests', 'failing:web', 'absent:web']

let resultsDir

before(() => {
  // .NET stack traces hold absolute paths, so the failing fixture names the fixture tree.
  resultsDir = mkdtempSync(path.join(tmpdir(), 'test-report-'))
  copyFileSync(path.join(fixtures, 'results/passing.xml'), path.join(resultsDir, 'passing.xml'))
  const failing = readFileSync(path.join(fixtures, 'results/failing.xml'), 'utf8')
  writeFileSync(path.join(resultsDir, 'failing.xml'), failing.replaceAll('__ROOT__', root))
  // The Playwright file names its error-context.md relative to itself, as Playwright does.
  const playwright = readFileSync(path.join(fixtures, 'results/playwright.xml'), 'utf8').replaceAll('__ROOT__', root)
  const errorContext = path.relative(resultsDir, path.join(root, 'tests/e2e/results/sample/error-context.md'))
  writeFileSync(
    path.join(resultsDir, 'playwright.xml'),
    playwright.replaceAll('__ERROR_CONTEXT__', errorContext),
  )
  // A flaky test passed on its second try, and a test that failed on both tries has a rerun record too.
  for (const name of ['flaky', 'rerun']) {
    const xml = readFileSync(path.join(fixtures, `results/${name}.xml`), 'utf8')
    writeFileSync(path.join(resultsDir, `${name}.xml`), xml.replaceAll('__ROOT__', root))
  }
  // The same failure without its attachment line, so the snapshot is found from the error text alone.
  writeFileSync(
    path.join(resultsDir, 'playwright-no-attachment.xml'),
    playwright.replace('[[ATTACHMENT|__ERROR_CONTEXT__]]', ''),
  )
  // A suite whose JUnit time (1,297.8 s) is longer than the time measured for its command (462 s).
  writeFileSync(
    path.join(resultsDir, 'measured.xml'),
    '<testsuites time="1297.8"><testsuite><testcase name="t"/></testsuite></testsuites>',
  )
})

after(() => rmSync(resultsDir, { recursive: true, force: true }))

function runCli(suiteArgs, env = {}) {
  const { GITHUB_ACTIONS, GITHUB_STEP_SUMMARY, ...inherited } = process.env
  return spawnSync(process.execPath, [script, '--results-dir', resultsDir, '--root', root, ...suiteArgs], {
    encoding: 'utf8',
    env: { ...inherited, ...env },
  })
}

describe('parseJunit', () => {
  test('reads test cases, statuses, messages and entities', () => {
    const { tests, time } = parseJunit(readFileSync(path.join(fixtures, 'results/failing.xml'), 'utf8'))

    assert.equal(time, 2.4)
    assert.deepEqual(
      tests.map((t) => [t.name, t.status]),
      [
        ['Sample > adds numbers', 'passed'],
        ['Sample > subtracts numbers', 'failed'],
        ['Sample > divides numbers', 'skipped'],
        ['Sample.Tests.SampleTests.Compares_text', 'failed'],
        ['Sample.Tests.SampleTests.Throws', 'failed'],
      ],
    )
    assert.equal(tests[3].message, 'Assert.Equal() Failure: Strings differ\nExpected: "a<b&c"\nActual:   "x"')
    assert.match(tests[3].details, /SampleTests\.cs:line 12/)
  })

  test('reads a flaky test as passed, with the error of its first try and no output of that try', () => {
    const { tests } = parseJunit(readFileSync(path.join(fixtures, 'results/flaky.xml'), 'utf8'))

    assert.deepEqual(
      tests.map((t) => [t.name, t.status]),
      [
        ['shows the page', 'passed'],
        ['loads the list', 'passed'],
      ],
    )
    assert.equal(tests[0].flaky.message, 'expect(locator).toBeVisible() failed')
    assert.match(tests[0].flaky.details, /Received: <element\(s\) not found>/)
    assert.equal(tests[1].flaky.message, 'page.goto: net::ERR_CONNECTION_RESET')
    assert.match(tests[0].output, /trace\.zip/)
    assert.doesNotMatch(tests[0].output, /error-context/)
  })

  test('reads a test that failed on every try as one failure, and leaves out its rerun records', () => {
    const { tests } = parseJunit(readFileSync(path.join(fixtures, 'results/rerun.xml'), 'utf8'))

    assert.equal(tests.length, 1)
    assert.equal(tests[0].status, 'failed')
    assert.equal(tests[0].flaky, undefined)
    assert.match(tests[0].details, /Received: <element\(s\) not found>/)
    assert.doesNotMatch(tests[0].details, /RERUN-ONLY-LINE/)
  })

  test('sums the outermost suites when the root has no time', () => {
    const xml = '<testsuite time="1"><testsuite time="0.5"><testcase name="a" time="0.5"/></testsuite></testsuite>'
    assert.equal(parseJunit(xml).time, 1)
  })
})

describe('buildReport', () => {
  test('counts a passing suite and its duration', () => {
    const report = buildReport({ suites: ['passing:tests/Sample.Tests'], resultsDir, root })

    assert.equal(report.ok, true)
    assert.deepEqual(report.suites[0], {
      name: 'passing',
      missing: false,
      passed: 2,
      failed: 0,
      skipped: 0,
      duration: 1.5,
      failures: [],
      flaky: [],
    })
    assert.match(formatSummary(report), /^\| passing \| 2 \| 0 \| 0 \| 1\.5s \|$/m)
    assert.deepEqual(formatAnnotations(report), [])
  })

  test('lists failed tests with their message and repository-relative location', () => {
    const report = buildReport({ suites: ['failing:web'], resultsDir, root })

    assert.equal(report.ok, false)
    const [suite] = report.suites
    assert.deepEqual([suite.passed, suite.failed, suite.skipped], [1, 3, 1])
    assert.deepEqual(
      suite.failures.map((f) => [f.name, f.file, f.line]),
      [
        ['Sample > subtracts numbers', 'web/src/sample.test.ts', 3],
        ['Sample.Tests.SampleTests.Compares_text', 'tests/Sample.Tests/SampleTests.cs', 12],
        ['Sample.Tests.SampleTests.Throws', undefined, undefined],
      ],
    )

    const summary = formatSummary(report)
    assert.match(summary, /^\| failing \| 1 \| 3 \| 1 \| 2\.4s \|$/m)
    assert.match(summary, /^### Failed tests$/m)
    assert.match(summary, /^- \*\*failing\*\*: `Sample > subtracts numbers` \(`web\/src\/sample\.test\.ts:3`\)$/m)
    assert.match(summary, /^ {2}expected 1 to be 2 \/\/ Object\.is equality$/m)
    assert.match(
      summary,
      /^- \*\*failing\*\*: `Sample\.Tests\.SampleTests\.Compares_text` \(`tests\/Sample\.Tests\/SampleTests\.cs:12`\)$/m,
    )
    assert.match(summary, /^- \*\*failing\*\*: `Sample\.Tests\.SampleTests\.Throws`$/m)
  })

  test('emits one annotation per failed test', () => {
    const report = buildReport({ suites: ['failing:web'], resultsDir, root })

    assert.deepEqual(formatAnnotations(report), [
      '::error file=web/src/sample.test.ts,line=3,title=Sample > subtracts numbers::expected 1 to be 2 // Object.is equality',
      '::error file=tests/Sample.Tests/SampleTests.cs,line=12,title=Sample.Tests.SampleTests.Compares_text::' +
        'Assert.Equal() Failure: Strings differ%0AExpected: "a<b&c"%0AActual:   "x"',
      '::error title=Sample.Tests.SampleTests.Throws::Boom, 100%25 broken',
    ])
  })

  test('counts a flaky test as passed and lists it with its first error and location, not as a failure', () => {
    const report = buildReport({ suites: ['flaky:tests/e2e'], resultsDir, root })

    assert.equal(report.ok, true)
    const [suite] = report.suites
    assert.deepEqual([suite.passed, suite.failed, suite.skipped], [2, 0, 0])
    assert.deepEqual(suite.failures, [])
    assert.deepEqual(
      suite.flaky.map((f) => [f.name, f.file, f.line]),
      [
        ['shows the page', 'tests/e2e/specs/sample.spec.ts', 3],
        ['loads the list', 'tests/e2e/specs/sample.spec.ts', 7],
      ],
    )
    assert.equal(suite.flaky[0].message, 'expect(locator).toBeVisible() failed')
    assert.ok(suite.flaky[0].error.includes('Received: <element(s) not found>'))
    assert.ok(suite.flaky[0].error.every((line) => !/^\s*at /.test(line)))
    assert.equal('snapshot' in suite.flaky[0], false)
  })

  test('counts a test that failed on every try as one failure, with no flaky test', () => {
    const report = buildReport({ suites: ['rerun:tests/e2e'], resultsDir, root })

    assert.equal(report.ok, false)
    const [suite] = report.suites
    assert.deepEqual([suite.passed, suite.failed, suite.flaky], [0, 1, []])
    assert.deepEqual(
      suite.failures.map((f) => [f.name, f.file, f.line]),
      [['saves the request', 'tests/e2e/specs/sample.spec.ts', 11]],
    )
    assert.deepEqual(formatAnnotations(report), [
      '::error file=tests/e2e/specs/sample.spec.ts,line=11,title=saves the request::expect(locator).toBeVisible() failed',
    ])
  })

  test('reads the error of a failed Playwright test and the start of its page snapshot', () => {
    const [failure] = buildReport({ suites: ['playwright:tests/e2e'], resultsDir, root }).suites[0].failures

    assert.deepEqual([failure.file, failure.line], ['tests/e2e/specs/sample.spec.ts', 3])
    assert.ok(failure.error.includes('Expected: visible'))
    assert.ok(failure.error.includes('Received: <element(s) not found>'))
    assert.ok(failure.error.every((line) => !/^\s*at /.test(line)))
    assert.deepEqual([failure.snapshot.file, failure.snapshot.lines.length], ['tests/e2e/results/sample/error-context.md', 50])
  })

  test('finds the page snapshot from the error text when the attachment line is missing', () => {
    const [failure] = buildReport({ suites: ['playwright-no-attachment:tests/e2e'], resultsDir, root }).suites[0].failures

    assert.equal(failure.snapshot.file, 'tests/e2e/results/sample/error-context.md')
  })

  test('gives a failed test no snapshot when it attaches no error context', () => {
    const [failure] = buildReport({ suites: ['failing:web'], resultsDir, root }).suites[0].failures

    assert.equal(failure.snapshot, undefined)
  })

  test('marks a suite without a results file as missing', () => {
    const report = buildReport({ suites: ['absent:web'], resultsDir, root })

    assert.equal(report.ok, false)
    assert.equal(report.suites[0].missing, true)
    assert.match(formatSummary(report), /^\| absent \(missing: no results file\) \| - \| - \| - \| - \|$/m)
  })

  test('shows the measured duration of a suite in place of its JUnit time', () => {
    const report = buildReport({ suites: ['measured:web'], resultsDir, root, durations: { measured: 462 } })

    assert.equal(report.suites[0].duration, 462)
    assert.match(formatSummary(report), /^\| measured \| 1 \| 0 \| 0 \| 7m 42s \|$/m)
  })

  test('leads a passing run with one line and collapses its table', () => {
    const summary = formatSummary(
      buildReport({ suites: ['passing:tests/Sample.Tests', 'absent:web'], resultsDir, root, skipped: ['absent'] }),
    )

    assert.equal(summary.split('\n')[2], '✓ 2 tests passed in 1.5s, 1 suite skipped as not affected by this change')
    assert.match(summary, /<details><summary>Suites<\/summary>\n\n\| Suite \|[\s\S]*?\n\n<\/details>/)
  })

  test('counts the flaky tests in the one line of a passing run, and lists them after it', () => {
    const summary = formatSummary(
      buildReport({ suites: ['passing:tests/Sample.Tests', 'flaky:tests/e2e'], resultsDir, root }),
    )
    const lines = summary.split('\n')

    assert.equal(lines[2], '✓ 4 tests passed (2 flaky) in 5.5s')
    assert.equal(lines[4], '### Flaky tests')
    assert.match(summary, /^- \*\*flaky\*\*: `shows the page` \(`tests\/e2e\/specs\/sample\.spec\.ts:3`\)$/m)
    assert.match(summary, /^ {2}expect\(locator\)\.toBeVisible\(\) failed$/m)
    assert.ok(summary.indexOf('### Flaky tests') < summary.indexOf('<details><summary>Suites</summary>'))
  })

  test('lists the flaky tests after the failed tests of a failing run', () => {
    const summary = formatSummary(buildReport({ suites: ['failing:web', 'flaky:tests/e2e'], resultsDir, root }))

    assert.ok(summary.indexOf('### Failed tests') < summary.indexOf('### Flaky tests'))
    assert.ok(summary.indexOf('### Flaky tests') < summary.indexOf('| Suite |'))
    assert.match(summary, /^\| flaky \| 2 \| 0 \| 0 \| 4\.0s \|$/m)
  })

  test('emits one warning per flaky test, beside the errors of failed tests', () => {
    assert.deepEqual(formatAnnotations(buildReport({ suites: ['flaky:tests/e2e'], resultsDir, root })), [
      '::warning file=tests/e2e/specs/sample.spec.ts,line=3,title=shows the page::expect(locator).toBeVisible() failed',
      '::warning file=tests/e2e/specs/sample.spec.ts,line=7,title=loads the list::page.goto: net::ERR_CONNECTION_RESET',
    ])
  })

  test('totals the measured times, or the file times when no suite has one', () => {
    const measured = buildReport({
      suites: ['passing:tests/Sample.Tests', 'absent:web'],
      resultsDir,
      root,
      skipped: ['absent'],
      durations: { passing: 462 },
    })
    assert.equal(
      formatSummary(measured).split('\n')[2],
      '✓ 2 tests passed in 7m 42s, 1 suite skipped as not affected by this change',
    )

    const unmeasured = buildReport({ suites: ['passing:tests/Sample.Tests'], resultsDir, root })
    assert.equal(formatSummary(unmeasured).split('\n')[2], '✓ 2 tests passed in 1.5s')
  })

  test('leaves a suite without a measured time out of the total', () => {
    const report = buildReport({
      suites: ['measured:web', 'passing:tests/Sample.Tests'],
      resultsDir,
      root,
      durations: { measured: 462 },
    })

    assert.equal(report.duration, 462)
    assert.equal(formatSummary(report).split('\n')[2], '✓ 3 tests passed in 7m 42s')
  })

  test('lists the failed tests before an open table when a suite failed', () => {
    const summary = formatSummary(buildReport({ suites: ['failing:web'], resultsDir, root }))

    assert.ok(summary.indexOf('### Failed tests') < summary.indexOf('| Suite |'))
    assert.doesNotMatch(summary, /<details><summary>Suites|✓/)
  })

  test('shows an open table with no total when a suite wrote no results', () => {
    const summary = formatSummary(buildReport({ suites: ['absent:web'], resultsDir, root }))

    assert.match(summary, /^\| absent \(missing: no results file\) \| - \| - \| - \| - \|$/m)
    assert.doesNotMatch(summary, /<details><summary>Suites|✓|Slowest tests/)
  })

  test('lists the five slowest test cases of the run, slowest first', () => {
    const report = buildReport({ suites: ['passing:tests/Sample.Tests', 'failing:web'], resultsDir, root })

    assert.deepEqual(
      report.slowest.map((t) => [t.suite, t.name, t.time]),
      [
        ['failing', 'Sample.Tests.SampleTests.Compares_text', 1.25],
        ['passing', 'Sample.Tests.SampleTests.First_passes', 0.9],
        ['passing', 'Sample.Tests.SampleTests.Second_passes', 0.6],
        ['failing', 'Sample > adds numbers', 0.5],
        ['failing', 'Sample > subtracts numbers', 0.25],
      ],
    )
    const summary = formatSummary(report)
    const slowest = summary.slice(summary.indexOf('<details><summary>Slowest tests</summary>'))
    assert.match(slowest, /^\| `Sample\.Tests\.SampleTests\.Compares_text` \| failing \| 1\.3s \|$/m)
    assert.doesNotMatch(slowest, /Throws/)
  })
})

describe('errorText, pageSnapshot and formatFailureBlock', () => {
  test('keeps the assertion and drops the stack frames, the failure header and the attachments', () => {
    const lines = errorText({
      message: 'Error: boom',
      details:
        '\u001b[31m  1) [chromium] › a.spec.ts:1:1 › t\u001b[39m\n  Error: boom\n  Expected: 1\n    at x.ts:1:1\n' +
        '  Received: 2\n\nattachment #1: trace\nError Context: results/x.md',
    })

    assert.deepEqual(lines, ['Error: boom', 'Expected: 1', 'Received: 2'])
  })

  test('uses the message of a .NET failure, whose details hold only stack frames', () => {
    const lines = errorText({
      message: 'Assert.Equal() Failure\nExpected: 1',
      details: '   at Sample.Tests.Run() in /x/Sample.cs:line 3',
    })

    assert.deepEqual(lines, ['Assert.Equal() Failure', 'Expected: 1'])
  })

  test('reads the body of the fenced block under the page snapshot heading', () => {
    assert.deepEqual(pageSnapshot('# Error details\n\n```\nx\n```\n\n# Page snapshot\n\n```yaml\n- a\n- b\n```\n'), [
      '- a',
      '- b',
    ])
    assert.deepEqual(pageSnapshot('plain\ntext'), ['plain', 'text'])
  })

  test('lists each failed test with its error as plain text and cuts a long error to 20 lines', () => {
    const failures = [{ suite: 's', name: 't', error: Array.from({ length: 25 }, (_, i) => `line ${i + 1}`) }]
    const lines = formatFailureBlock({ suites: [{ name: 's', missing: false, failures }] })

    assert.equal(lines[0], 'Failed tests, with their causes:')
    assert.equal(lines[1], '- s: t')
    assert.ok(lines.includes('    line 20'))
    assert.ok(!lines.includes('    line 21'))
    assert.equal(lines.at(-1), '    ... 5 more lines')
    assert.deepEqual(formatFailureBlock(buildReport({ suites: ['passing:tests/Sample.Tests'], resultsDir, root })), [])
  })

  test('keeps the block under 12,000 characters and counts the failed tests it leaves out', () => {
    const failures = Array.from({ length: 60 }, (_, i) => ({ suite: 's', name: `test ${i}`, error: ['x'.repeat(400)] }))
    const lines = formatFailureBlock({ suites: [{ name: 's', missing: false, failures }] })

    assert.ok(lines.join('\n').length <= 12000)
    const shown = lines.filter((line) => line.startsWith('- s: ')).length
    const left = /^\.\.\. (\d+) more failed tests left out to keep this block under 12000 characters/.exec(lines.at(-1))
    assert.ok(shown > 1)
    assert.equal(shown + Number(left[1]), 60)
  })

  test('cuts a first failed test that is longer than the block, and shows it', () => {
    const failure = {
      suite: 's',
      name: 't',
      error: Array.from({ length: 20 }, () => 'e'.repeat(200)),
      snapshot: { file: 'tests/e2e/results/x.md', lines: Array.from({ length: 40 }, () => 's'.repeat(200)) },
    }
    const lines = formatFailureBlock({ suites: [{ name: 's', missing: false, failures: [failure] }] })
    const block = lines.join('\n')

    assert.ok(block.length <= 12000)
    assert.deepEqual(lines.slice(0, 2), ['Failed tests, with their causes:', '- s: t'])
    assert.ok(block.endsWith('...'))
    assert.doesNotMatch(block, /left out/)
  })
})

describe('command line', () => {
  test('prints the summary and exits 0 when every suite passed', () => {
    const result = runCli(['passing:tests/Sample.Tests'])

    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^\| passing \| 2 \| 0 \| 0 \| 1\.5s \|$/m)
    assert.doesNotMatch(result.stdout, /::error/)
  })

  test('reports a --skipped suite as skipped, with a notice and exit 0', () => {
    const report = buildReport({
      suites: ['passing:tests/Sample.Tests', 'absent:web'],
      resultsDir,
      root,
      skipped: ['absent'],
    })

    assert.equal(report.ok, true)
    assert.match(formatSummary(report), /^\| absent \(skipped: not affected by this change\) \| - \| - \| - \| - \|$/m)
    const notice =
      "::notice title=absent skipped::absent did not run: no file changed since NexKit's commit can affect it."
    assert.deepEqual(formatAnnotations(report), [notice])

    const result = runCli(['--skipped', 'absent', 'passing:tests/Sample.Tests', 'absent:web'], {
      GITHUB_ACTIONS: 'true',
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /absent \(skipped: not affected by this change\)/)
    assert.doesNotMatch(result.stdout, /::error/)
    assert.ok(result.stdout.split('\n').includes(notice), result.stdout)

    assert.doesNotMatch(runCli(['--skipped', 'absent', 'passing:tests/Sample.Tests', 'absent:web']).stdout, /::notice/)
  })

  test('shows a --duration in place of the JUnit time of its suite', () => {
    const result = runCli(['--duration', 'measured=462', 'measured:web'])

    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^\| measured \| 1 \| 0 \| 0 \| 7m 42s \|$/m)
  })

  test('exits 1 when a suite failed or is missing', () => {
    assert.equal(runCli(['passing:tests/Sample.Tests', 'failing:web']).status, 1)
    assert.equal(runCli(['passing:tests/Sample.Tests', 'absent:web']).status, 1)
  })

  test('appends the summary to GITHUB_STEP_SUMMARY and prints annotations on GitHub Actions', () => {
    const summaryFile = path.join(resultsDir, 'summary.md')
    writeFileSync(summaryFile, '# Earlier step\n')

    const result = runCli(suites, { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summaryFile })

    assert.equal(result.status, 1, result.stderr)
    const summary = readFileSync(summaryFile, 'utf8')
    assert.ok(summary.startsWith('# Earlier step\n## Test results\n'))
    assert.match(summary, /^\| absent \(missing: no results file\) \| - \| - \| - \| - \|$/m)
    assert.doesNotMatch(result.stdout, /Test results|\| Suite \|/)
    assert.deepEqual(result.stdout.trimEnd().split('\n'), [
      '::error file=web/src/sample.test.ts,line=3,title=Sample > subtracts numbers::expected 1 to be 2 // Object.is equality',
      '::error file=tests/Sample.Tests/SampleTests.cs,line=12,title=Sample.Tests.SampleTests.Compares_text::' +
        'Assert.Equal() Failure: Strings differ%0AExpected: "a<b&c"%0AActual:   "x"',
      '::error title=Sample.Tests.SampleTests.Throws::Boom, 100%25 broken',
      '::error title=absent::absent wrote no test results.',
      'Failed tests, with their causes:',
      '- absent: wrote no test results',
      '- failing: Sample > subtracts numbers (web/src/sample.test.ts:3)',
      '    AssertionError: expected 1 to be 2 // Object.is equality',
      '- failing: Sample.Tests.SampleTests.Compares_text (tests/Sample.Tests/SampleTests.cs:12)',
      '    Assert.Equal() Failure: Strings differ',
      '    Expected: "a<b&c"',
      '    Actual:   "x"',
      '- failing: Sample.Tests.SampleTests.Throws',
      '    Boom, 100% broken',
    ])
  })

  test('ends the output with the causes of a failed xUnit test and a failed Vitest test', () => {
    const result = runCli(['failing:web'])

    assert.equal(result.status, 1, result.stderr)
    const lines = result.stdout.trimEnd().split('\n')
    assert.deepEqual(lines.slice(lines.indexOf('Failed tests, with their causes:')), [
      'Failed tests, with their causes:',
      '- failing: Sample > subtracts numbers (web/src/sample.test.ts:3)',
      '    AssertionError: expected 1 to be 2 // Object.is equality',
      '- failing: Sample.Tests.SampleTests.Compares_text (tests/Sample.Tests/SampleTests.cs:12)',
      '    Assert.Equal() Failure: Strings differ',
      '    Expected: "a<b&c"',
      '    Actual:   "x"',
      '- failing: Sample.Tests.SampleTests.Throws',
      '    Boom, 100% broken',
    ])
    assert.doesNotMatch(result.stdout, /System\.Reflection/)
  })

  test('ends the output with the block of a failed Playwright test, which holds its snapshot', () => {
    const result = runCli(['playwright:tests/e2e'])

    assert.equal(result.status, 1, result.stderr)
    const lines = result.stdout.trimEnd().split('\n')
    const start = lines.indexOf('Failed tests, with their causes:')
    assert.ok(start > lines.findIndex((line) => line.startsWith('| Suite |')), result.stdout)
    const block = lines.slice(start)
    assert.ok(block.includes('    Expected: visible'), result.stdout)
    assert.ok(block.includes('    Received: <element(s) not found>'), result.stdout)
    assert.ok(block.includes('    Page snapshot (tests/e2e/results/sample/error-context.md):'), result.stdout)
    assert.ok(block.includes('      - main [ref=e1]:'), result.stdout)
    assert.ok(block.includes('        - row "Request 39" [ref=e39]'), result.stdout)
    assert.ok(!block.includes('        - row "Request 40" [ref=e40]'), result.stdout)
    assert.equal(lines.at(-1), '      ... 10 more lines')
    assert.ok(block.every((line) => !/^\s*at /.test(line)), result.stdout)
  })

  test('finds the snapshot of a failed Playwright test from its error text when the attachment is missing', () => {
    const result = runCli(['playwright-no-attachment:tests/e2e'])

    assert.ok(result.stdout.includes('    Page snapshot (tests/e2e/results/sample/error-context.md):'), result.stdout)
  })

  test('exits 0 for a flaky test and prints its warning and first error before the failure block', () => {
    const summaryFile = path.join(resultsDir, 'flaky-summary.md')

    const result = runCli(['flaky:tests/e2e'], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summaryFile })

    assert.equal(result.status, 0, result.stderr)
    assert.match(readFileSync(summaryFile, 'utf8'), /^### Flaky tests$/m)
    const lines = result.stdout.trimEnd().split('\n')
    assert.deepEqual(lines.slice(0, 3), [
      '::warning file=tests/e2e/specs/sample.spec.ts,line=3,title=shows the page::expect(locator).toBeVisible() failed',
      '::warning file=tests/e2e/specs/sample.spec.ts,line=7,title=loads the list::page.goto: net::ERR_CONNECTION_RESET',
      'Flaky tests, which passed on their second run:',
    ])
    assert.deepEqual(lines.slice(3, 5), [
      '- flaky: shows the page (tests/e2e/specs/sample.spec.ts:3)',
      '    Error: expect(locator).toBeVisible() failed',
    ])
    assert.ok(lines.every((line) => !/^\s*at |Failed tests|Page snapshot/.test(line)), result.stdout)
  })

  test('exits 1 for a test that failed on both tries and prints no flaky list', () => {
    const summaryFile = path.join(resultsDir, 'rerun-summary.md')

    const result = runCli(['rerun:tests/e2e'], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summaryFile })

    assert.equal(result.status, 1, result.stderr)
    assert.doesNotMatch(result.stdout, /::warning|Flaky tests/)
    assert.ok(result.stdout.includes('Failed tests, with their causes:'), result.stdout)
    assert.ok(!result.stdout.includes('RERUN-ONLY-LINE'), result.stdout)
  })

  test('prints no failed tests list when every test passed on GitHub Actions', () => {
    const summaryFile = path.join(resultsDir, 'passing-summary.md')

    const result = runCli(['passing:tests/Sample.Tests'], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summaryFile })

    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout, /Failed tests/)
    assert.equal(result.stdout.trim(), '')
  })
})

describe('scripts/lib/test-results.sh', () => {
  // Sources the library in bash with a clock that the test sets, so no test asserts on real time. The
  // suite web-2 moves the fake clock on by 462 s while its command fails. scenarios-x is registered with
  // expect_suite and writes its JUnit file, which says 100 s, after that.
  function runLibrary(clock) {
    const { GITHUB_ACTIONS, GITHUB_STEP_SUMMARY, ...inherited } = process.env
    const dir = mkdtempSync(path.join(tmpdir(), 'test-results-'))
    try {
      const script = `set -euo pipefail
source scripts/lib/test-results.sh
now=1000000000000000
${clock}
slow() {
  now=$((now + 462000000))
  echo '<testsuites time="1297.8"><testsuite><testcase name="t"/></testsuite></testsuites>' > "$results_dir/web-2.xml"
  return 1
}
run_suite web-2 web slow
expect_suite scenarios-x .
echo '<testsuites time="100"><testsuite><testcase name="s"/></testsuite></testsuites>' > "$results_dir/scenarios-x.xml"
finish_report
`
      return spawnSync('bash', ['-c', script], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...inherited, AXIS_TEST_RESULTS_DIR: dir },
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  test('shows the time that a failing suite command took, and exits 1', () => {
    const result = runLibrary('suite_clock() { echo "$now"; }')

    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stdout, /^\| web-2 \| 1 \| 0 \| 0 \| 7m 42s \|$/m)
  })

  test('shows the JUnit time of a suite registered with expect_suite', () => {
    const result = runLibrary('suite_clock() { echo "$now"; }')

    assert.match(result.stdout, /^\| scenarios-x \| 1 \| 0 \| 0 \| 1m 40s \|$/m)
  })

  test('shows the JUnit time of a suite when bash gives no clock', () => {
    const result = runLibrary('suite_clock() { :; }')

    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stdout, /^\| web-2 \| 1 \| 0 \| 0 \| 21m 38s \|$/m)
  })
})
