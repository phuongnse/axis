import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { sparePort } from './activate'
import { psql } from './postgres'
import { required } from './server-settings'

const repositoryRoot = path.resolve(import.meta.dirname, '..', '..')
const controlPlaneProject = path.join(repositoryRoot, 'controlplane', 'src', 'Axis.ControlPlane')
const controlPlaneDll = path.join(controlPlaneProject, 'bin', 'Release', 'net10.0', 'Axis.ControlPlane.dll')
const readyTimeout = 90_000

/**
 * Starts an https server that forwards every request to Keycloak and keeps Keycloak's own host. The control plane's
 * cell link needs an https token URL, and the E2E Keycloak listens on http only. Keycloak writes the host of the
 * request into the token's issuer, so a forward with the proxy's host would give an issuer that the cell refuses. It
 * uses the certificate of the run. `url` is the token URL of the operator realm. `stop` ends the server.
 */
export async function startTokenProxy(): Promise<{ url: string; stop(): Promise<void> }> {
  const keycloak = new URL(required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak'))
  const server = https.createServer(
    {
      key: readFileSync(required('AXIS_E2E_TLS_KEY', 'the path of the private key of the run')),
      cert: readFileSync(required('AXIS_E2E_TLS_CERT', 'the path of the certificate of the run')),
    },
    (request, response) => {
      const forward = http.request(
        {
          host: keycloak.hostname,
          port: keycloak.port,
          method: request.method,
          path: request.url,
          headers: { ...request.headers, host: keycloak.host },
        },
        (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(response)
        },
      )
      forward.on('error', () => {
        response.writeHead(502).end()
      })
      request.pipe(forward)
    },
  )
  const port = await sparePort()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    url: `https://localhost:${port}/realms/axis-operators/protocol/openid-connect/token`,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** Creates `database` for `owner` in the E2E PostgreSQL container, unless it exists. */
function createDatabase(database: string, owner: string) {
  if (psql('postgres', `SELECT 1 FROM pg_database WHERE datname = '${database}'`).length === 0) {
    psql('postgres', `CREATE DATABASE ${database} OWNER ${owner}`)
  }
}

/** The connection string of `database` for `role` on the host and port of the run's PostgreSQL container. */
function connectionString(database: string, role: string): string {
  const runtime = required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role')
  const port = /(?:^|;)Port=(\d+)/.exec(runtime)?.[1]
  if (!port) throw new Error('AXIS_E2E_DATABASE holds no port.')
  return `Host=127.0.0.1;Port=${port};Database=${database};Username=${role};Password=axis`
}

/**
 * Starts a control plane of the spec's own, with its own databases `axis_cp_<name>` and `axis_dir_<name>`, and returns
 * once it answers /health/live. The run's shared control plane has no cell, which sign-up.spec.ts relies on, and a
 * second process on its databases would also take that spec's `provisionTenant` jobs. Two specs that run side by side
 * need their own `options.name` each, which defaults to `journey`. This one is the control plane of
 * the region `vn` with the tenant domain `localhost`, offers the Approvals application, and has one cell, `vn-1`, which
 * it reaches at `cell.internalUrl` with the token of `cell.clientId` from `cell.tokenUrl`. The run's certificate is its
 * client certificate and the authority it trusts. Once the directory has migrated, the function seeds the region and the
 * cell in it. `options.env` is added last, so it adds settings and replaces the ones above. The output goes to
 * artifacts/logs/e2e-controlplane-<name>.log. `stop` ends it with SIGTERM, and with SIGKILL after 15 seconds.
 */
export async function startControlPlane(
  cell: {
    internalUrl: string
    tokenUrl: string
    clientId: string
    clientSecret: string
  },
  options: { name?: string; env?: Record<string, string> } = {},
): Promise<{ url: string; stop(): Promise<void> }> {
  const name = options.name ?? 'journey'
  const controlPlaneDatabase = `axis_cp_${name}`
  const directoryDatabase = `axis_dir_${name}`
  const logPath = path.join(repositoryRoot, 'artifacts', 'logs', `e2e-controlplane-${name}.log`)
  createDatabase(controlPlaneDatabase, 'axis_controlplane')
  createDatabase(directoryDatabase, 'axis_directory')
  const url = `http://127.0.0.1:${await sparePort()}`
  const certificate = required('AXIS_E2E_TLS_CERT', 'the path of the certificate of the run')
  const key = required('AXIS_E2E_TLS_KEY', 'the path of the private key of the run')
  mkdirSync(path.dirname(logPath), { recursive: true })
  const log = createWriteStream(logPath)
  const child = spawn('dotnet', [controlPlaneDll, '--contentRoot', controlPlaneProject], {
    env: {
      ...process.env,
      ASPNETCORE_URLS: url,
      ASPNETCORE_ENVIRONMENT: 'Testing',
      ControlPlane__Region: 'vn',
      ControlPlane__TenantDomain: 'localhost',
      ControlPlane__ConnectionString: connectionString(controlPlaneDatabase, 'axis_controlplane'),
      ControlPlane__DirectoryConnectionString: connectionString(directoryDatabase, 'axis_directory'),
      ControlPlane__Dns__Provider: 'InMemory',
      ControlPlane__MailFrom: 'no-reply@localhost',
      ControlPlane__Mail__Host: '127.0.0.1',
      ControlPlane__Mail__Port: required('AXIS_E2E_MAILPIT_SMTP_PORT', 'the SMTP port of Mailpit'),
      ControlPlane__Mail__UseTls: 'false',
      ControlPlane__PublicUrl: url,
      ControlPlane__SignUp__ChallengeKey: 'ZTJlLXNpZ24tdXAtY2hhbGxlbmdlLWtleS1mb3ItdGVzdHM=',
      ControlPlane__SignUp__Terms__Version: '2026-01',
      ControlPlane__SignUp__Terms__Urls__en: 'https://example.com/terms/en',
      ControlPlane__SignUp__Terms__Urls__vi: 'https://example.com/terms/vi',
      ControlPlane__SignUp__Dpa__Version: '2026-01',
      ControlPlane__SignUp__Dpa__Urls__en: 'https://example.com/dpa/en',
      ControlPlane__SignUp__Dpa__Urls__vi: 'https://example.com/dpa/vi',
      ControlPlane__SignUp__Privacy__Version: '2026-01',
      ControlPlane__SignUp__Privacy__Urls__en: 'https://example.com/privacy/en',
      ControlPlane__SignUp__Privacy__Urls__vi: 'https://example.com/privacy/vi',
      ControlPlane__SignUp__LicencesUrl: 'https://example.com/licences',
      ControlPlane__SignUp__Applications__0__Id: 'approvals',
      ControlPlane__SignUp__Applications__0__Titles__en: 'Approvals',
      ControlPlane__SignUp__Applications__0__Titles__vi: 'Phê duyệt',
      ControlPlane__SignUp__Applications__0__Descriptions__en: 'Requests and their approval steps for your team.',
      ControlPlane__SignUp__Applications__0__Descriptions__vi: 'Yêu cầu và các bước phê duyệt cho nhóm của bạn.',
      ControlPlane__Plans__0__Code: 'trial',
      ControlPlane__Plans__0__Version: '1',
      ControlPlane__Plans__0__Name__en: 'Trial',
      ControlPlane__Plans__0__Name__vi: 'Dùng thử',
      ControlPlane__Plans__0__IncludedUsers: '10',
      ControlPlane__Plans__0__Trial: 'true',
      ControlPlane__Plans__0__Quotas__storage: '1073741824',
      ControlPlane__Plans__0__Quotas__applications: '10',
      ControlPlane__Plans__0__Quotas__emailsPerDay: '500',
      ControlPlane__Plans__0__Quotas__packageCpuSecondsPerDay: '0',
      ControlPlane__Plans__0__Quotas__concurrentImports: '2',
      ControlPlane__Plans__0__Quotas__concurrentConnectorCalls: '5',
      ControlPlane__Plans__0__Quotas__concurrentQueries: '10',
      ControlPlane__Plans__0__Quotas__workerWeight: '2',
      ControlPlane__Plans__0__Quotas__authoringRequests: '100',
      ControlPlane__Cells__0__Id: 'vn-1',
      ControlPlane__Cells__0__InternalUrl: cell.internalUrl,
      ControlPlane__Cells__0__TokenUrl: cell.tokenUrl,
      ControlPlane__Cells__0__ClientId: cell.clientId,
      // bash cannot export a name with a hyphen, so the secret goes through this environment.
      'ControlPlane__CellSecrets__vn-1': cell.clientSecret,
      ControlPlane__CellClientCertificate__Path: certificate,
      ControlPlane__CellClientCertificate__KeyPath: key,
      ControlPlane__CellCertificateAuthorityPath: certificate,
      ...options.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(log, { end: false })
  child.stderr.pipe(log, { end: false })
  let exitCode: number | null | undefined
  const exited = new Promise<void>((resolve) =>
    child.once('close', (code) => {
      exitCode = code ?? -1
      log.end()
      resolve()
    }),
  )
  const stop = async () => {
    if (exitCode === undefined) {
      child.kill('SIGTERM')
      // A control plane that ignores SIGTERM must not hang the spec.
      const killer = setTimeout(() => child.kill('SIGKILL'), 15_000)
      await exited
      clearTimeout(killer)
    }
  }
  const failure = (reason: string) => {
    const lines = readFileSync(logPath, 'utf8').split('\n').slice(-100).join('\n')
    return new Error(`${reason} Last lines of ${path.relative(repositoryRoot, logPath)}:\n${lines}`)
  }

  try {
    const deadline = Date.now() + readyTimeout
    for (;;) {
      if (exitCode !== undefined) throw failure(`The control plane exited with code ${exitCode} before it was ready.`)
      if (await answersLive(url)) break
      if (Date.now() > deadline) throw failure(`The control plane did not answer within ${readyTimeout / 1000} seconds.`)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    // The directory has migrated by now. The cap is high because the control plane counts every tenant of the shared
    // platform database against it, which the other cell specs fill too.
    psql(
      directoryDatabase,
      `INSERT INTO directory.regions (code, tenant_domain, api_url) VALUES ('vn', 'localhost', 'https://api.localhost') ON CONFLICT DO NOTHING; INSERT INTO directory.cells (id, region_code, internal_url, cap) VALUES ('vn-1', 'vn', '${cell.internalUrl}', 1000) ON CONFLICT DO NOTHING`,
    )
  } catch (error) {
    await stop()
    throw error
  }
  return { url, stop }
}

async function answersLive(url: string): Promise<boolean> {
  try {
    return (await fetch(`${url}/health/live`)).status === 200
  } catch {
    return false
  }
}
