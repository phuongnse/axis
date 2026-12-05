import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { domKey, domKeyPair, openSealed } from '../test/hpkeOpen'
import { checkAgentHostKey, loadAgentHostKey, sealForAgentHost, sealWithEphemeral } from './agentHostKey'

interface Jwk {
  kty: string
  crv: string
  x: string
  y: string
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
})

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

async function thumbprint(jwk: Jwk): Promise<string> {
  const text = `{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`
  return base64Url(new Uint8Array(await webcrypto.subtle.digest('SHA-256', Buffer.from(text))))
}

async function generate(namedCurve = 'P-256'): Promise<Jwk> {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve }, true, ['deriveBits'])
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  return { kty: jwk.kty!, crv: jwk.crv!, x: jwk.x!, y: jwk.y! }
}

async function answerOf(jwk: Jwk, suite: { kem?: number; kdf?: number; aead?: number } = {}) {
  return { keyId: await thumbprint(jwk), kem: 16, kdf: 1, aead: 2, ...suite, publicKey: jwk }
}

describe('checkAgentHostKey', () => {
  it('accepts a P-256 key made with Web Crypto', async () => {
    const jwk = await generate()

    const key = await checkAgentHostKey(await answerOf(jwk))

    expect(key.keyId).toBe(await thumbprint(jwk))
    expect(key.publicKey.algorithm).toMatchObject({ name: 'ECDH', namedCurve: 'P-256' })
  })

  it.each([{ kem: 32 }, { kdf: 2 }, { aead: 1 }])('refuses the wrong suite %j', async (suite) => {
    const answer = await answerOf(await generate(), suite)

    await expect(checkAgentHostKey(answer)).rejects.toThrow(/kem 16, kdf 1 and aead 2/)
  })

  it('refuses a P-384 key', async () => {
    const answer = await answerOf(await generate('P-384'))

    await expect(checkAgentHostKey(answer)).rejects.toThrow(/P-256 curve/)
  })

  it('refuses a key that is not EC', async () => {
    const answer = await answerOf({ ...(await generate()), kty: 'RSA' })

    await expect(checkAgentHostKey(answer)).rejects.toThrow(/key type is not EC/)
  })

  it('refuses a coordinate that is not 32 bytes', async () => {
    const answer = await answerOf({ ...(await generate()), x: 'AAAA' })

    await expect(checkAgentHostKey(answer)).rejects.toThrow(/32 base64url bytes/)
  })

  it('refuses a point off the curve whose key id matches it', async () => {
    const jwk = await generate()
    const y = Buffer.from(jwk.y, 'base64url')
    y[y.length - 1] ^= 1
    const answer = await answerOf({ ...jwk, y: base64Url(y) })

    await expect(checkAgentHostKey(answer)).rejects.toThrow(/not a P-256 public key/)
  })

  it('refuses a valid key whose key id is another key thumbprint', async () => {
    const answer = { ...(await answerOf(await generate())), keyId: await thumbprint(await generate()) }

    await expect(checkAgentHostKey(answer)).rejects.toThrow(/key id/)
  })
})

describe('loadAgentHostKey', () => {
  function stubFetch(response: Response) {
    const fetchMock = vi.fn(async () => response)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function json(body: unknown) {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  it('gives null when no key is published', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 404 }))

    await expect(loadAgentHostKey()).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/agent-host/key', { signal: undefined })
  })

  it('rejects when the answer fails the check', async () => {
    stubFetch(json(await answerOf(await generate(), { kem: 32 })))

    await expect(loadAgentHostKey()).rejects.toThrow(/kem 16, kdf 1 and aead 2/)
  })

  it('rejects on another failed status', async () => {
    stubFetch(new Response(null, { status: 500 }))

    await expect(loadAgentHostKey()).rejects.toThrow(/status 500/)
  })

  it('gives the checked key', async () => {
    const jwk = await generate()
    stubFetch(json(await answerOf(jwk)))

    const key = await loadAgentHostKey()

    expect(key?.keyId).toBe(await thumbprint(jwk))
  })
})

// RFC 9180 A.3.1, the vector that tests/Axis.Tenancy.Tests/Keys/HpkeTests.cs checks.
const vector = {
  info: '4f6465206f6e2061204772656369616e2055726e',
  pkEm: '04a92719c6195d5085104f469a8b9814d5838ff72b60501e2c4466e5e67b325ac98536d7b61a1af4b78e5b7f951c0900be863c403ce65c9bfcb9382657222d18c4',
  skEm: '4995788ef4b9d6132b249ce59a77281493eb39af373d236a1fe415cb0c2d7beb',
  pkRm: '04fe8c19ce0905191ebc298a9245792531f26f0cece2460639e8bc39cb7f706a826a779b4cf969b8a0e539c7f62fb3d30ad6aa8f80e30f1d128aafd68a2ce72ea0',
  plaintext: '4265617574792069732074727574682c20747275746820626561757479',
  aad: '436f756e742d30',
  ciphertext: '5ad590bb8baa577f8619db35a36311226a896e7342a6d836d8b7bcd2f20b6c7f9076ac232e3ab2523f39513434',
}

const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'))
const ecdh = { name: 'ECDH', namedCurve: 'P-256' }

const encoder = new TextEncoder()

describe('sealWithEphemeral', () => {
  it('matches RFC 9180 A.3.1 byte for byte', async () => {
    const pkEm = hex(vector.pkEm)
    const x = base64Url(pkEm.slice(1, 33))
    const y = base64Url(pkEm.slice(33))
    const privateKey = await webcrypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', d: base64Url(hex(vector.skEm)), x, y },
      ecdh,
      false,
      ['deriveBits'],
    )
    const publicKey = await webcrypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y }, ecdh, true, [])
    const recipient = await webcrypto.subtle.importKey('raw', hex(vector.pkRm), ecdh, true, [])

    const sealedValue = await sealWithEphemeral(
      domKey(recipient),
      domKeyPair({ privateKey, publicKey }),
      1,
      hex(vector.plaintext),
      hex(vector.info),
      hex(vector.aad),
    )

    expect(Buffer.from(sealedValue).toString('hex')).toBe(vector.pkEm + vector.ciphertext)
  })
})

describe('sealForAgentHost', () => {
  async function recipient() {
    const pair = await webcrypto.subtle.generateKey(ecdh, true, ['deriveBits'])
    return { pair, key: { keyId: 'k', publicKey: domKey(pair.publicKey) } }
  }

  it('opens with the recipient private key, and only with the same info and associated data', async () => {
    const { pair, key } = await recipient()
    const plaintext = encoder.encode('sk-secret value')
    const info = encoder.encode('info')
    const aad = encoder.encode('aad')

    const sealedValue = await sealForAgentHost(key, plaintext, info, aad)

    expect(sealedValue).toHaveLength(65 + plaintext.length + 16)
    expect(sealedValue[0]).toBe(0x04)
    expect(Buffer.from(await openSealed(pair.privateKey, sealedValue, info, aad))).toEqual(Buffer.from(plaintext))
    await expect(openSealed(pair.privateKey, sealedValue, encoder.encode('other'), aad)).rejects.toThrow()
    await expect(openSealed(pair.privateKey, sealedValue, info, encoder.encode('other'))).rejects.toThrow()
  })

  it('uses a fresh ephemeral key for each value', async () => {
    const { key } = await recipient()
    const bytes = encoder.encode('same')

    const first = await sealForAgentHost(key, bytes, bytes, bytes)
    const second = await sealForAgentHost(key, bytes, bytes, bytes)

    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false)
  })
})
