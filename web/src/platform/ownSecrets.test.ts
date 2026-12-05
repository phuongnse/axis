import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openSealed } from '../test/hpkeOpen'
import { addOwnSecret, changeOwnSecret, fetchOwnSecrets, removeOwnSecret } from './ownSecrets'

const keyPath = '/api/agent-host/key'
const secretsPath = '/api/me/secrets'
const value = 'sk-ant-the-plain-value'

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
})

async function publishedKey(suite: { kem?: number } = {}) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  const { x, y } = jwk
  const thumbprint = `{"crv":"P-256","kty":"EC","x":"${x}","y":"${y}"}`
  const digest = await webcrypto.subtle.digest('SHA-256', Buffer.from(thumbprint))
  const answer = {
    keyId: Buffer.from(digest).toString('base64url'),
    kem: 16,
    kdf: 1,
    aead: 2,
    ...suite,
    publicKey: { kty: 'EC', crv: 'P-256', x, y },
  }
  return { privateKey: pair.privateKey, answer }
}

/** Stubs `fetch` so that the key route answers `keyAnswer` and the secrets routes answer `status`. */
function stubFetch(keyAnswer: unknown | null, status = 204, body: unknown = null) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === keyPath) {
      return keyAnswer === null
        ? new Response(null, { status: 404 })
        : new Response(JSON.stringify(keyAnswer), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(body === null ? null : JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function secretsCalls(fetchMock: ReturnType<typeof stubFetch>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith(secretsPath))
}

describe('addOwnSecret', () => {
  it('posts the name and the sealed value, never the plain value', async () => {
    const { answer, privateKey } = await publishedKey()
    const fetchMock = stubFetch(answer, 201)

    await expect(addOwnSecret('person-1', 'My_key', value)).resolves.toBe(201)

    const [[url, init]] = secretsCalls(fetchMock) as unknown as [[string, RequestInit]]
    expect(url).toBe(secretsPath)
    expect(init.method).toBe('POST')
    const sent = JSON.parse(init.body as string) as { name: string; sealedValue: string }
    expect(Object.keys(sent).sort()).toEqual(['name', 'sealedValue'])
    expect(sent.name).toBe('My_key')
    const sealedBytes = new Uint8Array(Buffer.from(sent.sealedValue, 'base64url'))
    expect(sealedBytes[0]).toBe(0x04)
    expect(sent.sealedValue).not.toMatch(/[=+/]/)
    expect(JSON.stringify([url, init])).not.toContain(value)
    const opened = await openSealed(
      privateKey,
      sealedBytes,
      new TextEncoder().encode('axis person secret v1'),
      new TextEncoder().encode('person-1\0MY_KEY'),
    )
    expect(new TextDecoder().decode(opened)).toBe(value)
  })

  it('seals for the owner and the name, so another person or name does not open it', async () => {
    const { answer, privateKey } = await publishedKey()
    const fetchMock = stubFetch(answer, 201)
    await addOwnSecret('person-1', 'My_key', value)
    const [[, init]] = secretsCalls(fetchMock) as unknown as [[string, RequestInit]]
    const sealedBytes = new Uint8Array(
      Buffer.from((JSON.parse(init.body as string) as { sealedValue: string }).sealedValue, 'base64url'),
    )
    const info = new TextEncoder().encode('axis person secret v1')

    await expect(
      openSealed(privateKey, sealedBytes, info, new TextEncoder().encode('person-2\0MY_KEY')),
    ).rejects.toThrow()
    await expect(
      openSealed(privateKey, sealedBytes, info, new TextEncoder().encode('person-1\0OTHER')),
    ).rejects.toThrow()
  })

  it.each([
    ['a missing key', () => null],
    ['a refused key', async () => (await publishedKey({ kem: 32 })).answer],
  ])('throws and sends nothing to the secrets route with %s', async (_label, makeAnswer) => {
    const fetchMock = stubFetch(await makeAnswer())

    await expect(addOwnSecret('person-1', 'My_key', value)).rejects.toThrow()
    await expect(changeOwnSecret('person-1', 'My_key', value)).rejects.toThrow()

    expect(secretsCalls(fetchMock)).toHaveLength(0)
  })
})

describe('changeOwnSecret', () => {
  it('puts only the sealed value to the encoded path', async () => {
    const { answer } = await publishedKey()
    const fetchMock = stubFetch(answer, 204)

    await expect(changeOwnSecret('person-1', 'My_key', value)).resolves.toBe(204)

    const [[url, init]] = secretsCalls(fetchMock) as unknown as [[string, RequestInit]]
    expect(url).toBe('/api/me/secrets/My_key')
    expect(init.method).toBe('PUT')
    const sent = JSON.parse(init.body as string) as Record<string, string>
    expect(Object.keys(sent)).toEqual(['sealedValue'])
    expect(JSON.stringify([url, init])).not.toContain(value)
  })
})

describe('removeOwnSecret', () => {
  it('deletes the secret without sealing anything', async () => {
    const fetchMock = stubFetch(null, 204)

    await expect(removeOwnSecret('My_key')).resolves.toBe(204)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/me/secrets/My_key')
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe('DELETE')
  })
})

describe('fetchOwnSecrets', () => {
  it('gives the rows', async () => {
    const secrets = [{ name: 'MY_KEY', updatedAt: '2026-12-05T10:00:00Z', lastUsedAt: null }]
    stubFetch(null, 200, { secrets })

    await expect(fetchOwnSecrets()).resolves.toEqual(secrets)
  })

  it('throws on a failed status', async () => {
    stubFetch(null, 500)

    await expect(fetchOwnSecrets()).rejects.toThrow(/status 500/)
  })
})
