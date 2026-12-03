import { describe, expect, it } from 'vitest'

// A wait with no time-out of its own uses the one that web/src/test/setup.ts sets once, see docs/testing.md#rules-for-tests.
// A test file or a helper that defines a constant holding a time-out would give its waits another one, so this test names each such file.
const timeoutConstant = /\bconst\s+\w+\s*=\s*\{\s*timeout\s*:/

describe('wait time-outs', () => {
  const sources = import.meta.glob(['../**/*.test.{ts,tsx}', './*.{ts,tsx}', '!./waitTimeouts.test.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>

  it('finds the test files and the helpers', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100)
    expect(Object.keys(sources).some((file) => file.endsWith('entityFields.ts'))).toBe(true)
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
})
