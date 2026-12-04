import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { findProblems, linkedFiles, reachingFiles } from './check-integration-classes.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const project = 'controlplane/tests/Axis.ControlPlane.Integration.Tests/Axis.ControlPlane.Integration.Tests.csproj'
const shared = 'tests/Axis.Integration.Tests/PostgreSqlServer.cs'

const file = (filePath, text) => ({ path: filePath, text })

const serverSeed = `namespace Axis.Integration.Tests;

public sealed class Server
{
    public Server() => new PostgreSqlBuilder().Build();
}
`

const dbFixture = `namespace Axis.Integration.Tests;

public sealed class DbFixture : IAsyncLifetime
{
    public Server Server { get; } = new();
}
`

const usesFixture = (name) => `namespace Axis.Integration.Tests;

public sealed class ${name} : IClassFixture<DbFixture>
{
    [Fact]
    public void Reads() { }
}
`

const containerless = (name) => `namespace Axis.Integration.Tests;

public sealed class ${name}
{
    [Fact]
    public void Adds() => Assert.Equal(2, 1 + 1);
}
`

describe('linkedFiles', () => {
  test('returns the compiled files a .csproj links from elsewhere, relative to the repository root', () => {
    const csproj = `<Project>
  <ItemGroup>
    <Compile Include="..\\..\\..\\tests\\Axis.Integration.Tests\\PostgreSqlServer.cs" Link="PostgreSqlServer.cs" />
    <Compile Include="Own.cs" />
  </ItemGroup>
</Project>`
    assert.deepEqual(linkedFiles(path.join(root, project), csproj), [shared, 'controlplane/tests/Axis.ControlPlane.Integration.Tests/Own.cs'])
  })
})

describe('findProblems: test classes', () => {
  test('refuses a test class whose file reaches no container, and names it', () => {
    const problems = findProblems([file('tests/Axis.Integration.Tests/FooTests.cs', containerless('FooTests'))])

    assert.equal(problems.length, 1)
    assert.match(problems[0], /^tests\/Axis\.Integration\.Tests\/FooTests\.cs: Axis\.Integration\.Tests\.FooTests reaches no test container\./)
    assert.match(problems[0], /docs\/testing\.md#rules-for-tests/)
  })

  test('allows a test class whose fixture builds a container in the project', () => {
    const problems = findProblems([
      file('tests/Axis.Integration.Tests/Server.cs', serverSeed),
      file('tests/Axis.Integration.Tests/DbFixture.cs', dbFixture),
      file('tests/Axis.Integration.Tests/BarTests.cs', usesFixture('BarTests')),
    ])

    assert.deepEqual(problems, [])
  })

  test('allows a test class whose only container comes through a linked file', () => {
    const [linked] = linkedFiles(
      path.join(root, project),
      '<Compile Include="..\\..\\..\\tests\\Axis.Integration.Tests\\PostgreSqlServer.cs" Link="PostgreSqlServer.cs" />',
    )
    const postgreSqlServer = `namespace Axis.Integration.Tests;

public sealed class PostgreSqlServer
{
    public PostgreSqlServer() => new PostgreSqlBuilder().Build();
}
`
    const problems = findProblems([
      file(linked, postgreSqlServer),
      file('controlplane/tests/Axis.ControlPlane.Integration.Tests/SignUpTests.cs', usesFixture('SignUpTests').replace('DbFixture', 'PostgreSqlServer')),
    ])

    assert.deepEqual(problems, [])
  })

  test('refuses that test class when the linked file is not compiled into the project', () => {
    const problems = findProblems([
      file('controlplane/tests/Axis.ControlPlane.Integration.Tests/SignUpTests.cs', usesFixture('SignUpTests').replace('DbFixture', 'PostgreSqlServer')),
    ])

    assert.equal(problems.length, 1)
    assert.match(problems[0], /SignUpTests reaches no test container/)
  })

  test('does not count a private or file-local type as a name that reaches a container', () => {
    const containers = `namespace Axis.Integration.Tests;

public sealed class Containers
{
    private sealed record Seed(string Name);

    file sealed class Local { }

    public Task Start() => new ContainerBuilder().Build();
}
`
    const usesSeed = `namespace Axis.Integration.Tests;

public sealed class UsesSeedTests
{
    [Fact]
    public void Names() => Assert.NotNull(new Seed("x"));
}
`
    const problems = findProblems([
      file('tests/Axis.Integration.Tests/Containers.cs', containers),
      file('tests/Axis.Integration.Tests/UsesSeedTests.cs', usesSeed),
    ])

    assert.equal(problems.length, 1)
    assert.match(problems[0], /UsesSeedTests reaches no test container/)
  })

  test('counts a name that appears in a comment', () => {
    const problems = findProblems([
      file('tests/Axis.Integration.Tests/Containers.cs', serverSeed),
      file('tests/Axis.Integration.Tests/CommentTests.cs', containerless('CommentTests').replace('namespace', '// Server is the container.\nnamespace')),
    ])

    assert.deepEqual(problems, [])
  })

  test('reaches a file through a chain of types, one hop at a time', () => {
    const reaching = reachingFiles([
      file('tests/Axis.Integration.Tests/Server.cs', serverSeed),
      file('tests/Axis.Integration.Tests/DbFixture.cs', dbFixture),
      file('tests/Axis.Integration.Tests/BarTests.cs', usesFixture('BarTests')),
      file('tests/Axis.Integration.Tests/FooTests.cs', containerless('FooTests')),
    ])

    assert.deepEqual([...reaching].sort(), [
      'tests/Axis.Integration.Tests/BarTests.cs',
      'tests/Axis.Integration.Tests/DbFixture.cs',
      'tests/Axis.Integration.Tests/Server.cs',
    ])
  })
})

describe('findProblems: performance classes', () => {
  const performance = (collection) => `namespace Axis.Integration.Tests;

${collection}public sealed class SlowPerformanceTests
{
    [Fact]
    public void Measures() { }
}
`

  test('refuses a *PerformanceTests class without the performance collection, and names it', () => {
    const problems = findProblems([file('tests/Axis.Integration.Tests/SlowPerformanceTests.cs', performance(''))])

    assert.deepEqual(problems, [
      'tests/Axis.Integration.Tests/SlowPerformanceTests.cs: Axis.Integration.Tests.SlowPerformanceTests is not in [Collection(PerformanceTiming.Name)].',
    ])
  })

  test('refuses a *PerformanceTests class in another collection', () => {
    const problems = findProblems([
      file('tests/Axis.Integration.Tests/SlowPerformanceTests.cs', performance('[Collection("Other")]\n')),
    ])

    assert.equal(problems.length, 1)
    assert.match(problems[0], /SlowPerformanceTests is not in \[Collection\(PerformanceTiming\.Name\)\]/)
  })

  test('allows a *PerformanceTests class in the performance collection, with no container', () => {
    const problems = findProblems([
      file('tests/Axis.Integration.Tests/SlowPerformanceTests.cs', performance('[Collection(PerformanceTiming.Name)]\n')),
    ])

    assert.deepEqual(problems, [])
  })
})
