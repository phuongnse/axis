// Reports on the JUnit XML files written by the test scripts.
//
// Usage: node scripts/test-report.mjs [--results-dir DIR] [--root DIR] [--skipped NAME]... [--duration NAME=SECONDS]... NAME:CWD...
//
// Each suite NAME has its results in DIR/NAME.xml. CWD is the directory, relative to
// the root, that the suite's relative file paths start from. A --duration gives the measured
// time of a suite, which replaces the file's time in the Duration column and in the total. The
// Markdown summary is appended to $GITHUB_STEP_SUMMARY when it is set and printed otherwise. A
// passing run gets one line with the tests passed, the total time and the suites skipped, and its
// per-suite table is collapsed. Otherwise the failed tests come first and the table stays open.
// A test that passed on a later try is flaky. It counts as passed, and the summary lists it with the first
// error of its failed try. Both end with the five slowest test cases. On GitHub Actions every failed test also
// gets an ::error annotation, every flaky test a ::warning one, and every skipped suite a ::notice one, so
// the run's page lists what a check skipped. On stdout, the flaky tests come with their first errors before the
// failure block. That block comes last: each failed test with the first lines of its error, and for a browser
// test the start of its page snapshot, so the end of the output says why a test failed. A suite named by --skipped
// did not run and has no results file. It is reported as skipped. Exits 1 when any other
// suite has failed tests or no results file.
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const entities = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function unescapeXml(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (match, entity) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(parseInt(entity.slice(2), 16))
    if (entity.startsWith('#')) return String.fromCodePoint(parseInt(entity.slice(1), 10))
    return entities[entity] ?? match
  })
}

function parseAttributes(text) {
  const attributes = {}
  for (const match of text.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attributes[match[1]] = unescapeXml(match[2] ?? match[3])
  }
  return attributes
}

const tokenPattern =
  /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g

// Playwright's records of a test that passed on a later try, and of a later failed try of a test that failed.
const flakyTags = new Set(['flakyFailure', 'flakyError'])
const rerunTags = new Set(['rerunFailure', 'rerunError'])

/** Parses a JUnit XML document into its test cases and total duration in seconds. */
export function parseJunit(xml) {
  const tests = []
  let rootTime
  let outerSuiteTime = 0
  let caseTime = 0
  let suiteDepth = 0
  let current
  let inFailure = false
  let inSystemOut = false
  // A flaky record is the failed try of a test that passed on a later try. Only the test's first one is read,
  // and a rerun record is a later failed try of a test that failed on every try, which the failure already counts.
  let flakyDepth = 0
  let capturingFlaky = false
  let rerunDepth = 0

  for (const [, cdata, closing, tag, attributeText, selfClosing, text] of xml.matchAll(tokenPattern)) {
    if (tag === undefined) {
      const content = cdata ?? unescapeXml(text ?? '')
      if (inFailure) current.details += content
      else if (rerunDepth > 0) continue
      else if (flakyDepth > 0) {
        if (capturingFlaky && !inSystemOut) current.flaky.details += content
      } else if (inSystemOut && current) current.output += content
      continue
    }
    if (closing) {
      if (tag === 'testsuite') suiteDepth--
      else if (tag === 'failure' || tag === 'error') inFailure = false
      else if (flakyTags.has(tag)) {
        flakyDepth--
        if (flakyDepth === 0) capturingFlaky = false
      } else if (rerunTags.has(tag)) rerunDepth--
      else if (tag === 'system-out') inSystemOut = false
      else if (tag === 'testcase' && current) {
        tests.push(current)
        current = undefined
      }
      continue
    }

    const attributes = parseAttributes(attributeText)
    const time = Number(attributes.time) || 0
    if (tag === 'testsuites') {
      if (attributes.time !== undefined) rootTime = time
    } else if (tag === 'testsuite') {
      if (suiteDepth === 0) outerSuiteTime += time
      if (!selfClosing) suiteDepth++
    } else if (tag === 'testcase') {
      caseTime += time
      current = {
        name: attributes.name ?? '',
        classname: attributes.classname,
        file: attributes.file,
        line: attributes.line ? Number(attributes.line) : undefined,
        time,
        status: 'passed',
        message: '',
        details: '',
        output: '',
      }
      if (selfClosing) {
        tests.push(current)
        current = undefined
      }
    } else if (tag === 'system-out') {
      inSystemOut = !selfClosing
    } else if (flakyTags.has(tag)) {
      if (!selfClosing) flakyDepth++
      // A flaky test keeps its status as passed. Its first flaky record gives the error of the failed try.
      if (current && !current.flaky) {
        current.flaky = { message: attributes.message ?? '', details: '' }
        capturingFlaky = !selfClosing
      }
    } else if (rerunTags.has(tag)) {
      if (!selfClosing) rerunDepth++
    } else if (current && (tag === 'failure' || tag === 'error')) {
      if (current.status !== 'failed') {
        current.status = 'failed'
        current.message = attributes.message ?? ''
        inFailure = !selfClosing
      }
    } else if (current && tag === 'skipped' && current.status === 'passed') {
      current.status = 'skipped'
    }
  }

  return { tests, time: rootTime ?? (outerSuiteTime || caseTime) }
}

