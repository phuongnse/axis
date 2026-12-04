import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import {
  controlPlane,
  count,
  estimate,
  filterArgs,
  junitDurations,
  junitParallelism,
  main,
  parseSource,
  readClasses,
  split,
  weigh,
} from './lib/integration-shard.mjs'
import { budgetSeconds, maxShards, mergeDurations } from './lib/shards.mjs'

const testClass = (name, seconds, collection) => ({ name: `N.${name}`, seconds, collection, tests: 1 })

describe('count', () => {
  const four = [testClass('ATests', 10), testClass('BTests', 10), testClass('CTests', 10), testClass('DTests', 10)]

  test('prints the fewest shards whose longest shard fits the budget', () => {
    // Four 10 s classes take 40 s in one shard and 20 s in each of two.
    assert.equal(count(four, 0, 25, 6).total, 2)
    assert.equal(count(four, 0, 45, 6).total, 1)
  })

  test('prints the cap when no count up to the cap fits the budget', () => {
    assert.equal(count(four, 0, 5, 3).total, 3)
  })

  test('names a class that alone takes longer than the budget, and still counts', () => {
    const classes = [testClass('HeavyTests', 30), testClass('LightTests', 5)]
    assert.deepEqual(count(classes, 0, 20, 6), {
      total: 6,
      overBudget: ['Over budget: N.HeavyTests takes about 30 s, longer than the budget of 20 s.'],
    })
  })

  test('names a collection that alone takes longer than the budget by its classes', () => {
    const classes = [testClass('ATests', 15, 'Scratch'), testClass('ZTests', 15, 'Scratch')]
    assert.deepEqual(count(classes, 0, 20, 6), {
      total: 6,
      overBudget: ['Over budget: collection Scratch (N.ATests, N.ZTests) takes about 30 s, longer than the budget of 20 s.'],
    })
  })

  test('names the control plane suite when its seconds alone take longer than the budget', () => {
    assert.deepEqual(count([testClass('PTests', 5)], 25, 20, 6), {
      total: 6,
      overBudget: [`Over budget: ${controlPlane} takes about 25 s, longer than the budget of 20 s.`],
    })
  })

  test('divides the seconds by the parallelism, so four 10 s classes fit one shard at parallelism 2', () => {
    assert.equal(count(four, 0, 25, 6, 2).total, 1)
  })

  test('estimates two 100 s classes at parallelism 2 as 100 s in separate collections and 200 s in one', () => {
    const separate = [testClass('ATests', 100), testClass('BTests', 100)]
    const shared = [testClass('ATests', 100, 'Scratch'), testClass('BTests', 100, 'Scratch')]
    // A shard of separate classes takes 100 s, which fits the 150 s budget. The shared collection takes 200 s
    // whatever the shards, since its classes run one after another.
    assert.deepEqual(count(separate, 0, 150, 6, 2), { total: 1, overBudget: [] })
    assert.equal(count(shared, 0, 150, 6, 2).total, 6)
  })
})

describe('estimate', () => {
  test('is the seconds over the parallelism, or the heaviest collection when that is longer', () => {
    assert.equal(estimate(200, 100, 2), 100)
    assert.equal(estimate(200, 200, 2), 200)
  })
})

describe('parseSource', () => {
  test('finds the test classes of a file with their namespace, collection and number of tests', () => {
    const source = `namespace Axis.Integration.Tests;

[Collection(AdminCellRestoreCheckTests.ScratchTenantCollection)]
public sealed class RemovalTests(Fixture fixture)
{
    [Fact]
    public async Task One() { }

    [Theory]
    [InlineData(1)]
    public void Two(int value) { }
}

internal sealed class Helper { }
`
    assert.deepEqual(parseSource(source), [
      {
        name: 'Axis.Integration.Tests.RemovalTests',
        collection: 'ScratchTenantCollection',
        collectionArgument: 'AdminCellRestoreCheckTests.ScratchTenantCollection',
        tests: 2,
      },
    ])
  })

  test('finds nothing in a file without tests', () => {
    assert.deepEqual(parseSource('namespace N;\npublic sealed class FixtureTests { }\n'), [])
  })
})

