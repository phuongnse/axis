import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readTenantRoute } from './tenantRead'

const body = async (response: Response) => ((await response.json()) as { n: number }).n

describe('readTenantRoute', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    warn.mockRestore()
  })

  it('gives the value for a 200', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ n: 3 }), { status: 200 })),
    )
    await expect(readTenantRoute('/api/tenant/x', undefined, body, 'Reading x')).resolves.toEqual({
      kind: 'ok',
      value: 3,
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([403, 404])('is unavailable for a %i, with no log', async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status })),
    )
    await expect(readTenantRoute('/api/tenant/x', undefined, body, 'Reading x')).resolves.toEqual({
      kind: 'unavailable',
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([500, 503])('is failed for a %i, with a log', async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status })),
    )
    await expect(readTenantRoute('/api/tenant/x', undefined, body, 'Reading x')).resolves.toEqual({ kind: 'failed' })
    expect(warn).toHaveBeenCalledWith(`Reading x failed with status ${status}.`)
  })

  it('is failed for a network error, with a log', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    )
    await expect(readTenantRoute('/api/tenant/x', undefined, body, 'Reading x')).resolves.toEqual({ kind: 'failed' })
    expect(warn).toHaveBeenCalled()
  })

  it('is failed for a body that cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 200 })),
    )
    await expect(readTenantRoute('/api/tenant/x', undefined, body, 'Reading x')).resolves.toEqual({ kind: 'failed' })
    expect(warn).toHaveBeenCalled()
  })

  it('throws again when the read was aborted', async () => {
    const controller = new AbortController()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        controller.abort()
        throw new DOMException('aborted', 'AbortError')
      }),
    )
    await expect(readTenantRoute('/api/tenant/x', controller.signal, body, 'Reading x')).rejects.toThrow()
    expect(warn).not.toHaveBeenCalled()
  })
})
