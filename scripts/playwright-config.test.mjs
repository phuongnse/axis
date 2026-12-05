import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { sharedConfig } from '../tests/e2e/playwright.shared.ts'

// The end-to-end and ui configs both spread this shared config, so one test covers the retry of both checks.
describe('sharedConfig', () => {
  test('retries a failed test once on CI and not locally', () => {
    assert.equal(sharedConfig(undefined, { CI: 'true' }).retries, 1)
    assert.equal(sharedConfig(undefined, {}).retries, 0)
  })

  test('forbids test.only on CI and not locally', () => {
    assert.equal(sharedConfig(undefined, { CI: 'true' }).forbidOnly, true)
    assert.equal(sharedConfig(undefined, {}).forbidOnly, false)
  })

  test('writes the JUnit file with the failed tries of a flaky test', () => {
    const junit = sharedConfig('results/e2e.xml', {}).reporter.find(([name]) => name === 'junit')

    assert.deepEqual(junit, ['junit', { outputFile: 'results/e2e.xml', includeRetries: true }])
  })
})
