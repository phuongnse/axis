import { describe, expect, it } from 'vitest'
import { formatQuotaAmount, quotaLevel } from './tenantUsage'

describe('quotaLevel', () => {
  it('is primary below 80% of the limit', () => {
    expect(quotaLevel({ limit: 10, used: 5 })).toBe('primary')
    expect(quotaLevel({ limit: 10, used: 0 })).toBe('primary')
  })

  it('is warning from 80% of the limit', () => {
    expect(quotaLevel({ limit: 10, used: 8 })).toBe('warning')
    expect(quotaLevel({ limit: 10, used: 9 })).toBe('warning')
  })

  it('is danger at the limit and over it', () => {
    expect(quotaLevel({ limit: 10, used: 10 })).toBe('danger')
    expect(quotaLevel({ limit: 10, used: 12 })).toBe('danger')
  })

  it('is danger for a limit of 0', () => {
    expect(quotaLevel({ limit: 0, used: 0 })).toBe('danger')
  })

  it('is null without a limit or without a counted use', () => {
    expect(quotaLevel({ limit: null, used: 5 })).toBeNull()
    expect(quotaLevel({ limit: 10, used: null })).toBeNull()
    expect(quotaLevel({ limit: null, used: null })).toBeNull()
  })
})

describe('formatQuotaAmount', () => {
  it('writes the storage quota as a size', () => {
    expect(formatQuotaAmount('storage', 1572864, 'en')).toBe('1.5 MB')
    expect(formatQuotaAmount('storage', 1572864, 'vi')).toBe('1,5 MB')
  })

  it('writes any other quota as a count in the locale', () => {
    expect(formatQuotaAmount('users', 12345, 'en')).toBe('12,345')
    expect(formatQuotaAmount('users', 12345, 'vi')).toBe('12.345')
  })
})
