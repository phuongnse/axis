import path from 'node:path'
import { runServer, sparePort } from './activate'
import {
  engineUrl,
  extensionsPath,
  modulesPath,
  platformSecretKey,
  repoRoot,
  required,
  templatesPath,
} from './server-settings'

/** The https port of the server that `startDirectoryServer` starts on `portOffset`. */
export function tenantHttpsPort(portOffset: number): number {
  return Number(required('AXIS_E2E_TENANT_HTTPS_PORT', 'the https port of the server of a created tenant')) + portOffset
}

/**
 * Starts a server that reads its tenants from the tenant directory, not from configuration, and serves them over
 * https on `AXIS_E2E_TENANT_HTTPS_PORT` with the certificate that scripts/e2e.sh makes for the run. It also listens
 * on plain http on a spare port, only for the readiness check, because Node's fetch refuses the self-signed
 * certificate. It runs in Testing, because appsettings.Development.json lists tenants and startup activation, which
 * the directory source refuses, and Testing still allows the plain-http address of Keycloak. It sets
 * `Users:AdministratorRole` to the value of appsettings.Development.json, because Testing has none and nobody could
 * use the users page without it. It reads the tenant
 * directory when it starts, so it serves every tenant that `tenant create` has made by then. It shares the platform
 * database with the other E2E servers. It returns once the server answers ready and its https port accepts a
 * connection, and it writes its output to `artifacts/logs/e2e-directory-server-<portOffset>.log`. `stop` ends it,
 * see `runServer`.
 *
 * Playwright runs specs in parallel, so two specs that start this server at once need two ports. Each spec passes its
 * own `portOffset`, which is added to `AXIS_E2E_TENANT_HTTPS_PORT`. The browser maps the host on port 443 to the
 * returned `httpsPort`, so the offset does not show in any address.
 *
 * `env` adds settings to the server's environment, such as the `Cell__*` settings that make it a cell.
 */
export async function startDirectoryServer(
  portOffset = 0,
  env: Record<string, string> = {},
): Promise<{ httpsPort: number; stop(): Promise<void> }> {
  const httpsPort = tenantHttpsPort(portOffset)
  const httpUrl = `http://127.0.0.1:${await sparePort()}`
  const log = path.join(repoRoot, 'artifacts', 'logs', `e2e-directory-server-${portOffset}.log`)
  const { stop } = await runServer(httpUrl, {
    ASPNETCORE_URLS: `${httpUrl};https://127.0.0.1:${httpsPort}`,
    ASPNETCORE_ENVIRONMENT: 'Testing',
    Ai__EngineUrl: engineUrl,
    Tenancy__Source: 'directory',
    Users__AdministratorRole: 'tenant-administrator',
    ConnectionStrings__Platform: required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role'),
    ConnectionStrings__PlatformSchema: required(
      'AXIS_E2E_SCHEMA_DATABASE',
      'the PostgreSQL connection string of the schema role',
    ),
    Platform__SecretKey: platformSecretKey,
    Kestrel__Certificates__Default__Path: required('AXIS_E2E_TLS_CERT', 'the path of the certificate of the run'),
    Kestrel__Certificates__Default__KeyPath: required('AXIS_E2E_TLS_KEY', 'the path of the private key of the run'),
    Extensions__Path: extensionsPath,
    Modules__Path: modulesPath,
    Templates__Path: templatesPath,
    ...env,
  }, { ports: [httpsPort], log })
  return { httpsPort, stop }
}
