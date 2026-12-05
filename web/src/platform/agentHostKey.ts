import { apiFetch } from './api'

/** The agent host's public key after the browser's check, with its key id, see docs/reference/keys-and-data-protection.md#the-agent-hosts-public-key. */
export interface AgentHostKey {
  keyId: string
  publicKey: CryptoKey
}

const coordinate = /^[A-Za-z0-9_-]{43}$/

export function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isCoordinate(value: unknown): value is string {
  return typeof value === 'string' && coordinate.test(value) && fromBase64Url(value).length === 32
}

/**
 * Checks the answer of `GET /api/agent-host/key` and imports the key, or throws when the answer
 * cannot be trusted. It refuses a suite other than kem 16, kdf 1 and aead 2, a key that is not an
 * EC P-256 JWK, a point that Web Crypto will not import, and a key id that is not the key's RFC 7638
 * thumbprint, see
 * docs/reference/keys-and-data-protection.md#the-agent-hosts-public-key.
 */
export async function checkAgentHostKey(answer: unknown): Promise<AgentHostKey> {
  if (!isObject(answer) || answer.kem !== 16 || answer.kdf !== 1 || answer.aead !== 2) {
    throw new Error('The agent host key uses a suite other than kem 16, kdf 1 and aead 2.')
  }
  const jwk = answer.publicKey
  if (!isObject(jwk) || jwk.kty !== 'EC') {
    throw new Error('The agent host key is not an EC key: its key type is not EC.')
  }
  if (jwk.crv !== 'P-256') {
    throw new Error('The agent host key is not on the P-256 curve.')
  }
  const { x, y } = jwk
  if (!isCoordinate(x) || !isCoordinate(y)) {
    throw new Error('The agent host key has an x or y that is not 32 base64url bytes.')
  }
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('Web Crypto is not available, so the agent host key cannot be checked.')
  }
  let publicKey: CryptoKey
  try {
    publicKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x, y, ext: true },
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      [],
    )
  } catch {
    throw new Error('The agent host key point is not a P-256 public key.')
  }
  const thumbprint = `{"crv":"P-256","kty":"EC","x":"${x}","y":"${y}"}`
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(thumbprint))
  const keyId = toBase64Url(new Uint8Array(digest))
  if (answer.keyId !== keyId) {
    throw new Error('The agent host key id is not the thumbprint of the key.')
  }
  return { keyId, publicKey }
}

/**
 * Loads the agent host's public key and checks it. `null` when no key is published (`404`). Any
 * other failed status, and any key that fails the check, throws, see
 * docs/reference/keys-and-data-protection.md#the-agent-hosts-public-key.
 */
export async function loadAgentHostKey(signal?: AbortSignal): Promise<AgentHostKey | null> {
  const response = await apiFetch('/api/agent-host/key', { signal })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Reading the agent host key failed with status ${response.status}.`)
  }
  return checkAgentHostKey(await response.json())
}

const encoder = new TextEncoder()
const version = encoder.encode('HPKE-v1')
const kemSuite = Uint8Array.of(...encoder.encode('KEM'), 0x00, 0x10)

function concat(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function hpkeSuite(aeadId: 1 | 2): Uint8Array {
  return Uint8Array.of(...encoder.encode('HPKE'), 0x00, 0x10, 0x00, 0x01, 0x00, aeadId)
}

async function hmac(subtle: SubtleCrypto, key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  // Web Crypto refuses an empty HMAC key, and 32 zero bytes give the same HMAC as an empty one.
  const keyBytes = key.length === 0 ? new Uint8Array(32) : key
  const hmacKey = await subtle.importKey('raw', keyBytes as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return new Uint8Array(await subtle.sign('HMAC', hmacKey, data as BufferSource))
}

function labeledExtract(subtle: SubtleCrypto, suite: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) {
  return hmac(subtle, salt, concat(version, suite, encoder.encode(label), ikm))
}

async function labeledExpand(
  subtle: SubtleCrypto,
  suite: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const block = await hmac(
    subtle,
    prk,
    concat(Uint8Array.of(length >> 8, length & 0xff), version, suite, encoder.encode(label), info, Uint8Array.of(1)),
  )
  return block.slice(0, length)
}

/**
 * Seals with a given ephemeral key pair and AEAD id: the steps of `Hpke.Seal` in `Axis.Tenancy.Keys`. Only the RFC 9180
 * test vector uses it, with its fixed ephemeral key and aead 1. Everything else goes through {@link sealForAgentHost},
 * see docs/reference/keys-and-data-protection.md#the-agent-hosts-public-key.
 */
export async function sealWithEphemeral(
  recipient: CryptoKey,
  ephemeral: CryptoKeyPair,
  aeadId: 1 | 2,
  plaintext: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('Web Crypto is not available, so the value cannot be sealed.')
  }
  const dh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: recipient }, ephemeral.privateKey, 256))
  const enc = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey))
  const recipientPoint = new Uint8Array(await subtle.exportKey('raw', recipient))
  const empty = new Uint8Array(0)
  const eaePrk = await labeledExtract(subtle, kemSuite, empty, 'eae_prk', dh)
  const shared = await labeledExpand(subtle, kemSuite, eaePrk, 'shared_secret', concat(enc, recipientPoint), 32)

  const suite = hpkeSuite(aeadId)
  const pskIdHash = await labeledExtract(subtle, suite, empty, 'psk_id_hash', empty)
  const infoHash = await labeledExtract(subtle, suite, empty, 'info_hash', info)
  const context = concat(Uint8Array.of(0), pskIdHash, infoHash)
  const secret = await labeledExtract(subtle, suite, shared, 'secret', empty)
  const key = await labeledExpand(subtle, suite, secret, 'key', context, aeadId === 1 ? 16 : 32)
  const baseNonce = await labeledExpand(subtle, suite, secret, 'base_nonce', context, 12)

  const aesKey = await subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['encrypt'])
  const ciphertext = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: baseNonce as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
      aesKey,
      plaintext as BufferSource,
    ),
  )
  return concat(enc, ciphertext)
}

/**
 * Seals `plaintext` with HPKE (RFC 9180) in base mode so that only the agent host opens it. The suite is the key's own:
 * DHKEM(P-256, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM, with a fresh ephemeral key per value. The result is `enc`
 * (65 bytes), the ciphertext and the 16-byte tag, see
 * docs/reference/keys-and-data-protection.md#the-agent-hosts-public-key.
 */
export async function sealForAgentHost(
  key: AgentHostKey,
  plaintext: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('Web Crypto is not available, so the value cannot be sealed.')
  }
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  return sealWithEphemeral(key.publicKey, ephemeral, 2, plaintext, info, aad)
}
