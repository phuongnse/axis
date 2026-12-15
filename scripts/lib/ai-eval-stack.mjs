// The local stack of the authoring eval: PostgreSQL, Keycloak and NexKit's engine in Docker, and the built server, publisher and agent
// host on free ports, with tenants read from the tenant directory. `createTenant` gives a case its own tenant with a
// signed-in author and the case's starting application, see docs/reference/model-bindings.md#the-authoring-eval and
// docs/reference/authoring-requests.md#the-agent-host. The agent host uses a named model binding, or replays an
// answers file through the scripted adapter, which no model provider sees. Importing this file starts nothing.
//
// The stack carries an authoring request from send to plan through the agent host and the MCP server, as Studio does.
// The server also serves https, with a certificate for `*.eval.localhost` from an authority made for the run. The agent
// host trusts that authority and reaches each tenant's MCP server at `https://<host>/mcp`, with no port, through a
// local proxy that opens its tunnels to the server's https port, so the address and the token's audience are the ones
// the realm writes. The stack's own client keeps plain http, so `createTenant` and its sign-in work on the http address.
// The Playwright spec of the Ask AI agent uses the helpers that this file exports for its own tenant, certificate and
// agent host, see docs/testing-e2e-stack.md.
//
// The hosts run as one self-hosted installation, not as a cell, so every tenant shares one Studio folder. Each case's
// application gets a name of its own, see applicationName. The server and the agent host run in the Testing
// environment, which the scripted adapter needs, and the admin tool and the publisher in Development, as
// tests/e2e/admin-tool.ts runs them.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listedImage } from './docker-images.mjs'
import { freePort } from './free-ports.mjs'
import { addAccount, cookieHeader, newOtpSecret, otpCredential, preparePlatformClient, rolesMapper, signIn } from './keycloak-sign-in.mjs'
import { issuePostgresCertificate } from './postgres-tls.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const secret = () => randomBytes(18).toString('hex')
const dll = (project) => join(root, 'src', project, 'bin/Release/net10.0', `${project}.dll`)

/**
 * The agent host's `Ai` settings. With `answersFile`, every binding replays the answers of that file, as the scripted
 * adapter does. With `binding`, the host's default binding is that name and the `Ai__Bindings__<binding>__*` variables
 * of `environment` come with it, and no other binding does. Exactly one of the two is given.
 */
export function agentEnvironment({ binding, answersFile, environment = process.env } = {}) {
  if ((binding === undefined) === (answersFile === undefined)) {
    throw new Error('Give exactly one of binding and answersFile.')
  }
  if (answersFile !== undefined) {
    return {
      Ai__Bindings__scripted__Kind: 'anthropic',
      Ai__Bindings__scripted__Model: 'scripted',
      Ai__DefaultBinding: 'scripted',
      Ai__ScriptedAnswersFile: answersFile,
    }
  }
  const prefix = `Ai__Bindings__${binding}__`
  return {
    Ai__DefaultBinding: binding,
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => name.startsWith(prefix))),
  }
}

/** The id of the installed template that a case starts from. A case that starts from a sample has none, because a sample is not a template. */
export function startingTemplate(start) {
  if (start.from === 'application' || start.from === 'template') return start.name
  throw new Error(`A case cannot start from a ${start.from} yet: only an application or a template that is installed.`)
}

const pascal = (text) =>
  text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('')

/** The name of the case's application in the Studio folder that all tenants share, such as `ApprovalsEvalSmoke` for the start `approvals` and the tenant `eval-smoke`. */
export const applicationName = (start, tenantId) => `${pascal(start.name)}${pascal(tenantId)}`

/** Axis's checklist, word for word as a plan must give it, see docs/reference/authoring-requests.md#states. */
export const planChecklist = [
  'The draft does what the request and the approved plan say, and nothing more.',
  'A change that a built-in module covers uses it, with a customization layer.',
  'Each behaviour that the draft adds or changes has a scenario.',
  'Every text the draft adds has each locale the application offers.',
]

/**
 * The Messages API answer of a scripted model that ends planning: one `propose_plan` call for `application` with a plan of the plan's
 * shape. Its summary is `summary` and its only change is "Change: <summary>", so a page that shows both finds each once.
 */
