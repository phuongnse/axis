// Checks that an assertion in a .NET test shows its cause when it fails.
//
// Usage: node scripts/check-test-assertions.mjs
//
// See docs/testing.md#rules-for-tests. Reads each Assert.True, Assert.False, Assert.Equal and Assert.NotEqual call in the
// .NET test projects, across lines, and prints path:line for each one that a rule refuses. Exits 1 when any exists. The rules:
// - Assert.True or Assert.False over DeepEquals. Use JsonAssert.Equal, which names the first difference.
// - Assert.True or Assert.False with no message over &&, || or a LINQ call, in the folders and files of compoundScope. Assert
//   the values, split the condition, or add a message that prints them.
// - Assert.Equal or Assert.NotEqual against an exit code, a value named Exit, ExitCode, exit or exitCode. Use
//   CommandAssert.Exit or AdminResult.AssertExit, which print the command's output.
// - Assert.True or Assert.False that compares an exit code with == or !=. The same helpers apply.
// The files are the .cs files under tests/, controlplane/tests/ and samples/packages/*Tests/.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// The folders and file name prefixes where a condition with &&, || or a LINQ call and no message is refused. A prefix
// such as tests/Axis.Integration.Tests/A covers the files whose names start with that letter. The rule does not yet
// check the other integration test files. It adds them, then removes this list, see docs/testing.md#rules-for-tests.
export const compoundScope = [
  'controlplane/tests/Axis.ControlPlane.Tests/',
  'samples/packages/PaymentReferences.Tests/',
  'tests/Axis.Admin.Tests/',
  'tests/Axis.Agent.Tests/',
  'tests/Axis.Configuration.Tests/',
  'tests/Axis.Data.Tests/',
  'tests/Axis.Expressions.Tests/',
  'tests/Axis.Hosting.Tests/',
  'tests/Axis.Integration.Tests/A',
  'tests/Axis.Integration.Tests/B',
  'tests/Axis.Integration.Tests/C',
  'tests/Axis.Integration.Tests/D',
  'tests/Axis.Integration.Tests/E',
  'tests/Axis.Integration.Tests/F',
  'tests/Axis.Integration.Tests/G',
  'tests/Axis.Integration.Tests/H',
  'tests/Axis.Integration.Tests/I',
  'tests/Axis.Integration.Tests/J',
  'tests/Axis.Integration.Tests/K',
  'tests/Axis.Integration.Tests/L',
  'tests/Axis.Integration.Tests/M',
  'tests/Axis.Integration.Tests/N',
  'tests/Axis.Integration.Tests/O',
  'tests/Axis.LoadData/',
  'tests/Axis.OpenApiDocument/',
  'tests/Axis.PackageHost.Tests/',
  'tests/Axis.PurchasingStub/',
  'tests/Axis.Server.Tests/',
  'tests/Axis.Tenancy.Tests/',
  'tests/packages/',
]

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
    refuses: (call, filePath) =>
      call.args.length === 1 &&
      compoundScope.some((folder) => filePath.startsWith(folder)) &&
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
    if (startsString(text, i)) {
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
 * Returns [{ method, line, args }] for each Assert.True, Assert.False, Assert.Equal and Assert.NotEqual call in text,
 * outside strings and comments.
 * line is 1-based and counts from the line of "Assert.", and args are the call's arguments split at top-level commas,
 * with the contents of strings and comments blanked.
 */
export function readAssertions(text) {
  const found = []
  const call = /^Assert\.(True|False|Equal|NotEqual)\s*\(/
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
        found.push({ method: match[1], line, args })
        // Scan inside the arguments too, so a lambda that holds an assertion is read as well.
        i += match[0].length
      } else i++
    } else i++
  }
  return found
}

/**
 * Returns path:line: message for each call in the test files that a rule refuses. files is a list of { path, text },
 * with paths relative to the repository root and forward slashes.
 */
export function findProblems(files) {
  const found = []
  for (const file of files) {
    for (const call of readAssertions(file.text)) {
      for (const rule of rules) {
        if (rule.refuses(call, file.path)) {
          found.push(`${file.path}:${call.line}: ${rule.message(call)}`)
          break
        }
      }
    }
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
  const problems = findProblems(files)
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  return problems.length === 0 ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
