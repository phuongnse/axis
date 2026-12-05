import { webcrypto } from 'node:crypto'

// Opens a value that `sealForAgentHost` made, with Web Crypto only, so tests do not share the seal's code. It follows
// `Hpke.Open` in `Axis.Tenancy.Keys` for the key schedule of base mode.

const encoder = new TextEncoder()
const ecdh = { name: 'ECDH', namedCurve: 'P-256' }

/** Opens a value the way `Hpke.Open` does, with Web Crypto only, so the test does not share the seal's code. */
export async function openSealed(
  recipient: webcrypto.CryptoKey,
  sealedValue: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  aeadId = 2,
): Promise<Uint8Array> {
  const subtle = webcrypto.subtle
  const concat = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))
  const sign = async (key: Uint8Array, data: Uint8Array) =>
    new Uint8Array(
      await subtle.sign(
        'HMAC',
        await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
        data,
      ),
    )
  const extract = (suite: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) =>
    sign(salt.length ? salt : new Uint8Array(32), concat(encoder.encode('HPKE-v1'), suite, encoder.encode(label), ikm))
  const expand = async (suite: Uint8Array, prk: Uint8Array, label: string, context: Uint8Array, length: number) =>
    (
      await sign(
        prk,
        concat(
          Uint8Array.of(0, length),
          encoder.encode('HPKE-v1'),
          suite,
          encoder.encode(label),
          context,
          Uint8Array.of(1),
        ),
      )
    ).slice(0, length)

  const enc = sealedValue.slice(0, 65)
  const ephemeral = await subtle.importKey('raw', enc, ecdh, true, [])
  const dh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: ephemeral }, recipient, 256))
  const own = await subtle.exportKey('jwk', recipient)
  const pkR = concat(Uint8Array.of(4), Buffer.from(own.x!, 'base64url'), Buffer.from(own.y!, 'base64url'))
  const kem = concat(encoder.encode('KEM'), Uint8Array.of(0, 0x10))
  const shared = await expand(
    kem,
    await extract(kem, new Uint8Array(0), 'eae_prk', dh),
    'shared_secret',
    concat(enc, pkR),
    32,
  )
  const suite = concat(encoder.encode('HPKE'), Uint8Array.of(0, 0x10, 0, 1, 0, aeadId))
  const empty = new Uint8Array(0)
  const context = concat(
    Uint8Array.of(0),
    await extract(suite, empty, 'psk_id_hash', empty),
    await extract(suite, empty, 'info_hash', info),
  )
  const secret = await extract(suite, shared, 'secret', empty)
  const key = await expand(suite, secret, 'key', context, aeadId === 1 ? 16 : 32)
  const iv = await expand(suite, secret, 'base_nonce', context, 12)
  const aes = await subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt'])
  return new Uint8Array(
    await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, aes, sealedValue.slice(65)),
  )
}

/** Node's Web Crypto key as the DOM type that the app's code takes: the two differ only in the usages' type. */
export function domKey(key: webcrypto.CryptoKey): CryptoKey {
  return key as unknown as CryptoKey
}

/** Node's Web Crypto key pair as the DOM type that the app's code takes. */
export function domKeyPair(pair: webcrypto.CryptoKeyPair): CryptoKeyPair {
  return pair as unknown as CryptoKeyPair
}