export const planAnswer = (application, summary, usage) => ({
  content: [
    {
      type: 'tool_use',
      id: 'plan-1',
      name: 'propose_plan',
      input: {
        application,
        title: 'Change the application',
        plan: {
          summary,
          changes: [`Change: ${summary}`],
          checklist: planChecklist.map((item) => ({ item, how: 'The plan does.' })),
        },
      },
    },
  ],
  stop_reason: 'tool_use',
  usage,
})

/**
 * The Messages API answer of a scripted model that ends a review: a text answer in the review's shape, see docs/reference/authoring-requests.md#states.
 * The review passes with no finding. It has no criteria, because the plan of `planAnswer` has no checks, and each item of Axis's checklist is met.
 */
export const reviewAnswer = (usage) => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify({
        outcome: 'passed',
        summary: 'The draft does the request.',
        findings: [],
        criteria: [],
        checklist: planChecklist.map((item) => ({ item, outcome: 'met', note: null })),
      }),
    },
  ],
  stop_reason: 'end_turn',
  usage,
})

/** The domain of the tenants' hosts. The stack's one certificate is made for `*.eval.localhost`, because OpenSSL refuses a wildcard with one label after it, such as `*.localhost`. */
export const tenantDomain = 'eval.localhost'

/** The host of the tenant `id`, such as `eval-smoke.eval.localhost`. */
export const tenantHost = (id) => `${id}.${tenantDomain}`

/** Where the proxy opens a tunnel for `authority` (`host:port` of a CONNECT): a tenant host on 443 goes to the server's https port, anything else to itself. */
export function tunnelTarget(authority, httpsPort) {
  const split = authority.lastIndexOf(':')
  const host = authority.slice(0, split)
  const port = Number(authority.slice(split + 1))
  if (host.endsWith(`.${tenantDomain}`) && port === 443) return { host: '127.0.0.1', port: httpsPort }
  return { host, port }
}