describe('split', () => {
  test('puts every class in exactly one shard, the same way on every call', () => {
    const classes = Array.from({ length: 20 }, (_, index) => testClass(`C${index}Tests`, (index * 7) % 13))
    const shards = split(classes, 3)

    assert.deepEqual(shards.flat().sort(), classes.map((c) => c.name).sort())
    assert.deepEqual(split([...classes].reverse(), 3), shards)
  })

  test('gives the heaviest class a shard of its own and balances the rest', () => {
    const classes = [testClass('ScenarioRunnerTests', 300), ...Array.from({ length: 30 }, (_, i) => testClass(`P${i}Tests`, 20))]
    const shards = split(classes, 3)

    assert.deepEqual(shards[0], ['N.ScenarioRunnerTests'])
    assert.deepEqual(shards.slice(1).map((shard) => shard.length), [15, 15])
  })

  test('gives shard 1 fewer classes when it starts with the control plane seconds', () => {
    const classes = Array.from({ length: 30 }, (_, i) => testClass(`P${i}Tests`, 20))
    const shards = split(classes, 3, 200)
    const seconds = shards.map((shard, index) => shard.length * 20 + (index === 0 ? 200 : 0))

    assert.ok(shards[0].length < shards[1].length && shards[0].length < shards[2].length, JSON.stringify(shards))
    assert.ok(Math.max(...seconds) - Math.min(...seconds) <= 20, JSON.stringify(seconds))
  })

  test('keeps the classes of one collection in one shard', () => {
    const classes = [
      testClass('ATests', 10, 'Scratch'),
      testClass('BTests', 10),
      testClass('CTests', 10),
      testClass('ZTests', 10, 'Scratch'),
    ]
    const shards = split(classes, 2)

    assert.ok(shards.some((shard) => shard.includes('N.ATests') && shard.includes('N.ZTests')), JSON.stringify(shards))
  })
})

describe('weigh', () => {
  test('uses measured seconds, else the tests times the median seconds per test', () => {
    const classes = [
      { name: 'A', tests: 2 },
      { name: 'B', tests: 4 },
      { name: 'C', tests: 3 },
    ]
    const weighed = weigh(classes, { A: 10, B: 40 })

    // A takes 5 s per test and B 10 s, so C weighs 3 × 7.5 s.
    assert.deepEqual(
      weighed.map((c) => c.seconds),
      [10, 40, 22.5],
    )
  })

  test('weighs each test one second when nothing was measured', () => {
    assert.deepEqual(
      weigh([{ name: 'A', tests: 3 }], {}).map((c) => c.seconds),
      [3],
    )
  })
})

describe('filterArgs', () => {
  const shards = [['N.ATests'], ['N.BTests', 'N.CTests'], ['N.DTests']]

  test('runs its own classes in every shard but the last', () => {
    assert.deepEqual(filterArgs(shards, 2), ['--filter-class', 'N.BTests', '--filter-class', 'N.CTests'])
  })

  test('runs every class but the other shards’ and the performance tests in the last shard', () => {
    assert.deepEqual(filterArgs(shards, 3), [
      '--filter-not-class',
      '*PerformanceTests',
      '--filter-not-class',
      'N.ATests',
      '--filter-not-class',
      'N.BTests',
      '--filter-not-class',
      'N.CTests',
    ])
  })

  test('refuses a shard without a class, whose empty filter would run every test', () => {
    assert.throws(() => filterArgs([['N.ATests'], []], 2), /Shard 2\/2 has no test class/)
  })
})

