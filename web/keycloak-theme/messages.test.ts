/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** The keys of a `.properties` file: the text before the first `=` of each line that is not blank or a comment. */
function keysOf(properties: string): string[] {
  return properties
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.startsWith('#') && line.includes('='))
    .map((line) => line.slice(0, line.indexOf('=')).trim())
}

/** The entries of a `.properties` file: each key with the text after the first `=` of its line. */
function entriesOf(properties: string): Record<string, string> {
  const entries: Record<string, string> = {}
  for (const line of properties.split(/\r?\n/)) {
    if (line.trim() === '' || line.startsWith('#') || !line.includes('=')) continue
    entries[line.slice(0, line.indexOf('=')).trim()] = line.slice(line.indexOf('=') + 1).trim()
  }
  return entries
}

/** What is missing from the theme: a locale without a bundle or in no `locales=` entry, and a key the English bundle has. */
function missingMessages(locales: string[], themeLocales: string[], bundles: Record<string, string[] | undefined>) {
  const problems: string[] = []
  const english = bundles.en ?? []
  for (const locale of locales) {
    if (!themeLocales.includes(locale)) {
      problems.push(`theme.properties does not list the locale ${locale}`)
    }
    const keys = bundles[locale]
    if (!keys) {
      problems.push(`messages_${locale}.properties is missing`)
      continue
    }
    for (const key of english.filter((key) => !keys.includes(key))) {
      problems.push(`messages_${locale}.properties is missing ${key}`)
    }
  }
  return problems
}

describe('missingMessages', () => {
  it('reports a missing key, a missing bundle and a locale that theme.properties does not list', () => {
    const bundles = { en: ['a', 'b'], vi: ['a'] }

    expect(missingMessages(['en', 'vi'], ['en', 'vi'], bundles)).toEqual(['messages_vi.properties is missing b'])
    expect(missingMessages(['en', 'vi', 'fr'], ['en', 'vi'], bundles)).toEqual([
      'messages_vi.properties is missing b',
      'theme.properties does not list the locale fr',
      'messages_fr.properties is missing',
    ])
  })

  it('reports nothing when every locale has every key', () => {
    expect(missingMessages(['en', 'vi'], ['en', 'vi'], { en: ['a'], vi: ['a', 'extra'] })).toEqual([])
  })
})

describe('the theme messages', () => {
  // The login theme sits in this folder and the email theme in its own folder.
  it.each(['./', './email/'])('of %s cover every platform locale with every key of the English bundle', (theme) => {
    // The folders sit in variables because Vite rewrites a literal `new URL('...', import.meta.url)` into an asset.
    const texts = '../../src/Axis.Presentation/Texts/'
    const textsFolder = fileURLToPath(new URL(texts, import.meta.url))
    const themeFolder = fileURLToPath(new URL(theme, import.meta.url))
    const locales = readdirSync(textsFolder)
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .sort()
    const themeLocales = (/^locales=(.*)$/m.exec(readFileSync(`${themeFolder}theme.properties`, 'utf8'))?.[1] ?? '')
      .split(',')
      .map((locale) => locale.trim())
    const bundles = Object.fromEntries(
      locales.map((locale) => {
        try {
          return [locale, keysOf(readFileSync(`${themeFolder}messages/messages_${locale}.properties`, 'utf8'))]
        } catch {
          return [locale, undefined]
        }
      }),
    )

    expect(locales.length).toBeGreaterThanOrEqual(2)
    expect(bundles.en?.length).toBeGreaterThan(0)
    expect(missingMessages(locales, themeLocales, bundles)).toEqual([])
  })

  // The sign-in page and the emails name Axis only as a name, and never make "we" or "chúng tôi" the subject.
  it.each(['./', './email/'])(
    'of %s name Axis only as a title or footer, and never say "we" or "chúng tôi"',
    (theme) => {
      const themeFolder = fileURLToPath(new URL(theme, import.meta.url))
      const messagesFolder = `${themeFolder}messages/`
      const bundles = readdirSync(messagesFolder).filter((name) => /^messages_.*\.properties$/.test(name))

      expect(bundles.length).toBeGreaterThanOrEqual(2)
      for (const name of bundles) {
        const entries = entriesOf(readFileSync(`${messagesFolder}${name}`, 'utf8'))
        const naming = Object.keys(entries).filter((key) => /\bAxis\b/.test(entries[key]))
        expect(
          naming.filter((key) => !['axisPageTitle', 'axisEmailFooter'].includes(key)),
          name,
        ).toEqual([])
        expect(
          Object.keys(entries).filter((key) => /\bwe\b|chúng tôi/i.test(entries[key])),
          name,
        ).toEqual([])
      }
    },
  )
})