/** Runs `command` in the repository and throws with its output when it fails. */
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${result.stdout}${result.stderr}`)
  return result.stdout
}

/** Builds what the stack runs: the three hosts in Release, the Keycloak theme, Axis's Keycloak provider (docs/reference/identity-provider.md#axiss-keycloak-provider), the installed modules and the installed templates. Every build is incremental. */
export function buildStack() {
  for (const project of ['Axis.Server', 'Axis.Admin', 'Axis.Agent']) {
    run('dotnet', ['build', `src/${project}/${project}.csproj`, '-c', 'Release', '--nologo', '-v', 'quiet'])
  }
  run('npm', ['run', 'build:keycloak-theme', '--prefix', 'web'])
  run('bash', ['scripts/lib/build-keycloak-provider.sh'])
  run('bash', ['scripts/lib/install-modules.sh'])
  run('bash', ['scripts/lib/install-sample-templates.sh'])
}

/**
 * Sends one http request, or one https request when the URL starts with `https:`, where `tls` adds TLS options such as `ca`
 * and `servername`. It resolves with `{ status, headers, setCookie, body }`. A failed connection gives status 0 and the error as the body.
 */
function send(url, { method = 'GET', headers = {}, body, tls } = {}) {
  return new Promise((resolve) => {
    const transport = url.startsWith('https:') ? https : http
    const request = transport.request(url, { method, headers, ...tls }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          setCookie: response.headers['set-cookie'] ?? [],
          body: Buffer.concat(chunks).toString(),
        }),
      )
    })
    request.setTimeout(30000, () => request.destroy(new Error('timeout')))
    request.on('error', (error) => resolve({ status: 0, headers: {}, setCookie: [], body: String(error) }))
    request.end(body)
  })
}

/**
 * Polls until `check` gives a value that is not undefined, for `seconds`, and throws `message` when it never does. A `message`
 * that is a function is called at that point, so its text can hold what the hosts printed by then.
 */
async function waitUntil(check, seconds, message) {
  for (let i = 0; i < seconds; i++) {
    if (i > 0) await sleep(1000)
    const value = await check()
    if (value !== undefined) return value
  }
  throw new Error(typeof message === 'function' ? message() : message)
}

// The names of the settings that the hosts read, which the caller's environment must not leak into the stack.
const settingPrefixes = ['Ai__', 'Studio__', 'Tenants__', 'Tenancy__', 'ConnectionStrings__', 'Platform__', 'Admin__', 'IdentityProvider__', 'Scenarios__', 'Health__', 'Modules__', 'Templates__', 'Extensions__', 'Cell__', 'ASPNETCORE_', 'SSL_CERT_', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy']

function hostEnvironment(settings) {
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'DOTNET_ENVIRONMENT' && !settingPrefixes.some((prefix) => name.startsWith(prefix))),
  )
  return { ...base, ...settings }
}

/** The folder of the system's trusted certificates, which `SSL_CERT_DIR` replaces for OpenSSL, so the agent host keeps the public roots. */
function systemCertDir() {
  if (process.env.SSL_CERT_DIR) return process.env.SSL_CERT_DIR
  const directory = /OPENSSLDIR: "(.*)"/.exec(run('openssl', ['version', '-d']))?.[1] ?? '/usr/lib/ssl'
  return join(directory, 'certs')
}

/**
 * Makes the certificate of the tenant hosts in `folder`, signed by an authority of its own, and a folder, `trustDir`, that holds
 * that authority alone. The certificate covers `*.eval.localhost`, see tenantDomain, and the agent host reads `trustDir` through
 * SSL_CERT_DIR. Returns `{ serverDir, trustDir }`, the folder of the server certificate and the trust folder.
 * @param {string} folder A folder of the run, which holds the new authority and the certificate.
 * @returns {{ serverDir: string, trustDir: string }}
 */
export function issueTenantCertificate(folder) {
  const { serverDir, trustDir } = issuePostgresCertificate({ folder, openssl: (...args) => run('openssl', args), name: `*.${tenantDomain}` })
  run('openssl', ['rehash', trustDir])
  return { serverDir, trustDir }
}

/**
 * Starts a CONNECT proxy on a free loopback port. A tunnel to a tenant host on 443 goes to the server's https port, see
 * tunnelTarget, so the agent host reaches the tenant's MCP server at its own address. `close` ends the proxy and every tunnel.
 * @param {number} httpsPort The https port of the server that answers for the tenant hosts.
 * @returns {Promise<{ url: string, close(): void }>} `url` is the address of the proxy, for HTTPS_PROXY.
 */
export async function startTunnelProxy(httpsPort) {
  const sockets = new Set()
  const server = http
    .createServer((_, response) => {
      response.writeHead(405)
      response.end()
    })
    .on('connect', (connect, client, head) => {
      const { host, port } = tunnelTarget(connect.url, httpsPort)
      const upstream = net.connect(port, host, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        upstream.write(head)
        upstream.pipe(client)
        client.pipe(upstream)
      })
      sockets.add(client).add(upstream)
      upstream.on('error', () => client.destroy())
      client.on('error', () => upstream.destroy())
      upstream.on('close', () => sockets.delete(upstream))
      client.on('close', () => sockets.delete(client))
    })
  const port = await freePort()
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${port}`,
    close() {
      server.close()
      for (const socket of sockets) socket.destroy()
    },
  }
}

/**
 * The settings of the agent host that reads the tenant directory and calls each tenant's MCP server through the proxy at
 * `proxyUrl`, trusting the run's authority in `trustDir` next to the system's roots. The model side is agentEnvironment, with
 * `binding` or `answersFile`. The agent host runs in Testing, see the header of this file.
 * @param {{ healthUrl: string, platform: string, secretKey: string, proxyUrl: string, trustDir: string, engineUrl?: string, binding?: string, answersFile?: string }} options
 * @returns {Record<string, string>}
 */
export function agentHostSettings({ healthUrl, platform, secretKey, proxyUrl, trustDir, engineUrl, binding, answersFile }) {
  return {
    DOTNET_ENVIRONMENT: 'Testing',
    Health__Urls: healthUrl,
    Tenancy__Source: 'directory',
    Tenancy__RefreshInterval: '00:00:02',
    ConnectionStrings__Platform: platform,
    Platform__SecretKey: secretKey,
    HTTPS_PROXY: proxyUrl,
    https_proxy: proxyUrl,
    SSL_CERT_DIR: `${trustDir}:${systemCertDir()}`,
    ...(engineUrl ? { Ai__EngineUrl: engineUrl } : {}),
    ...agentEnvironment({ binding, answersFile }),
  }
}

/**
 * Signs in to Keycloak as the `axis-admin` client, and returns `admin(method, path, body, ...statuses)`. It calls the admin API
 * with that token, and throws unless the status is one of `statuses`. `body` is sent as JSON when it is not undefined.
 * @param {{ keycloakUrl: string, adminSecret: string }} options
 * @returns {Promise<(method: string, path: string, body?: unknown, ...statuses: number[]) => Promise<{ status: number, headers: object, setCookie: string[], body: string }>>}
 */
