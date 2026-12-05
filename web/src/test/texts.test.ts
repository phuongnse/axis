import { describe, expect, it } from 'vitest'
import en from '../../../src/Axis.Presentation/Texts/en.json'
import { fillText } from '../platform/fillText'
import { platformCatalog, text, textPattern } from './texts'

// A text with a placeholder: "Go to {page}".
const key = 'shell.record.goToList'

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
