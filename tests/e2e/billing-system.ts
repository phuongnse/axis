import { createHmac, createSign, generateKeyPairSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import https from 'node:https'
import { sparePort } from './activate'
import { required } from './server-settings'

/** One event that the billing system received with a good signature, as the control plane sent it. */
export type BillingEvent = {
  type: string
  id: string
  timestamp: string
  apiVersion: string
  data: Record<string, unknown> & { tenantId: string }
}

/** The part of a billing answer that the journey reads: the tenant's subscription, or the title of a refusal. */
export type BillingAnswer = {
  state?: string
  paidThrough?: string | null
  usage?: { users: { limit: number | null; used: number | null } } | null
  title?: string
}

const audience = 'axis-billing-e2e'
const clientId = 'billing-e2e'
const keyId = 'billing-e2e-key'

/**
 * Starts the fake billing system of the billing journey, see docs/reference/billing-api.md. One https server on the
 * run's certificate does three jobs:
 *
 * - It is the operator's identity provider. It serves an OpenID discovery document and its signing key at
 *   `https://localhost:<port>`, and `call` signs the billing client's tokens with that key. The control plane needs
 *   `https` metadata, and the E2E Keycloak serves `http` only, so Keycloak cannot be the provider here.
 * - It receives the control plane's events at `eventsUrl`. It checks each Standard Webhooks signature with `secret`,
 *   answers `401` to a bad one and `204` to a good one, and keeps each verified event once, by its `webhook-id`.
 * - `call` is the billing client: it sends a call to the control plane's billing API with a token and an `Idempotency-Key`.
 *
 * The control plane must trust the run's certificate, which the caller sets with `SSL_CERT_FILE`. `events` returns the
 * verified events in the order of their arrival. `stop` ends the server.
 */
export async function startBillingSystem(): Promise<{
  url: string
  eventsUrl: string
  secret: string
  audience: string
  clientId: string
  events(): BillingEvent[]
  call(
    method: 'GET' | 'PUT' | 'POST',
    controlPlaneUrl: string,
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<{ status: number; json: BillingAnswer | null }>
  stop(): Promise<void>
}> {
  const port = await sparePort()
  const url = `https://localhost:${port}`
  const secret = `whsec_${randomBytes(32).toString('base64')}`
  const secretKey = Buffer.from(secret.slice('whsec_'.length), 'base64')
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: keyId, alg: 'RS256', use: 'sig' }] }
  const received = new Map<string, BillingEvent>()

  /** True when one of the `v1,<signature>` parts of the header is the HMAC of the signed text. */
  const verified = (header: string | undefined, id: string, timestamp: string, body: string): boolean => {
    const expected = createHmac('sha256', secretKey).update(`${id}.${timestamp}.${body}`).digest()
    return (header ?? '').split(' ').some((part) => {
      const [version, signature] = part.split(',')
      if (version !== 'v1' || !signature) return false
      const actual = Buffer.from(signature, 'base64')
      return actual.length === expected.length && timingSafeEqual(actual, expected)
    })
  }

  const server = https.createServer(
    {
      key: readFileSync(required('AXIS_E2E_TLS_KEY', 'the path of the private key of the run')),
      cert: readFileSync(required('AXIS_E2E_TLS_CERT', 'the path of the certificate of the run')),
    },
    (request, response) => {
      const route = `${request.method} ${request.url}`
      if (route === 'GET /.well-known/openid-configuration') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ issuer: url, jwks_uri: `${url}/jwks` }))
      } else if (route === 'GET /jwks') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(jwks))
      } else if (route === 'POST /events') {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          const id = String(request.headers['webhook-id'] ?? '')
          const timestamp = String(request.headers['webhook-timestamp'] ?? '')
          const signature = request.headers['webhook-signature']
          if (!id || !timestamp || !verified(typeof signature === 'string' ? signature : undefined, id, timestamp, body)) {
            response.writeHead(401).end()
            return
          }
          // A retry sends the same id, so a copy changes nothing.
          if (!received.has(id)) received.set(id, JSON.parse(body) as BillingEvent)
          response.writeHead(204).end()
        })
      } else {
        response.writeHead(404).end()
      }
    },
  )
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })

  /** An RS256 token of the billing client, with the scope of the billing API, valid for 5 minutes. */
  const token = (): string => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    const signed = `${encode({ alg: 'RS256', typ: 'JWT', kid: keyId })}.${encode({
      iss: url,
      aud: audience,
      client_id: clientId,
      scope: 'axis-billing',
      iat: now,
      nbf: now,
      exp: now + 300,
    })}`
    return `${signed}.${createSign('RSA-SHA256').update(signed).sign(privateKey).toString('base64url')}`
  }

  return {
    url,
    eventsUrl: `${url}/events`,
    secret,
    audience,
    clientId,
    events: () => [...received.values()],
    call: async (method, controlPlaneUrl, path, body, idempotencyKey) => {
      const headers: Record<string, string> = { authorization: `Bearer ${token()}` }
      if (idempotencyKey) headers['idempotency-key'] = idempotencyKey
      if (body !== undefined) headers['content-type'] = 'application/json'
      const response = await fetch(`${controlPlaneUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      return { status: response.status, json: text ? (JSON.parse(text) as BillingAnswer) : null }
    },
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