export async function keycloakAdmin({ keycloakUrl, adminSecret }) {
  const token = await send(`${keycloakUrl}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'axis-admin', client_secret: adminSecret }).toString(),
  })
  if (token.status !== 200) throw new Error(`The admin token of Keycloak answered ${token.status}: ${token.body}`)
  const accessToken = JSON.parse(token.body).access_token
  return async (method, path, body, ...statuses) => {
    const json = body === undefined ? undefined : JSON.stringify(body)
    const headers = { authorization: `Bearer ${accessToken}` }
    if (json !== undefined) headers['content-type'] = 'application/json'
    const response = await send(`${keycloakUrl}${path}`, { method, headers, body: json })
    if (!statuses.includes(response.status)) throw new Error(`${method} ${path} answered ${response.status}: ${response.body}`)
    return response
  }
}

/**
 * Prepares the new realm `realm` for an author who uses the Ask AI agent. The realm's `axis` client gets `redirectUris` and
 * `roles`. The agent client `axis-agent` gets a roles mapper and a scope mapping of those roles, because its exchanged token
 * needs the author role, see docs/reference/authoring-requests.md#acting-for-the-author. The account `username` gets `roles`, a
 * password and an authenticator of its own. `admin` is the admin call of keycloakAdmin.
 * @param {{ admin: (method: string, path: string, body?: unknown, ...statuses: number[]) => Promise<{ status: number, headers: object, setCookie: string[], body: string }>, realm: string, redirectUris: string[], roles: string[], username: string }} options
 * @returns {Promise<{ username: string, password: string, secret: string }>} The password, and the Base32 secret of the authenticator.
 */
export async function prepareAuthoringRealm({ admin, realm, redirectUris, roles, username }) {
  await preparePlatformClient({ admin, realm, redirectUris, roles })
  // The agent host's client has no full scope, so the author's roles reach its exchanged token through a roles mapper and a
  // scope mapping of the platform client's roles. The send refuses a token without the author role.
  await mapPlatformRoles({ admin, realm, clientId: 'axis-agent' })
  return addAuthoringAccount({ admin, realm, roles, username })
}

/**
 * Gives the tokens of the client `clientId` the person's roles of the realm's `axis` client: a roles mapper and a scope
 * mapping of those roles, which a client without full scope needs. It stands in for a realm that puts the roles into every
 * client's tokens, see docs/reference/authoring-requests.md#acting-for-the-author. `admin` is the admin call of keycloakAdmin.
 * @param {{ admin: (method: string, path: string, body?: unknown, ...statuses: number[]) => Promise<{ status: number, headers: object, setCookie: string[], body: string }>, realm: string, clientId: string }} options
 * @returns {Promise<void>}
 */
export async function mapPlatformRoles({ admin, realm, clientId }) {
  const platformList = await admin('GET', `/admin/realms/${realm}/clients?clientId=axis`, undefined, 200)
  const platform = JSON.parse(platformList.body)[0]
  const clientList = await admin('GET', `/admin/realms/${realm}/clients?clientId=${encodeURIComponent(clientId)}`, undefined, 200)
  const clientPath = `/admin/realms/${realm}/clients/${JSON.parse(clientList.body)[0].id}`
  await admin('POST', `${clientPath}/protocol-mappers/models`, rolesMapper(), 201)
  const platformRoles = await admin('GET', `/admin/realms/${realm}/clients/${platform.id}/roles`, undefined, 200)
  await admin('POST', `${clientPath}/scope-mappings/clients/${platform.id}`, JSON.parse(platformRoles.body), 204)
}

/**
 * Adds one more account to a realm that prepareAuthoringRealm prepared: `username` gets the client roles `roles` of the
 * realm's `axis` client, a password and an authenticator of its own.
 * @param {{ admin: (method: string, path: string, body?: unknown, ...statuses: number[]) => Promise<{ status: number, headers: object, setCookie: string[], body: string }>, realm: string, roles: string[], username: string }} options
 * @returns {Promise<{ username: string, password: string, secret: string }>} The password, and the Base32 secret of the authenticator.
 */
export async function addAuthoringAccount({ admin, realm, roles, username }) {
  const listed = await admin('GET', `/admin/realms/${realm}/clients?clientId=axis`, undefined, 200)
  const { id } = JSON.parse(listed.body)[0]
  const client = { id, path: `/admin/realms/${realm}/clients/${id}` }
  const password = secret()
  const otp = newOtpSecret()
  await addAccount({
    admin,
    realm,
    client,
    username,
    email: username,
    firstName: 'Author',
    password,
    credential: otpCredential(otp),
    roles,
  })
  return { username, password, secret: otp }
}

/**
 * Starts the stack and returns `{ serverPort, httpsPort, keycloakUrl, engineUrl, agentHealthUrl, request, secureRequest, logs, stop, settings }`.
 * `engineUrl` is the address of NexKit's engine on 127.0.0.1, which the server and the agent host get as `Ai__EngineUrl`. `settings` is
 * `{ server, agent }`, the environment that each host is started with, so a test can check the address that each one holds.
 * `request(host, path, { method, headers, body })`
 * sends an http request to the server with the Host header `host:serverPort`, and answers `{ status, headers, setCookie, body }`.
 * `secureRequest(host, path, { method, headers, body })` does the same over https on `httpsPort`, with the Host header `host` and the run's authority as the only root.
 * `logs()` is the output of the hosts, and `stop()` ends everything and removes the folder, and may be called twice.
 * Give `binding` or `answersFile` for the agent host, see agentEnvironment. The tests of the stack take what createTenant needs from the other fields.
 * `engineCommand` is for the stack's own test only. It is an array that replaces the engine container's command, as the
 * arguments of the image's entry point. The stack test uses it to start an engine that runs but never answers `describe`, which
 * makes the start fail and leaves no container. Nothing else passes it.
 * The engine starts first and must answer `describe` before PostgreSQL starts, so a broken engine fails the start within seconds.
 */
export async function startStack({ binding, answersFile, engineCommand } = {}) {
  // Checks the agent host's model settings before anything starts.
  agentEnvironment({ binding, answersFile })
  buildStack()

  const folder = mkdtempSync(join(tmpdir(), 'axis-ai-eval-'))
  const logFiles = []
  const children = []
  const containers = []
  let stopped = false

  let proxy

  const stop = async () => {
    if (stopped) return
    stopped = true
    proxy?.close()
    await Promise.all(
      children.map(async ({ child, exited }) => {
        if (child.exitCode !== null || child.signalCode !== null) return
        child.kill('SIGTERM')
        // A host that ignores SIGTERM must not hang the run.
        const killer = setTimeout(() => child.kill('SIGKILL'), 15_000)
        await exited
        clearTimeout(killer)
      }),
    )
    for (const container of containers) spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' })
    rmSync(folder, { recursive: true, force: true })
  }

  const logs = () =>
    logFiles
      .map(({ name, file }) => {
        let text = ''
        try {
          text = readFileSync(file, 'utf8')
        } catch {
          // The folder is gone after stop.
        }
        return `--- ${name} ---\n${text}`
      })
      .join('\n')

  // Starts a host from its built dll and writes its output to a log file in the folder.
  const start = (name, command, args, { cwd, settings }) => {
    const file = join(folder, `${name}.log`)
    logFiles.push({ name, file })
    const output = openSync(file, 'a')
    const child = spawn(command, args, { cwd, env: hostEnvironment(settings), stdio: ['ignore', output, output] })
    closeSync(output)
    const entry = { child, exited: new Promise((resolve) => child.once('close', resolve)) }
    children.push(entry)
    return entry
  }

  const exitedBefore = (entry, name) => {
    if (entry.child.exitCode !== null || entry.child.signalCode !== null) {
      throw new Error(`${name} exited with ${entry.child.exitCode ?? entry.child.signalCode} before it was ready.`)
    }
  }

  try {
    const passwords = { postgres: secret(), schema: secret(), platform: secret(), admin: secret(), scenario: secret() }
    const adminSecret = secret()
    const secretKey = randomBytes(32).toString('base64')
    const suffix = `${process.pid}-${randomBytes(3).toString('hex')}`

    // 1. NexKit's engine, which the agent host calls for every authoring request, see docs/reference/authoring-request-engine.md#the-calls.
    // It runs from the listed image with the limits of the Compose service engine. It starts first and needs nothing else, so a broken
    // engine fails the start within seconds, not after Keycloak's start. It must answer describe before the other hosts start.
    const engine = `axis-ai-eval-engine-${suffix}`
    const engineImage = listedImage(root, 'ghcr.io/phuongnse/nexkit-engine')
    containers.push(engine)
    run('docker', [
      'run', '-d', '--name', engine, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '-p', '127.0.0.1::8080',
      ...(engineCommand ? ['--entrypoint', engineCommand[0], engineImage, ...engineCommand.slice(1)] : [engineImage]),
    ])
    const engineLog = () => {
      const log = spawnSync('docker', ['logs', engine], { encoding: 'utf8' })
      return `${log.stdout}${log.stderr}`
    }
    const engineStopped = () => new Error(`NexKit's engine stopped before it answered describe\n${engineLog()}`)
    // Docker publishes no port for a container that has stopped, so a failed lookup means the engine stopped at once.
    const published = spawnSync('docker', ['port', engine, '8080/tcp'], { encoding: 'utf8' })
    if (published.status !== 0 || published.stdout.trim() === '') throw engineStopped()
    const engineUrl = `http://127.0.0.1:${published.stdout.split('\n')[0].split(':').pop().trim()}`
    await waitUntil(
      async () => {
        const answer = await send(`${engineUrl}/describe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"protocol":1}' })
        if (answer.status === 200) return true
        const running = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', engine], { encoding: 'utf8' }).stdout.trim() === 'true'
        if (!running) throw engineStopped()
        return undefined
      },
      60,
      () => `NexKit's engine did not answer describe after 60 seconds\n${engineLog()}`,
    )

    // 2. PostgreSQL. The init SQL makes the roles of docs/reference/installation-on-premises.md#database-roles and the platform database.
    const initSql = join(folder, 'init-roles.sql')
    writeFileSync(
      initSql,
      [
        `CREATE ROLE axis_platform_schema LOGIN PASSWORD '${passwords.schema}';`,
        `CREATE ROLE axis_platform LOGIN PASSWORD '${passwords.platform}';`,
        `CREATE ROLE axis_admin LOGIN PASSWORD '${passwords.admin}' CREATEDB CREATEROLE;`,
        `CREATE ROLE axis_scenario LOGIN PASSWORD '${passwords.scenario}' CREATEDB;`,
        'CREATE DATABASE axis_platform OWNER axis_platform_schema;',
        '',
      ].join('\n'),
      { mode: 0o644 },
    )
    const postgres = `axis-ai-eval-postgres-${suffix}`
    containers.push(postgres)
    run('docker', [
      'run', '-d', '--name', postgres,
      '-e', 'POSTGRES_USER=postgres', '-e', `POSTGRES_PASSWORD=${passwords.postgres}`,
      '-p', '127.0.0.1::5432',
      '-v', `${initSql}:/docker-entrypoint-initdb.d/init-roles.sql:ro`,
      listedImage(root, 'postgres'),
    ])
    const postgresPort = run('docker', ['port', postgres, '5432/tcp']).split('\n')[0].split(':').pop().trim()
    const connection = (database, user, password) => `Host=127.0.0.1;Port=${postgresPort};Database=${database};Username=${user};Password=${password}`

    // 3. Keycloak, which starts while PostgreSQL gets ready. It starts with an admin client, which `tenant create` signs in as.
    const keycloakPort = await freePort()
    const keycloakUrl = `http://127.0.0.1:${keycloakPort}`
    const keycloak = `axis-ai-eval-keycloak-${suffix}`
    containers.push(keycloak)
    // The breached-password list is a Bloom filter that refuses one random password in 10,000 by default. The specs make
    // many random passwords, so this run asks for one in ten million.
    run('docker', [
      'run', '-d', '--name', keycloak,
      '-e', 'KC_BOOTSTRAP_ADMIN_USERNAME=admin', '-e', `KC_BOOTSTRAP_ADMIN_PASSWORD=${secret()}`,
      '-e', 'KC_BOOTSTRAP_ADMIN_CLIENT_ID=axis-admin', '-e', `KC_BOOTSTRAP_ADMIN_CLIENT_SECRET=${adminSecret}`,
      '-v', `${join(root, 'deploy/keycloak/password-blacklists')}:/opt/keycloak/data/password-blacklists:ro`,
      '-v', `${join(root, 'artifacts/keycloak-theme')}:/opt/keycloak/themes:ro`,
      '-v', `${join(root, 'artifacts/keycloak-providers')}:/opt/keycloak/providers:ro`,
      '-p', `127.0.0.1:${keycloakPort}:${keycloakPort}`,
      listedImage(root, 'quay.io/keycloak/keycloak'), 'start-dev', '--features=cimd', `--http-port=${keycloakPort}`,
      '--spi-password-policy-password-blacklist-false-positive-probability=0.0000001',
    ])

    // Check over TCP: the image's initialization server listens only on the Unix socket, so the check
    // succeeds only after the init script has run.
    await waitUntil(
      () => (spawnSync('docker', ['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0 ? true : undefined),
      60,
      `PostgreSQL was not ready after 60 seconds\n${spawnSync('docker', ['logs', postgres], { encoding: 'utf8' }).stderr}`,
    )
    await waitUntil(
      async () => ((await send(`${keycloakUrl}/realms/master/.well-known/openid-configuration`)).status === 200 ? true : undefined),
      240,
      `Keycloak did not answer after 240 seconds\n${spawnSync('docker', ['logs', keycloak], { encoding: 'utf8' }).stdout}`,
    )

    // 4. The server, which reads tenants from the tenant directory and serves a new tenant after its next refresh.
    // It also serves https with a certificate for every tenant host, signed by an authority that only this run trusts.
    const tls = issueTenantCertificate(folder)
    const serverPort = await freePort()
    const httpsPort = await freePort()
    const studio = join(folder, 'apps')
    mkdirSync(studio)
    const platform = connection('axis_platform', 'axis_platform', passwords.platform)
    const schema = connection('axis_platform', 'axis_platform_schema', passwords.schema)
    const hostSettings = {
      Tenancy__Source: 'directory',
      Tenancy__RefreshInterval: '00:00:02',
      ConnectionStrings__Platform: platform,
      ConnectionStrings__PlatformSchema: schema,
      Platform__SecretKey: secretKey,
      Modules__Path: join(root, 'artifacts/modules'),
      Templates__Path: join(root, 'artifacts/templates'),
      Studio__ApplicationsPath: studio,
      Studio__AuthorRole: 'author',
      Studio__PublisherRole: 'publisher',
      Studio__Tests: 'true',
    }
    const serverSettings = {
      ...hostSettings,
      ASPNETCORE_ENVIRONMENT: 'Testing',
      Ai__EngineUrl: engineUrl,
      ASPNETCORE_URLS: `http://127.0.0.1:${serverPort};https://127.0.0.1:${httpsPort}`,
      Kestrel__Certificates__Default__Path: join(tls.serverDir, 'server.crt'),
      Kestrel__Certificates__Default__KeyPath: join(tls.serverDir, 'server.key'),
    }
    const server = start('server', 'dotnet', [dll('Axis.Server')], { cwd: join(root, 'src/Axis.Server'), settings: serverSettings })
    const request = (host, path, { method = 'GET', headers = {}, body } = {}) =>
      send(`http://127.0.0.1:${serverPort}${path}`, { method, headers: { host: `${host}:${serverPort}`, ...headers }, body })
    const authority = readFileSync(join(tls.trustDir, 'ca.crt'))
    const secureRequest = (host, path, { method = 'GET', headers = {}, body } = {}) =>
      send(`https://127.0.0.1:${httpsPort}${path}`, { method, headers: { host, ...headers }, body, tls: { ca: authority, servername: host } })
    await waitUntil(
      async () => {
        exitedBefore(server, 'The server')
        return (await request('localhost', '/health/ready')).status === 200 ? true : undefined
      },
      120,
      'The server never answered /health/ready with 200.',
    )

    // 5. The publisher. It exits until the server has created the platform tables, so it starts now, and it prints no ready line.
    const publisher = start('publisher', 'dotnet', [dll('Axis.Admin'), 'publisher'], {
      cwd: join(root, 'src/Axis.Admin'),
      settings: {
        ...hostSettings,
        DOTNET_ENVIRONMENT: 'Development',
        Scenarios__ServerConnectionString: connection('postgres', 'axis_scenario', passwords.scenario),
      },
    })
    await sleep(2000)
    exitedBefore(publisher, 'The publisher')

    // 6. The agent host. It calls `https://<tenant host>/mcp` through a CONNECT proxy, which opens the tunnel to the
    // server's https port, and trusts the run's authority next to the system's roots. Plain http, such as Keycloak's, goes direct.
    proxy = await startTunnelProxy(httpsPort)
    const agentPort = await freePort()
    const agentHealthUrl = `http://127.0.0.1:${agentPort}`
    const agentSettings = agentHostSettings({
      healthUrl: agentHealthUrl,
      platform,
      secretKey,
      proxyUrl: proxy.url,
      trustDir: tls.trustDir,
      engineUrl,
      binding,
      answersFile,
    })
    const agentHost = start('agent', 'dotnet', [dll('Axis.Agent')], { cwd: join(root, 'src/Axis.Agent'), settings: agentSettings })
    await waitUntil(
      async () => {
        exitedBefore(agentHost, 'The agent host')
        return (await send(`${agentHealthUrl}/health/ready`)).status === 200 ? true : undefined
      },
      60,
      'The agent host never answered /health/ready with 200.',
    )

    // What `Axis.Admin tenant create` needs, which createTenant reads.
    const adminSettings = {
      DOTNET_ENVIRONMENT: 'Development',
      Tenancy__Source: 'directory',
      Admin__ConnectionString: connection('postgres', 'axis_admin', passwords.admin),
      ConnectionStrings__PlatformSchema: schema,
      Platform__SecretKey: secretKey,
      IdentityProvider__Url: `${keycloakUrl}/`,
      IdentityProvider__AdminClientId: 'axis-admin',
      IdentityProvider__AdminClientSecret: adminSecret,
    }
    return {
      serverPort,
      httpsPort,
      keycloakUrl,
      engineUrl,
      agentHealthUrl,
      request,
      secureRequest,
      logs,
      stop,
      adminSecret,
      adminSettings,
      settings: { server: serverSettings, agent: agentSettings },
    }
  } catch (error) {
    const output = logs()
    await stop()
    error.message = `${error.message}\n${output}`
    throw error
  }
}

/**
 * Gives a case its own tenant, and returns `{ id, host, application, jar, request(path, { method, body }) }`, the signed-in
 * session of the tenant's author. It runs `Axis.Admin tenant create`, adds an author account to the tenant's realm, signs the
 * author in through the server and creates the starting application from its template. `request` sends the session's cookie,
 * and the CSRF header and a JSON body on a write. Each step fails with the tool's output or the HTTP status.
 */
export async function createTenant(stack, { id, start }) {
  const host = tenantHost(id)
  const origin = `http://${host}:${stack.serverPort}`

  const created = spawnSync('dotnet', [dll('Axis.Admin'), 'tenant', 'create', id, '--host', host], {
    cwd: root,
    encoding: 'utf8',
    env: hostEnvironment(stack.adminSettings),
    timeout: 120_000,
  })
  if (created.status !== 0) throw new Error(`tenant create ${id}\n${created.stdout}${created.stderr}`)

  const identity = (url, jar, { method = 'GET', form } = {}) => {
    const body = form ? new URLSearchParams(form).toString() : undefined
    const headers = { ...cookieHeader(jar) }
    if (body !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded'
    return send(url, { method, headers, body })
  }
  const admin = await keycloakAdmin({ keycloakUrl: stack.keycloakUrl, adminSecret: stack.adminSecret })
  // The author signs in on the http address, so the realm's redirect address is that origin.
  const author = await prepareAuthoringRealm({
    admin,
    realm: id,
    redirectUris: [`${origin}/*`],
    roles: ['author', 'publisher'],
    username: `author@${id}.test`,
  })

  const { jar } = await signIn({
    app: (path, cookies, headers) => stack.request(host, path, { headers: { ...cookieHeader(cookies), ...headers } }),
    identity,
    realm: id,
    callbackOrigin: origin,
    returnUrl: '/',
    username: author.username,
    password: author.password,
    secret: author.secret,
  })

  const session = (path, { method = 'GET', body } = {}) => {
    const headers = { ...cookieHeader(jar) }
    if (method !== 'GET' && method !== 'HEAD') headers['x-axis-csrf'] = '1'
    if (body !== undefined) headers['content-type'] = 'application/json'
    return stack.request(host, path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  }
  const application = applicationName(start, id)
  const made = await session('/api/studio/apps', { method: 'POST', body: { name: application, template: startingTemplate(start) } })
  if (made.status !== 201) throw new Error(`Creating the application ${application} answered ${made.status}: ${made.body}`)
  return { id, host, application, jar, request: session }
}