// Stack frames: "in /path/File.cs:line 12" (.NET) and "path/file.ts:12:5" (Node).
const framePattern = / in (\S.*?):line (\d+)|((?:[A-Za-z]:[\\/])?[^\s()'"`<>:]+):(\d+):\d+/g

// extraBases are further directories a relative path may start from, such as the folder of a JUnit file.
function resolveFile(candidate, root, cwd, extraBases = []) {
  const filePath = candidate.replace(/^file:\/\//, '')
  const options = path.isAbsolute(filePath)
    ? [filePath]
    : [
        path.resolve(root, cwd, filePath),
        path.resolve(root, filePath),
        ...extraBases.map((base) => path.resolve(base, filePath)),
      ]
  for (const option of options) {
    const relative = path.relative(root, option)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
    if (relative.split(path.sep).includes('node_modules')) continue
    if (existsSync(option) && statSync(option).isFile()) return relative.split(path.sep).join('/')
  }
  return undefined
}

/** Finds the repository-relative file and line of a failed test, when known. */
export function locateFailure(test, root, cwd) {
  const frames = []
  for (const match of `${test.message}\n${test.details}`.matchAll(framePattern)) {
    const file = resolveFile(match[1] ?? match[3], root, cwd)
    if (file) frames.push({ file, line: Number(match[2] ?? match[4]) })
  }
  if (test.file) {
    const file = resolveFile(test.file, root, cwd)
    if (file) return { file, line: test.line ?? frames.find((frame) => frame.file === file)?.line }
  }
  return frames[0] ?? {}
}

const ansiPattern = /\x1b\[[0-9;]*m/g

/** The lines that say why a test failed: the assertion, its values and the locator. Stack frames,
 * the failure header and the attachment list are left out. A message that starts a Playwright
 * location and title, or whose first line the details repeat, is replaced by the details. */
export function errorText(test) {
  const message = (test.message ?? '').replace(ansiPattern, '').trim()
  const details = (test.details ?? '').replace(ansiPattern, '').trim()
  const firstLine = message.split(/\r?\n/)[0]
  const detailsAlone = /^\S+:\d+:\d+ /.test(message) || (firstLine !== '' && details.includes(firstLine))
  const text = detailsAlone && details !== '' ? details : [message, details].filter((part) => part !== '').join('\n')

  const lines = []
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(attachment #\d+|Error Context:)/.test(line)) break
    if (/^\s*(at |❯ |\d+\) \[)/.test(line)) continue
    if (line.trim() === '' && (lines.length === 0 || lines.at(-1) === '')) continue
    lines.push(line.trimEnd())
  }
  while (lines.at(-1) === '') lines.pop()
  // Lines that a reporter indented as a whole start at the left edge, and their own indent stays.
  const indents = lines.filter((line) => line !== '').map((line) => line.match(/^\s*/)[0].length)
  const indent = indents.length > 0 ? Math.min(...indents) : 0
  return lines.map((line) => line.slice(indent))
}

/** The repository-relative path of a Playwright test's error-context.md, or undefined. Playwright's
 * JUnit file names it as an attachment, relative to that file, and the error text names it relative
 * to the suite's folder. Either path is tried. */
export function findErrorContext(test, root, cwd, junitDir) {
  for (const [, candidate] of (test.output ?? '').matchAll(/\[\[ATTACHMENT\|([^\]]+)\]\]/g)) {
    if (path.basename(candidate) === 'error-context.md') {
      const file = resolveFile(candidate, root, cwd, [junitDir])
      if (file) return file
    }
  }
  const named = /Error Context: (\S+)/.exec(test.details ?? '')
  return named ? resolveFile(named[1], root, cwd, [junitDir]) : undefined
}

/** The body of the first fenced block under a heading that names the page snapshot, or the whole
 * text when there is no such heading. */
export function pageSnapshot(text) {
  const lines = text.split(/\r?\n/)
  const heading = lines.findIndex((line) => /^#+ .*Page snapshot/.test(line))
  const open = heading === -1 ? -1 : lines.findIndex((line, index) => index > heading && /^\s*```/.test(line))
  if (open === -1) return lines
  const close = lines.findIndex((line, index) => index > open && /^\s*```/.test(line))
  return lines.slice(open + 1, close === -1 ? undefined : close)
}

const slowestCount = 5

/** Reads the results of each suite. Suites are "NAME:CWD" strings or { name, cwd } objects.
 * durations maps a suite NAME to its measured seconds, which replace the time in its file. The
 * duration of the report adds up the measured times, or the file times when no suite has one. */
export function buildReport({ suites, resultsDir, root, skipped = [], durations = {} }) {
  const cases = []
  const results = suites.map((suite) => {
    const [name, cwd = '.'] = typeof suite === 'string' ? suite.split(/:(.*)/s) : [suite.name, suite.cwd]
    if (skipped.includes(name)) {
      return {
        name,
        missing: false,
        unaffected: true,
        passed: 0,
        failed: 0,
        skipped: 0,
        duration: 0,
        failures: [],
        flaky: [],
      }
    }
    const file = path.join(resultsDir, `${name}.xml`)
    if (!existsSync(file)) {
      return { name, missing: true, passed: 0, failed: 0, skipped: 0, duration: 0, failures: [], flaky: [] }
    }

    const { tests, time } = parseJunit(readFileSync(file, 'utf8'))
    for (const test of tests) {
      if (test.time > 0) cases.push({ suite: name, name: test.name, time: test.time })
    }
    const count = (status) => tests.filter((test) => test.status === status).length
    // A flaky test passed on a later try, so it counts as passed and fails no check. Its error is the first failed try.
    const flaky = tests
      .filter((test) => test.status === 'passed' && test.flaky)
      .map((test) => ({
        suite: name,
        name: test.name,
        message: (test.flaky.message || test.flaky.details).trim(),
        error: errorText(test.flaky),
        ...locateFailure(
          { ...test, message: test.flaky.message, details: test.flaky.details },
          root,
          cwd || '.',
        ),
      }))
    const failures = tests
      .filter((test) => test.status === 'failed')
      .map((test) => {
        const errorContext = findErrorContext(test, root, cwd || '.', path.dirname(file))
        return {
          suite: name,
          name: test.name,
          message: (test.message || test.details).trim(),
          error: errorText(test),
          snapshot: errorContext
            ? { file: errorContext, lines: pageSnapshot(readFileSync(path.join(root, errorContext), 'utf8')) }
            : undefined,
          ...locateFailure(test, root, cwd || '.'),
        }
      })
    return {
      name,
      missing: false,
      passed: count('passed'),
      failed: failures.length,
      skipped: count('skipped'),
      duration: durations[name] ?? time,
      failures,
      flaky,
    }
  })
  const measured = results.filter((suite) => durations[suite.name] !== undefined)
  const duration =
    measured.length > 0
      ? measured.reduce((total, suite) => total + durations[suite.name], 0)
      : results.reduce((total, suite) => total + suite.duration, 0)
  return {
    suites: results,
    ok: results.every((suite) => !suite.missing && suite.failed === 0),
    duration,
    slowest: cases.sort((a, b) => b.time - a.time).slice(0, slowestCount),
  }
}

export function formatDuration(seconds) {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${Math.round(seconds - minutes * 60)}s`
}

function codeSpan(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  const padding = longest > 0 ? ' ' : ''
  return `${fence}${padding}${text}${padding}${fence}`
}

function codeBlock(text, indent) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return [`${fence}text`, ...text.split(/\r?\n/), fence].map((line) => (line ? indent + line : line)).join('\n')
}

const tableCell = (text) => String(text).replace(/\|/g, '\\|')

function summaryEntries(tests) {
  return tests.flatMap((test) => {
    const location = test.file ? ` (${codeSpan(test.line ? `${test.file}:${test.line}` : test.file)})` : ''
    return [
      `- **${test.suite}**: ${codeSpan(test.name)}${location}`,
      '',
      codeBlock(test.message || '(no message)', '  '),
      '',
    ]
  })
}

function suiteTable(report) {
  const lines = ['| Suite | Passed | Failed | Skipped | Duration |', '| --- | ---: | ---: | ---: | ---: |']
  for (const suite of report.suites) {
    if (suite.unaffected) {
      lines.push(`| ${tableCell(suite.name)} (skipped: not affected by this change) | - | - | - | - |`)
    } else if (suite.missing) {
      lines.push(`| ${tableCell(suite.name)} (missing: no results file) | - | - | - | - |`)
    } else {
      lines.push(
        `| ${tableCell(suite.name)} | ${suite.passed} | ${suite.failed} | ${suite.skipped} | ${formatDuration(suite.duration)} |`,
      )
    }
  }
  return lines
}

function leadLine(report) {
  const passed = report.suites.reduce((total, suite) => total + suite.passed, 0)
  const flaky = report.suites.reduce((total, suite) => total + suite.flaky.length, 0)
  const flakyClause = flaky > 0 ? ` (${flaky} flaky)` : ''
  const skipped = report.suites.filter((suite) => suite.unaffected).length
  const skippedClause =
    skipped > 0 ? `, ${skipped} ${skipped === 1 ? 'suite' : 'suites'} skipped as not affected by this change` : ''
  return `✓ ${passed} ${passed === 1 ? 'test' : 'tests'} passed${flakyClause} in ${formatDuration(report.duration)}${skippedClause}`
}

function slowestTable(tests) {
  return [
    '| Test | Suite | Time |',
    '| --- | --- | ---: |',
    ...tests.map((test) => `| ${tableCell(codeSpan(test.name))} | ${tableCell(test.suite)} | ${formatDuration(test.time)} |`),
  ]
}

/** The Markdown summary. A passing run gets one line, and its per-suite table is collapsed. Otherwise
 * the failed tests come first and the table stays open. Flaky tests are listed after the lead line or the
 * failed tests. Both end with a collapsed list of the slowest tests. */
export function formatSummary(report) {
  const lines = ['## Test results', '']
  const flaky = report.suites.flatMap((suite) => suite.flaky)
  if (report.ok) {
    lines.push(leadLine(report), '')
    if (flaky.length > 0) lines.push('### Flaky tests', '', ...summaryEntries(flaky))
    lines.push('<details><summary>Suites</summary>', '', ...suiteTable(report), '', '</details>')
  } else {
    const failures = report.suites.flatMap((suite) => suite.failures)
    if (failures.length > 0) lines.push('### Failed tests', '', ...summaryEntries(failures))
    if (flaky.length > 0) lines.push('### Flaky tests', '', ...summaryEntries(flaky))
    lines.push(...suiteTable(report))
  }
  if (report.slowest.length > 0) {
    lines.push('', '<details><summary>Slowest tests</summary>', '', ...slowestTable(report.slowest), '', '</details>')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

const escapeData = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C')

/** A workflow command that marks a test at its file and line, with its message as the text. */
function testAnnotation(level, test, fallback) {
  const properties = []
  if (test.file) properties.push(`file=${escapeProperty(test.file)}`)
  if (test.file && test.line) properties.push(`line=${test.line}`)
  properties.push(`title=${escapeProperty(test.name)}`)
  return `::${level} ${properties.join(',')}::${escapeData(test.message || fallback)}`
}

/** GitHub Actions workflow commands: one ::error per failed test or missing results file, one ::warning per
 * flaky test, and one ::notice per suite skipped because the change cannot affect it. */
export function formatAnnotations(report) {
  const lines = []
  for (const suite of report.suites) {
    if (suite.unaffected) {
      const message = `${suite.name} did not run: no file changed since NexKit's commit can affect it.`
      lines.push(`::notice title=${escapeProperty(`${suite.name} skipped`)}::${escapeData(message)}`)
    }
    if (suite.missing) {
      lines.push(`::error title=${escapeProperty(suite.name)}::${escapeData(`${suite.name} wrote no test results.`)}`)
    }
    for (const failure of suite.failures) lines.push(testAnnotation('error', failure, 'Test failed.'))
    for (const test of suite.flaky) {
      lines.push(testAnnotation('warning', test, 'Test failed before it passed on a retry.'))
    }
  }
  return lines
}

const maxBlockCharacters = 12000
const maxErrorLines = 20
const maxSnapshotLines = 40
const maxLineLength = 200
const blockHeader = 'Failed tests, with their causes:'

const clipLine = (line) => (line.length > maxLineLength ? `${line.slice(0, maxLineLength - 3)}...` : line)

/** Lines indented under an entry, with a count of the lines past the limit. */
function indentedLines(lines, indent, limit) {
  const pad = ' '.repeat(indent)
  const kept = lines.slice(0, limit).map((line) => (line ? pad + line : line))
  if (lines.length > limit) kept.push(`${pad}... ${lines.length - limit} more lines`)
  return kept
}

/** A test's title with its location, then the lines of its error. */
function testLines(test) {
  const location = test.file ? ` (${test.line ? `${test.file}:${test.line}` : test.file})` : ''
  const error = test.error?.length ? test.error : ['(no message)']
  return [`- ${test.suite}: ${test.name}${location}`, ...indentedLines(error, 4, maxErrorLines)]
}

function failureLines(failure) {
  const lines = testLines(failure)
  if (failure.snapshot) {
    lines.push(`    Page snapshot (${failure.snapshot.file}):`, ...indentedLines(failure.snapshot.lines, 6, maxSnapshotLines))
  }
  return lines.map(clipLine)
}

const flakyBlockHeader = 'Flaky tests, which passed on their second run:'

/** The flaky tests, each with the error of its first failed try. It is printed before the failure block, so the
 * failure block stays last. Returns no lines when no test was flaky. */
export function formatFlakyBlock(report) {
  const flaky = report.suites.flatMap((suite) => suite.flaky)
  if (flaky.length === 0) return []
  return [flakyBlockHeader, ...flaky.flatMap((test) => testLines(test).map(clipLine))]
}

/** The failure block that ends the output: each failed test with its cause, and a browser test with
 * the start of its page snapshot. A suite that wrote no results file gets one line, listed first.
 * The failed tests follow in suite order and stop at the first one that does not fit within the
 * limit. The first failed test is always shown, cut to fit. A footer counts the failed tests left
 * out. Returns no lines when every test passed and every suite wrote its results. */
export function formatFailureBlock(report, limit = maxBlockCharacters) {
  const failures = report.suites.flatMap((suite) => suite.failures)
  const missing = report.suites.filter((suite) => suite.missing)
  if (failures.length === 0 && missing.length === 0) return []

  const footer = (count) =>
    `... ${count} more failed tests left out to keep this block under ${limit} characters, see the job summary and artifacts/test-results.`
  // The footer is reserved at its longest, so adding it never takes the block over the limit.
  const room = limit - footer(failures.length).length - 1
  const entries = [
    ...missing.map((suite) => ({ failed: false, lines: [`- ${suite.name}: wrote no test results`] })),
    ...failures.map((failure) => ({ failed: true, lines: failureLines(failure) })),
  ]

  const block = [blockHeader]
  let length = blockHeader.length
  let shown = 0
  let stopped = false
  for (const entry of entries) {
    if (stopped) break
    const text = entry.lines.join('\n')
    if (length + 1 + text.length <= room) {
      block.push(...entry.lines)
      length += 1 + text.length
      if (entry.failed) shown++
    } else {
      stopped = true
      if (entry.failed && shown === 0) {
        block.push(...`${text.slice(0, Math.max(0, room - length - 4))}...`.split('\n'))
        shown++
      }
    }
  }
  const left = failures.length - shown
  if (left > 0) block.push(footer(left))
  return block
}

/** Runs the report with command-line arguments and returns the exit code. */
export function main(args, env = process.env, stdout = process.stdout) {
  let resultsDir
  let root = scriptRoot
  const suites = []
  const skipped = []
  const durations = {}
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--results-dir') resultsDir = args[++i]
    else if (args[i] === '--root') root = args[++i]
    else if (args[i] === '--skipped') skipped.push(args[++i])
    else if (args[i] === '--duration') {
      const value = args[++i]
      const separator = value.lastIndexOf('=')
      durations[value.slice(0, separator)] = Number(value.slice(separator + 1))
    } else suites.push(args[i])
  }
  root = path.resolve(root)
  resultsDir = path.resolve(resultsDir ?? path.join(root, 'artifacts/test-results'))
  const report = buildReport({ suites, resultsDir, root, skipped, durations })

  const summary = formatSummary(report)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  else stdout.write(summary)
  if (env.GITHUB_ACTIONS === 'true') {
    for (const line of formatAnnotations(report)) stdout.write(`${line}\n`)
  }
  for (const line of formatFlakyBlock(report)) stdout.write(`${line}\n`)
  for (const line of formatFailureBlock(report)) stdout.write(`${line}\n`)
  return report.ok ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