describe('durations', () => {
  test('sums the seconds of each class in JUnit files', () => {
    const junit = `<testsuites><testsuite name="t" tests="3">
<testcase classname="N.ATests" name="one" time="1.4" />
<testcase classname="N.ATests" name="two" time="2.2"></testcase>
<testcase classname="N.BTests" name="three" time="5" />
</testsuite></testsuites>`
    assert.deepEqual(junitDurations([junit]), { 'N.ATests': 4, 'N.BTests': 5 })
  })

  test('folds the control plane classes into one entry', () => {
    const junit = `<testsuites><testsuite name="t" tests="3">
<testcase classname="Axis.ControlPlane.Integration.Tests.XTests" name="one" time="1.4" />
<testcase classname="Axis.ControlPlane.Integration.Tests.YTests" name="two" time="2.2" />
<testcase classname="Axis.ControlPlane.Integration.Tests.YTests" name="three" time="5" />
</testsuite></testsuites>`
    assert.deepEqual(junitDurations([junit]), { 'Axis.ControlPlane.Integration.Tests': 9 })
  })

  test('keeps known classes that were not measured and drops classes that no longer exist', () => {
    assert.deepEqual(mergeDurations({ A: 1, B: 2, Gone: 3 }, { A: 10 }, ['A', 'B']), { A: 10, B: 2 })
  })

  test('measures the parallelism over the integration suite alone, so the control plane suite counts on neither side', () => {
    const controlPlaneXml =
      '<testsuite name="/p/Axis.ControlPlane.Integration.Tests.dll" tests="1" time="50">' +
      '<testcase classname="Axis.ControlPlane.Integration.Tests.XTests" name="x" time="50" /></testsuite>'
    const integrationXml =
      '<testsuite name="/p/Axis.Integration.Tests.dll" tests="2" time="100">' +
      '<testcase classname="N.ATests" name="a" time="90" /><testcase classname="N.BTests" name="b" time="60" /></testsuite>'
    assert.equal(junitParallelism([controlPlaneXml, integrationXml]), 1.5)
  })

  test('leaves the scenario suites out of the parallelism on both sides', () => {
    const integrationXml =
      '<testsuite name="/p/Axis.Integration.Tests.dll" tests="2" time="100">' +
      '<testcase classname="N.ATests" name="a" time="90" /><testcase classname="N.BTests" name="b" time="60" /></testsuite>'
    const scenarioXml =
      '<testsuites><testsuite name="PurchaseRequests" tests="1" time="40">' +
      '<testcase classname="PurchaseRequests" name="s" time="40" /></testsuite></testsuites>'
    assert.equal(junitParallelism([integrationXml, scenarioXml]), 1.5)
  })

  test('has no parallelism without an integration suite', () => {
    assert.equal(junitParallelism(['<testcase classname="N.ATests" name="a" time="1" />']), undefined)
  })
})

