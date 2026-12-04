// Checks that every test class of the integration test projects reaches a test container, and that every performance
// class is in the performance collection.
//
// Usage: node scripts/check-integration-classes.mjs
//
// The projects are tests/Axis.Integration.Tests and controlplane/tests/Axis.ControlPlane.Integration.Tests. Each one reads
// its own .cs files and the files its .csproj links with Compile Include, since the control plane links two of the
// integration project's files, see docs/testing.md#rules-for-tests.
// A seed is a file that builds a container: new ContainerBuilder, PostgreSqlBuilder or KeycloakBuilder. A file reaches a
// container when it is a seed, or when its text names, as a whole word, a type that a reaching file declares and that is
// not private or file. Prints the lines and exits 1 when
// - a test class, other than a *PerformanceTests class, is in a file that reaches no container, or
// - a *PerformanceTests class has no [Collection(PerformanceTiming.Name)].
// The integration shards never run a *PerformanceTests class, so it needs no container.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isPerformance, parseSource, sources } from './lib/integration-shard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The integration test projects, relative to the repository root. */
export const projects = ['tests/Axis.Integration.Tests', 'controlplane/tests/Axis.ControlPlane.Integration.Tests']

const seed = /new ContainerBuilder\b|\bPostgreSqlBuilder\b|\bKeycloakBuilder\b/
const declaration =
  /^[ \t]*(?:\[[^\]\n]*\]\s*)*((?:(?:public|internal|protected|private|file|sealed|static|abstract|partial|readonly|ref|unsafe|new)\s+)*)(?:class|struct|interface|enum|record(?:\s+(?:struct|class))?)\s+(\w+)/gm

/** The names of the types a C# source declares, except the private and file-local ones. */
export function declaredTypes(text) {
  return [...text.matchAll(declaration)]
    .filter(([, modifiers]) => !/\b(private|file)\b/.test(modifiers))
    .map(([, , name]) => name)
}

/** The paths of the files a .csproj compiles from elsewhere, relative to the repository root, with / separators. */
export function linkedFiles(csprojPath, csprojText) {
  const directory = path.dirname(csprojPath)
  return [...csprojText.matchAll(/<Compile\s+Include="([^"]+)"/g)].map(([, include]) =>
    path
      .relative(root, path.resolve(directory, include.replaceAll('\\', '/')))
      .split(path.sep)
      .join('/'),
  )
}

/** The set of paths of the files that reach a test container, from [{ path, text }]. */
export function reachingFiles(files) {
  const declared = new Map(files.map((file) => [file.path, declaredTypes(file.text)]))
  const reaching = new Set(files.filter((file) => seed.test(file.text)).map((file) => file.path))
  let grew = true
  while (grew) {
    grew = false
    const names = [...reaching].flatMap((reachingPath) => declared.get(reachingPath))
    if (names.length === 0) break
    const named = new RegExp(`\\b(?:${[...new Set(names)].join('|')})\\b`)
    for (const file of files) {
      if (!reaching.has(file.path) && named.test(file.text)) {
        reaching.add(file.path)
        grew = true
      }
    }
  }
  return reaching
}

/** The problem lines of one project's files, given as [{ path, text }]. Each test class gives at most one line. */
export function findProblems(files) {
  const reaching = reachingFiles(files)
  const problems = []
  for (const file of files) {
    for (const testClass of parseSource(file.text)) {
      if (isPerformance(testClass.name)) {
        if (testClass.collectionArgument !== 'PerformanceTiming.Name') {
          problems.push(`${file.path}: ${testClass.name} is not in [Collection(PerformanceTiming.Name)].`)
        }
      } else if (!reaching.has(file.path)) {
        problems.push(
          `${file.path}: ${testClass.name} reaches no test container. A class that needs none lives in the unit test project of the code it tests, see docs/testing.md#rules-for-tests.`,
        )
      }
    }
  }
  return problems
}

/** The files of one project: its own .cs files and the ones its .csproj links, as [{ path, text }]. */
function projectFiles(project) {
  const dir = path.join(root, project)
  const csproj = path.join(dir, `${path.basename(dir)}.csproj`)
  const own = sources(dir).map((file) => path.relative(root, file).split(path.sep).join('/'))
  const linked = linkedFiles(csproj, readFileSync(csproj, 'utf8'))
  return [...new Set([...own, ...linked])].map((file) => ({
    path: file,
    text: readFileSync(path.join(root, file), 'utf8'),
  }))
}

function main() {
  const problems = []
  for (const project of projects) {
    const files = projectFiles(project)
    // A wrong path would find no class and pass, so a project with no class fails.
    if (files.every((file) => parseSource(file.text).length === 0)) {
      process.stderr.write(`${project} has no test class. Check the path in scripts/check-integration-classes.mjs.\n`)
      return 1
    }
    problems.push(...findProblems(files))
  }
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
