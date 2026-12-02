import { describe, expect, it } from 'vitest'
import { formatQuotaAmount } from './tenantUsage'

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
