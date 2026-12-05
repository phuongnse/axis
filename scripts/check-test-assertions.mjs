// Checks that an assertion in a .NET test shows its cause when it fails.
//
// Usage: node scripts/check-test-assertions.mjs
//
// Checks that an assertion in a .NET test shows its cause when it fails, and that a test checks a problem by its type.
//
// Usage: node scripts/check-test-assertions.mjs
//
// See docs/testing.md#rules-for-tests. Reads each Assert.True, Assert.False, Assert.Equal, Assert.NotEqual, Assert.Contains,
// Assert.DoesNotContain, Assert.StartsWith and Assert.EndsWith call in the .NET test projects, across lines, and prints
// path:line for each one that a rule refuses. Exits 1 when any exists. The rules:
// - Assert.True or Assert.False over DeepEquals. Use JsonAssert.Equal, which names the first difference.
// - Assert.True or Assert.False with no message over &&, || or a LINQ call. Assert the values, split the condition, or add a
//   message that prints them.
// - Assert.Equal or Assert.NotEqual against an exit code, a value named Exit, ExitCode, exit or exitCode. Use
//   CommandAssert.Exit or AdminResult.AssertExit, which print the command's output.
// - Assert.True or Assert.False that compares an exit code with == or !=. The same helpers apply.
// - Assert.Equal, NotEqual, Contains, DoesNotContain, StartsWith or EndsWith that reads a problem's title: the top-level
//   "title" of a body as a string, or the Title of a ProblemDetails. A title nested in another object, such as a record's
//   values.title, passes. Check the problem by its type with ProblemAssert.HasTypeAsync.
// The wording checks are the test methods that check a problem's title on purpose. The list is wordingChecks, below. Lint
// fails on an entry whose file or method is gone, or whose method no longer compares a problem's title.
// The files are the .cs files under tests/, controlplane/tests/ and samples/packages/*Tests/.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// A LINQ or collection call on a value. Assert.Single( and the other xUnit calls are not on this list, so they do not match.
const linqCall =
  /(?<!\bAssert)\.(Any|All|Contains|SequenceEqual|SetEquals|Count|Where|Select|First|FirstOrDefault|Single|SingleOrDefault|Last|Distinct|StartsWith|EndsWith|IsSubsetOf|IsSupersetOf|Overlaps)\s*[(<]/

// An argument that is an exit code: the expression ends in .Exit, .ExitCode, exit or exitCode.
const exitName = /(^|[.\s])(Exit|ExitCode|exit|exitCode)$/
// A condition that compares an exit code with == or != on either side.
const exitComparison = /\b(Exit|ExitCode|exit|exitCode)\s*[!=]=|[!=]=\s*[\w.]*\b(Exit|ExitCode|exit|exitCode)\b/
const exitMessage = (call) =>
  `Assert.${call.method} over an exit code. Use CommandAssert.Exit(expected, actual, output) or AdminResult.AssertExit(expected), which print the command's output.`

const rules = [
  {
    refuses: (call) => ['True', 'False'].includes(call.method) && /\bDeepEquals\b/.test(call.args[0] ?? ''),
    message: (call) =>
      `Assert.${call.method} over DeepEquals. Use JsonAssert.Equal(expected, actual), which names the first difference.`,
  },
  {
    refuses: (call) =>
      call.args.length === 1 &&
      (/&&|\|\|/.test(call.args[0]) || linqCall.test(call.args[0])),
    message: (call) =>
      `Assert.${call.method} with no message over &&, || or a LINQ call. Assert the values with Assert.Contains, Assert.Equal or Assert.Empty, split the condition, or add a message that prints them.`,
  },
  {
    refuses: (call) =>
      ['Equal', 'NotEqual'].includes(call.method) &&
      call.args.length === 2 &&
      call.args.some((arg) => exitName.test(arg.trim())),
    message: exitMessage,
  },
  {
    refuses: (call) => ['True', 'False'].includes(call.method) && exitComparison.test(call.args[0] ?? ''),
    message: exitMessage,
  },
]

const opening = new Set(['(', '[', '{'])
const closing = new Set([')', ']', '}'])

/** Returns the index after the string literal that starts at text[start], a double quote or a $ or @ prefix. */
function skipString(text, start) {
  let i = start
  let interpolated = false
  let verbatim = false
  let dollars = 0
  while (text[i] === '$' || text[i] === '@') {
    if (text[i] === '$') {
      interpolated = true
      dollars++
    } else verbatim = true
    i++
  }
  let quotes = 0
  while (text[i + quotes] === '"') quotes++
  if (quotes >= 3) {
    // A raw string. A run of as many quotes closes it, and a run of $ makes the holes that many braces wide.
    const holeWidth = interpolated ? dollars : 0
    i += quotes
    while (i < text.length) {
      if (text[i] === '"') {
        let run = 0
        while (text[i + run] === '"') run++
        if (run >= quotes) return i + run
        i += run
      } else if (holeWidth > 0 && text[i] === '{') {
        let run = 0
        while (text[i + run] === '{') run++
        if (run >= holeWidth) {
          i = skipHole(text, i + run, holeWidth)
        } else i += run
      } else i++
    }
    return text.length
  }
  if (quotes === 2) return i + 2 // an empty string
  i++
  while (i < text.length) {
    const c = text[i]
    if (!verbatim && c === '\\') {
      i += 2
    } else if (c === '"') {
      if (verbatim && text[i + 1] === '"') i += 2
      else return i + 1
    } else if (interpolated && c === '{') {
      if (text[i + 1] === '{') i += 2
      else i = skipHole(text, i + 1, 1)
    } else i++
  }
  return text.length
}

/** Returns the index after the hole of an interpolated string whose braces open just before text[start]. */
function skipHole(text, start, width) {
  let i = start
  let depth = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '"' || ((c === '$' || c === '@') && /^[$@]*"/.test(text.slice(i, i + 8)))) i = skipString(text, i)
    else if (c === "'") i = skipChar(text, i)
    else if (c === '{') {
      depth++
      i++
    } else if (c === '}') {
      if (depth === 0) {
        let run = 0
        while (text[i + run] === '}' && run < width) run++
        return i + run
      }
      depth--
      i++
    } else i++
  }
  return text.length
}

function skipChar(text, start) {
  let i = start + 1
  while (i < text.length && text[i] !== "'") i += text[i] === '\\' ? 2 : 1
  return i + 1
}

/** Returns the index after the comment that starts at text[start], or start when there is none. */
function skipComment(text, start) {
  if (text[start] !== '/') return start
  if (text[start + 1] === '/') {
    const end = text.indexOf('\n', start)
    return end === -1 ? text.length : end
  }
  if (text[start + 1] === '*') {
    const end = text.indexOf('*/', start + 2)
    return end === -1 ? text.length : end + 2
  }
  return start
}

function startsString(text, i) {
  return text[i] === '"' || ((text[i] === '$' || text[i] === '@') && /^[$@]*"/.test(text.slice(i, i + 8)))
}

/**
 * Returns the argument list of the call whose "(" is at text[open] as { args, end }. Each argument is its text with the
 * contents of strings and comments blanked to spaces, so a rule never matches inside them.
 */
function readArguments(text, open) {
  const args = []
  let current = ''
  let depth = 0
  let i = open + 1
  const blank = (from, to) => text.slice(from, to).replace(/[^\n]/g, ' ')
  while (i < text.length) {
    const c = text[i]
    if (text.startsWith('"title"', i)) {
      // The one plain string kept as text, so the title rule can see a read of "title". Every other string is blanked.
      current += '"title"'
      i += '"title"'.length
    } else if (startsString(text, i)) {
      const end = skipString(text, i)
      current += blank(i, end)
      i = end
    } else if (c === "'") {
      const end = skipChar(text, i)
      current += blank(i, end)
      i = end
    } else if (c === '/' && skipComment(text, i) !== i) {
      const end = skipComment(text, i)
      current += blank(i, end)
      i = end
    } else if (opening.has(c)) {
      depth++
      current += c
      i++
    } else if (closing.has(c)) {
      if (depth === 0) {
        args.push(current)
        return { args, end: i + 1 }
      }
      depth--
      current += c
      i++
    } else if (c === ',' && depth === 0) {
      args.push(current)
      current = ''
      i++
    } else {
      current += c
      i++
    }
  }
  args.push(current)
  return { args, end: text.length }
}

/**
 * Returns [{ method, line, args, index }] for each Assert.True, Assert.False, Assert.Equal, Assert.NotEqual, Assert.Contains,
 * Assert.DoesNotContain, Assert.StartsWith and Assert.EndsWith call in text, outside strings and comments.
 * line is 1-based and counts from the line of "Assert.", index is the offset of "Assert." in text, and args are the call's
 * arguments split at top-level commas, with the contents of strings and comments blanked, except a plain "title".
 */
export function readAssertions(text) {
  const found = []
  const call = /^Assert\.(True|False|Equal|NotEqual|Contains|DoesNotContain|StartsWith|EndsWith)\s*\(/
  let line = 1
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '\n') {
      line++
      i++
    } else if (c === '/' && skipComment(text, i) !== i) {
      const end = skipComment(text, i)
      line += (text.slice(i, end).match(/\n/g) ?? []).length
      i = end
    } else if (startsString(text, i) || c === "'") {
      const end = c === "'" ? skipChar(text, i) : skipString(text, i)
      line += (text.slice(i, end).match(/\n/g) ?? []).length
      i = end
    } else if (c === 'A' && !/[\w.]/.test(text[i - 1] ?? '')) {
      const match = call.exec(text.slice(i, i + 40))
      if (match) {
        const { args, end } = readArguments(text, i + match[0].length - 1)
        found.push({ method: match[1], line, args, index: i })
        // Scan inside the arguments too, so a lambda that holds an assertion is read as well.
        i += match[0].length
      } else i++
    } else i++
  }
  return found
}

// The wording checks: the test methods that check a problem's title on purpose, each with its reason. A call inside a listed
// method is accepted. The list also names the tests that read a title that is not a problem's, such as a stored notification's
// values, because their text has the shape of a problem and no rule can tell them apart. Adding an entry changes the rule, so
// a person approves it. Each entry is { path, method, reason }.
export const wordingChecks = [
  {
    path: 'tests/Axis.Server.Tests/QuotaRefusalTests.cs',
    method: 'The_title_names_the_quota_in_words_and_no_tenant',
    reason: 'The title names the quota in words and no tenant.',
  },
  {
    path: 'tests/Axis.Integration.Tests/ProcessInstanceDetailTests.cs',
    method: 'An_instance_the_user_cannot_see_is_one_404_whatever_the_reason',
    reason: 'A hidden, deleted or unknown instance gives the same title, with no reason.',
  },
  {
    path: 'tests/Axis.Integration.Tests/PackageRunnerRegistrationTests.cs',
    method: 'A_manifest_that_differs_from_the_pin_or_that_no_release_pins_is_a_409_that_names_the_package_and_stores_nothing',
    reason: 'The 409 names the package and its version.',
  },
  {
    path: 'tests/Axis.Hosting.Tests/ProblemTypesTests.cs',
    method: 'A_problem_takes_its_status_and_type_from_the_problem_type',
    reason: 'The builder copies the title it is given into the problem.',
  },
  {
    path: 'tests/Axis.Hosting.Tests/ProblemTypesTests.cs',
    method: 'An_untitled_validation_problem_keeps_the_default_title_of_the_framework',
    reason: 'The builder keeps the framework default title when no title is given.',
  },
  {
    path: 'tests/Axis.Hosting.Tests/ProblemTypesTests.cs',
    method: 'Details_for_an_exception_handler_hold_the_type_and_status',
    reason: 'The builder copies the title it is given into the problem details.',
  },
  {
    path: 'tests/Axis.Integration.Tests/AgentPlanningTests.cs',
    method: 'The_read_route_answers_title_null_while_the_request_is_planning_and_the_stored_title_and_the_plan_object_after_the_plan',
    reason: 'Reads the title of an authoring request, which is not a problem.',
  },
  {
    path: 'tests/Axis.Integration.Tests/ProcessNotifyStepTests.cs',
    method: 'Notify_step_stores_one_row_for_each_user_and_role_recipient_and_moves_on',
    reason: 'Reads the title in the values of a stored notification, which is not a problem.',
  },
  {
    path: 'tests/Axis.Integration.Tests/ProcessRaiseEventStepTests.cs',
    method: 'Raise_event_step_stores_one_occurrence_with_its_evaluated_payload_and_moves_on',
    reason: 'Reads the title in an event payload, which is not a problem.',
  },
  {
    path: 'tests/Axis.Integration.Tests/ModuleConnectorCallTests.cs',
    method: 'Module_process_of_each_application_calls_the_connector_its_slot_maps_to_with_that_connectors_auth_and_writes_the_output',
    reason: 'Reads the title in a connector request body, which is not a problem.',
  },
]

const titleMethods = ['Equal', 'NotEqual', 'Contains', 'DoesNotContain', 'StartsWith', 'EndsWith']

/**
 * Returns true when a title comparison's argument reads a problem's top-level title: .GetProperty("title").GetString(),
 * ["title"] as a string, or .Title of a ProblemDetails. A read nested in another object, such as values.title, is not one.
 */
function problemTitleRead(call, text) {
  if (!titleMethods.includes(call.method)) return false
  return call.args.some(
    (arg) =>
      stringTitleReceivers(arg).some((receiver) => !nestedReceiver(receiver, call.index, text)) ||
      titleMemberReceivers(arg).some((receiver) => problemReceiver(receiver, call.index, text)),
  )
}

/** Returns the text before each read of a title as a string in one argument. */
function stringTitleReceivers(arg) {
  const reads = [
    /\.\s*GetProperty\s*\(\s*"title"\s*\)\s*\.\s*GetString\s*\(\s*\)/g,
    /\[\s*"title"\s*\]\s*[!?]?\s*\.\s*(?:GetValue\s*<\s*string\s*>|ToString)\s*\(\s*\)/g,
  ]
  return reads.flatMap((read) => [...arg.matchAll(read)].map((match) => arg.slice(0, match.index)))
}

/** Returns the text before each .Title member in one argument. */
function titleMemberReceivers(arg) {
  return [...arg.matchAll(/\.\s*Title\b/g)].map((match) => arg.slice(0, match.index))
}

/** Returns the receiver without its trailing null-forgiving or conditional marks. */
const bareReceiver = (receiver) => receiver.trim().replace(/[!?]+$/, '').trim()

/** Returns the name when the receiver is a bare identifier, or undefined. */
const identifierOf = (target) => (/^[A-Za-z_]\w*$/.test(target) ? target : undefined)

/**
 * Returns true when the receiver of a title read is a member, a GetProperty call, an index or .Values, so the title is nested,
 * or a local variable declared from one of those.
 */
function nestedReceiver(receiver, index, text) {
  const target = bareReceiver(receiver)
  if (/GetProperty\([^()]*\)$|\]$|\.Values$/.test(target)) return true
  const name = identifierOf(target)
  if (name === undefined) return false
  const declared = declaredValue(name, index, text)
  return declared !== undefined && /GetProperty\(|EnumerateArray\(|[\w)\]!]\s*\[\s*["\d^]/.test(declared)
}

/** Returns true when the receiver of a .Title member is a ProblemDetails, or a variable declared as one. */
function problemReceiver(receiver, index, text) {
  const target = bareReceiver(receiver)
  if (/\.ProblemDetails$/.test(target)) return true
  const name = identifierOf(target)
  if (name === undefined) return false
  return /ProblemDetails|ProblemAnswer\.Details\(/.test(declaredValue(name, index, text) ?? '')
}

/** Returns the value of the nearest declaration of name before index, or undefined when there is none. */
function declaredValue(name, index, text) {
  const declaration = new RegExp(String.raw`(?:\bvar|[\w<>?.]+)\s+${name}\s*=\s*([^;]*);`, 'g')
  let value
  for (const match of text.slice(0, index).matchAll(declaration)) value = match[1]
  return value
}

/** Returns the name of the last method declared before index, or undefined. */
function enclosingMethod(text, index) {
  let name
  const declaration = /\b(?:public|private|internal|protected)\b[^;{}()=]*?\b([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/g
  for (const match of text.slice(0, index).matchAll(declaration)) name = match[1]
  return name
}

/** Returns the problem with a wording check whose file, method or title comparison is gone, or undefined. */
function staleProblem(entry, files) {
  const file = files.find((candidate) => candidate.path === entry.path)
  if (!file) return `${entry.path}: the wording check ${entry.method} names a file that no longer exists.`
  if (!new RegExp(String.raw`\b${entry.method}\s*\(`).test(file.text)) {
    return `${entry.path}: the wording check ${entry.method} names a method that no longer exists.`
  }
  const compares = readAssertions(file.text).some(
    (call) => problemTitleRead(call, file.text) && enclosingMethod(file.text, call.index) === entry.method,
  )
  if (!compares) {
    return `${entry.path}: the wording check ${entry.method} holds no problem-title comparison. Remove it from the list.`
  }
  return undefined
}

/**
 * Returns path:line: message for each call in the test files that a rule refuses, and for each wording check that is stale.
 * files is a list of { path, text }, with paths relative to the repository root and forward slashes. wordingChecks is a list
 * of { path, method, reason }. It is empty by default, so a caller that checks sample files gets no stale entries. The script
 * passes the real list, see wordingChecks.
 */
export function findProblems(files, wordingChecks = []) {
  const titleRule = {
    refuses: (call, file) =>
      problemTitleRead(call, file.text) &&
      !wordingChecks.some((entry) => entry.path === file.path && entry.method === enclosingMethod(file.text, call.index)),
    message: (call) =>
      `Assert.${call.method} over a problem's title. Check the problem by its type with ProblemAssert.HasTypeAsync(response, type), see docs/testing.md#rules-for-tests. A test that checks a title's wording on purpose goes on the wording checks in scripts/check-test-assertions.mjs.`,
  }
  const allRules = [...rules, titleRule]
  const found = []
  for (const file of files) {
    for (const call of readAssertions(file.text)) {
      for (const rule of allRules) {
        if (rule.refuses(call, file)) {
          found.push(`${file.path}:${call.line}: ${rule.message(call)}`)
          break
        }
      }
    }
  }
  for (const entry of wordingChecks) {
    const stale = staleProblem(entry, files)
    if (stale !== undefined) found.push(stale)
  }
  return found
}

function main() {
  const listed = spawnSync(
    'git',
    [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'tests/*.cs',
      'controlplane/tests/*.cs',
      'samples/packages/*Tests/*.cs',
    ],
    { cwd: scriptRoot, encoding: 'utf8' },
  )
  if (listed.status !== 0) {
    process.stderr.write(listed.stderr)
    return 1
  }
  const files = listed.stdout
    .split('\n')
    .filter((name) => name !== '' && existsSync(path.join(scriptRoot, name)))
    .map((name) => ({ path: name, text: readFileSync(path.join(scriptRoot, name), 'utf8') }))
  const problems = findProblems(files, wordingChecks)
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  return problems.length === 0 ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
