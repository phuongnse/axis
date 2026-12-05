import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import en from '../../../src/Axis.Presentation/Texts/en.json'
import { fillText } from '../platform/fillText'
import { platformCatalog, text, textPattern } from './texts'

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// A text with a placeholder: "Go to {page}".
const key = 'shell.record.goToList'

/**
 * The files of a baseline that are neither a `*.test.ts(x)` file nor under `src/test/`, or that do not exist. The
 * baseline is keyed by path from web/, see docs/testing.md#rules-for-tests.
 */
function strayFiles(baseline: Record<string, string[]>, exists: (file: string) => boolean): string[] {
  return Object.keys(baseline).filter(
    (file) => !exists(file) || (!/\.test\.tsx?$/.test(file) && !/^src\/test\//.test(file)),
  )
}

/** The files of a baseline under `src/platform/`, whose tests take every platform text by its key, see docs/testing.md#rules-for-tests. */
function platformFilesIn(baseline: Record<string, string[]>): string[] {
  return Object.keys(baseline).filter((file) => file.startsWith('src/platform/'))
}

describe('text', () => {
  it('fills the placeholders as the SPA does', () => {
    expect(text(key, { page: 'Orders' })).toBe(fillText(en[key], { page: 'Orders' }))
    expect(text(key, { page: 'Orders' })).toBe('Go to Orders')
  })

  it('leaves a placeholder with no value as written', () => {
    expect(text(key)).toBe(fillText(en[key], {}))
  })

  it('gives the English text of the platform catalogue', () => {
    expect(platformCatalog.texts['shell.nav.home']).toBe(en['shell.nav.home'])
    expect(platformCatalog.fallbackTexts['shell.nav.home']).toBe(en['shell.nav.home'])
  })

  it('throws for a key that no platform text has', () => {
    // @ts-expect-error The key is not a platform text.
    expect(() => text('no.such.key')).toThrow('No platform text has the key no.such.key')
  })
})

describe('textPattern', () => {
  it('matches the text with an unfilled placeholder and refuses extra words', () => {
    expect('Go to Orders').toMatch(textPattern(key))
    expect('Please go to Orders').not.toMatch(textPattern(key))
    expect('Home').toMatch(textPattern('shell.nav.home'))
    expect('Home page').not.toMatch(textPattern('shell.nav.home'))
  })

  it('with a value matches that value only, and escapes it', () => {
    expect('Go to Orders').toMatch(textPattern(key, { page: 'Orders' }))
    expect('Go to Items').not.toMatch(textPattern(key, { page: 'Orders' }))
    expect('Go to a.b (1)').toMatch(textPattern(key, { page: 'a.b (1)' }))
    expect('Go to aXb (1)').not.toMatch(textPattern(key, { page: 'a.b (1)' }))
  })

  it('throws for a key that no platform text has', () => {
    // @ts-expect-error The key is not a platform text.
    expect(() => textPattern('no.such.key')).toThrow('No platform text has the key no.such.key')
  })
})

describe('the platform texts baseline', () => {
  const baseline: Record<string, string[]> = JSON.parse(
    readFileSync(path.join(webRoot, 'platform-texts-baseline.json'), 'utf8'),
  )

  it('names only files that exist, as *.test.ts(x) files or under src/test/', () => {
    const fixture = {
      'src/a.test.tsx': ['x'],
      'src/gone.test.tsx': ['x'],
      'src/platform/Foo.tsx': ['x'],
    }
    const exists = (file: string) => file !== 'src/gone.test.tsx'
    expect(strayFiles(fixture, exists)).toEqual(['src/gone.test.tsx', 'src/platform/Foo.tsx'])
    expect(strayFiles(baseline, (file) => existsSync(path.join(webRoot, file)))).toEqual([])
  })

  it('names no file under src/platform/', () => {
    const fixture = { 'src/App.test.tsx': ['x'], 'src/platform/Foo.test.tsx': ['x'], 'src/platformer.test.tsx': ['x'] }
    expect(platformFilesIn(fixture)).toEqual(['src/platform/Foo.test.tsx'])
    expect(platformFilesIn(baseline)).toEqual([])
  })
})
