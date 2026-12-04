import { describe, expect, it } from 'vitest'

// A wait with no time-out of its own uses the one that web/src/test/setup.ts sets once, see docs/testing.md#rules-for-tests.
// A test file or a helper that defines a constant holding a time-out would give its waits another one, so this test names each such file.
const timeoutConstant = /\bconst\s+\w+\s*=\s*\{\s*timeout\s*:/

// A wait passes no time-out of its own. The design system's state previews keep longer ones, until they leave Vitest,
// see docs/testing.md#rules-for-tests. Process data such as `timeout: 'PT30S'` is not a number, so it does not match.
const inlineTimeout = /\btimeout\s*:\s*\d/

describe('wait time-outs', () => {
  const sources = import.meta.glob(['../**/*.test.{ts,tsx}', './*.{ts,tsx}', '!./waitTimeouts.test.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>

  it('finds the test files and the helpers', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100)
    expect(Object.keys(sources).filter((file) => file.endsWith('entityFields.ts'))).not.toEqual([])
  })

  it('catches a constant that holds a time-out, and not an inline one', () => {
    expect(timeoutConstant.test('const slow = { timeout: 5000 }')).toBe(true)
    expect(timeoutConstant.test('  const wait = {timeout: 1}')).toBe(true)
    expect(timeoutConstant.test("findByRole('x', {}, { timeout: 5000 })")).toBe(false)
  })

  it('has no test file or helper that defines a time-out constant', () => {
    const files = Object.entries(sources)
      .filter(([, text]) => timeoutConstant.test(text))
      .map(([file]) => file)
    expect(files, 'Files that define a wait time-out constant, which setup.ts already sets').toEqual([])
  })

  it('catches a number written as a time-out, and not process data', () => {
    expect(inlineTimeout.test("findByRole('x', {}, { timeout: 5000 })")).toBe(true)
    expect(inlineTimeout.test('  timeout: 4000,')).toBe(true)
    expect(inlineTimeout.test("timeout: 'PT30S'")).toBe(false)
    expect(inlineTimeout.test('timeout: { after: 5000 }')).toBe(false)
  })

  it('has no wait with a time-out of its own outside the design system', () => {
    const files = Object.entries(sources)
      .filter(([file, text]) => !file.startsWith('../designSystem/') && inlineTimeout.test(text))
      .map(([file]) => file)
    expect(
      files,
      'Files that pass a time-out to a wait, which uses the shared one, see docs/testing.md#rules-for-tests',
    ).toEqual([])
  })
})
