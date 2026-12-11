import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TextProvider } from './TextProvider'
import { authoredText, resolveText, useText, type TextCatalog } from './texts'

const fallbackTexts = { 'test.home.title': 'Welcome to Axis', 'test.nav.home': 'Home' }
const texts = { 'test.nav.home': 'Trang chủ' }
const platform: TextCatalog[] = [{ texts, fallbackTexts }]

const site: TextCatalog = {
  texts: { 'nav.notes': 'Ghi chú', 'test.nav.home': 'Trang đầu' },
  fallbackTexts: { 'nav.notes': 'Notes', 'nav.categories': 'Categories', 'test.nav.home': 'Start' },
}
const siteThenPlatform: TextCatalog[] = [site, ...platform]

describe('authoredText', () => {
  const t = (key: string) => resolveText(key, platform, false)

  it('gives the text of a key the catalogs hold', () => {
    expect(authoredText(t, 'test.nav.home')).toBe('Trang chủ')
  })

  it('gives nothing for a key no catalog holds, so the caller shows the name', () => {
    expect(authoredText(t, 'purchaseRequest.managerApproval')).toBeUndefined()
  })

  it('gives nothing for an empty key', () => {
    expect(authoredText(t, null)).toBeUndefined()
    expect(authoredText(t, undefined)).toBeUndefined()
    expect(authoredText(t, '')).toBeUndefined()
  })
})

describe('resolveText', () => {
  it('returns the text of the current locale', () => {
    expect(resolveText('test.nav.home', platform, true)).toBe('Trang chủ')
    expect(resolveText('test.nav.home', platform, false)).toBe('Trang chủ')
  })

  it('shows the key name for a key missing from the current locale in development', () => {
    expect(resolveText('test.home.title', platform, true)).toBe('test.home.title')
  })

  it('shows the fallback-locale text for a key missing from the current locale otherwise', () => {
    expect(resolveText('test.home.title', platform, false)).toBe('Welcome to Axis')
  })

  it('shows the key name for a key missing from both locales', () => {
    expect(resolveText('test.unknown', platform, true)).toBe('test.unknown')
    expect(resolveText('test.unknown', platform, false)).toBe('test.unknown')
  })

  it('prefers the site text over the platform text for a key both have', () => {
    expect(resolveText('test.nav.home', siteThenPlatform, true)).toBe('Trang đầu')
    expect(resolveText('test.nav.home', siteThenPlatform, false)).toBe('Trang đầu')
  })

  it('falls through to the platform texts for a key the site lacks in both locales', () => {
    expect(resolveText('test.home.title', siteThenPlatform, false)).toBe('Welcome to Axis')
    expect(resolveText('test.nav.home', [{ texts: {}, fallbackTexts: {} }, ...platform], true)).toBe('Trang chủ')
  })

  it('applies the development rule within the catalog that has the key', () => {
    expect(resolveText('nav.categories', siteThenPlatform, true)).toBe('nav.categories')
    expect(resolveText('nav.categories', siteThenPlatform, false)).toBe('Categories')
  })

  it('ignores keys inherited from the object prototype', () => {
    expect(resolveText('constructor', siteThenPlatform, false)).toBe('constructor')
  })
})

function Title() {
  const t = useText()
  return <h1>{t('test.home.title')}</h1>
}

describe('TextProvider', () => {
  it('renders the key name of a missing text in development', () => {
    render(
      <TextProvider catalogs={platform} development>
        <Title />
      </TextProvider>,
    )

    expect(screen.getByRole('heading')).toHaveTextContent('test.home.title')
  })

  it('renders the fallback-locale value of a missing text otherwise', () => {
    render(
      <TextProvider catalogs={platform} development={false}>
        <Title />
      </TextProvider>,
    )

    expect(screen.getByRole('heading')).toHaveTextContent('Welcome to Axis')
  })

  it('fails outside the provider', () => {
    expect(() => render(<Title />)).toThrow('useText must be used inside TextProvider.')
  })
})