describe('main', () => {
  const project = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'integration-shard-'))
    const write = (file, name, tests) =>
      writeFileSync(
        path.join(dir, file),
        `namespace N;\npublic sealed class ${name}\n{\n${'    [Fact]\n    public void T() { }\n'.repeat(tests)}}\n`,
      )
    write('ATests.cs', 'ATests', 3)
    write('BTests.cs', 'BTests', 1)
    write('SearchPerformanceTests.cs', 'SearchPerformanceTests', 5)
    mkdirSync(path.join(dir, 'obj'))
    write('obj/CopyTests.cs', 'CopyTests', 9)
    writeFileSync(path.join(dir, 'class-durations.json'), '{}\n')
    return dir
  }

  test('leaves out the performance tests and the build output', () => {
    const dir = project()
    try {
      assert.deepEqual(
        readClasses(dir).map((c) => c.name),
        ['N.ATests', 'N.BTests'],
      )
      assert.equal(main(['--classes', '1/2'], dir), 'N.ATests')
      assert.equal(main(['1/2'], dir), '--filter-class\nN.ATests')
      assert.equal(main(['2/2'], dir), '--filter-not-class\n*PerformanceTests\n--filter-not-class\nN.ATests')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--count prints 1 when the suite fits the budget, and no warning', () => {
    const dir = project()
    try {
      const warnings = []
      assert.equal(main(['--count'], dir, (line) => warnings.push(line)), '1')
      assert.deepEqual(warnings, [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--count prints the cap, and warns about each class over the budget', () => {
    const dir = project()
    try {
      const big = budgetSeconds + 100
      writeFileSync(path.join(dir, 'class-durations.json'), `{ "N.ATests": ${big}, "N.BTests": 5 }\n`)
      const warnings = []
      assert.equal(main(['--count'], dir, (line) => warnings.push(line)), String(maxShards.integration))
      assert.deepEqual(warnings, [`Over budget: N.ATests takes about ${big} s, longer than the budget of ${budgetSeconds} s.`])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--count divides the seconds by the measured parallelism', () => {
    const dir = project()
    try {
      writeFileSync(path.join(dir, 'class-durations.json'), '{ "N.ATests": 500, "N.BTests": 500, "parallelism": 2 }\n')
      assert.equal(main(['--count'], dir), '1')
      writeFileSync(path.join(dir, 'class-durations.json'), '{ "N.ATests": 500, "N.BTests": 500 }\n')
      assert.equal(main(['--count'], dir), '2')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('refuses a malformed shard', () => {
    assert.throws(() => main(['4/3']), /A shard such as 1\/3, not '4\/3'/)
    assert.throws(() => main(['--classes', 'x']), /A shard such as 1\/3/)
  })

  test('rewrites the durations from JUnit files', () => {
    const dir = project()
    try {
      const junit = path.join(dir, 'Axis.Integration.Tests.xml')
      writeFileSync(
        junit,
        '<testcase classname="N.ATests" name="t" time="1" /><testcase classname="N.BTests" name="t" time="7.6" />',
      )
      main(['--durations', junit], dir)
      assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'class-durations.json'), 'utf8')), {
        'N.ATests': 1,
        'N.BTests': 8,
      })
      assert.equal(main(['--classes', '1/2'], dir), 'N.BTests')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('starts shard 1 with the control plane seconds from the durations', () => {
    const dir = project()
    try {
      writeFileSync(path.join(dir, 'class-durations.json'), '{ "N.ATests": 10, "N.BTests": 5, "Axis.ControlPlane.Integration.Tests": 8 }\n')
      assert.equal(main(['--classes', '1/2'], dir), 'N.BTests')
      writeFileSync(path.join(dir, 'class-durations.json'), '{ "N.ATests": 10, "N.BTests": 5 }\n')
      assert.equal(main(['--classes', '1/2'], dir), 'N.ATests')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('keeps the control plane entry when the durations are rewritten', () => {
    const dir = project()
    try {
      const junit = path.join(dir, 'Axis.ControlPlane.Integration.Tests.xml')
      writeFileSync(junit, '<testcase classname="Axis.ControlPlane.Integration.Tests.XTests" name="t" time="8.4" />')
      main(['--durations', junit], dir)
      assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'class-durations.json'), 'utf8')), {
        'Axis.ControlPlane.Integration.Tests': 8,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--durations writes the parallelism beside the class seconds', () => {
    const dir = project()
    try {
      const junit = path.join(dir, 'Axis.Integration.Tests.xml')
      writeFileSync(
        junit,
        '<testsuite name="/p/Axis.Integration.Tests.dll" time="10">' +
          '<testcase classname="N.ATests" name="t" time="1" /><testcase classname="N.BTests" name="t" time="7.6" /></testsuite>',
      )
      main(['--durations', junit], dir)
      assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'class-durations.json'), 'utf8')), {
        'N.ATests': 1,
        'N.BTests': 8,
        parallelism: 0.86,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--durations writes the parallelism of the integration suite alone, with the control plane and scenario files', () => {
    const dir = project()
    try {
      const controlPlane = path.join(dir, 'Axis.ControlPlane.Integration.Tests.xml')
      const integration = path.join(dir, 'Axis.Integration.Tests.xml')
      const scenarios = path.join(dir, 'scenarios-PurchaseRequests.xml')
      writeFileSync(
        controlPlane,
        '<testsuite name="/p/Axis.ControlPlane.Integration.Tests.dll" time="50">' +
          '<testcase classname="Axis.ControlPlane.Integration.Tests.XTests" name="x" time="50" /></testsuite>',
      )
      writeFileSync(
        integration,
        '<testsuite name="/p/Axis.Integration.Tests.dll" time="100">' +
          '<testcase classname="N.ATests" name="a" time="90" /><testcase classname="N.BTests" name="b" time="60" /></testsuite>',
      )
      writeFileSync(
        scenarios,
        '<testsuites><testsuite name="PurchaseRequests" tests="1" time="40">' +
          '<testcase classname="PurchaseRequests" name="s" time="40" /></testsuite></testsuites>',
      )
      main(['--durations', controlPlane, integration, scenarios], dir)
      assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'class-durations.json'), 'utf8')), {
        'Axis.ControlPlane.Integration.Tests': 50,
        'N.ATests': 90,
        'N.BTests': 60,
        parallelism: 1.5,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('splits the real test project into the shards --count prints, each class in one, every shard but the first with classes', () => {
    const total = Number(main(['--count'], undefined, () => {}))
    const shards = Array.from({ length: total }, (_, i) => main(['--classes', `${i + 1}/${total}`]).split('\n').filter(Boolean))
    // Shard 1 may hold no class: it runs the control plane suite, which can outweigh a shard's share alone.
    for (const [i, names] of shards.entries()) if (i > 0) assert.notEqual(names.length, 0, `shard ${i + 1}/${total}`)
    const all = shards.flat()
    assert.equal(new Set(all).size, all.length)
    assert.deepEqual(
      [...all].sort(),
      readClasses().map((c) => c.name),
    )
  })
})
