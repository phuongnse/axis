import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Browser } from '@playwright/test'
import { runAdmin, startPublisher } from './admin-tool'
import { startDirectoryServer } from './directory-server'
import { required } from './server-settings'

/** The settings that make a server or a tool a cell, which `runAdmin` also needs for `cell operator client add`. */
export const cellSettings = {
  Cell__Id: 'vn-1',
  Cell__Region: 'vn',
  Cell__TenantDomain: 'localhost',
  Cell__ConsoleHost: 'console.localhost',
}

// The export job stores its ZIP in the MinIO that scripts/e2e.sh starts. The server reads it back for the download.
const exportStorage = {
  Cell__ExportStorage__ServiceUrl: required('AXIS_E2E_EXPORT_STORAGE_URL', 'the address of the export storage'),
  Cell__ExportStorage__Region: required('AXIS_E2E_EXPORT_STORAGE_REGION', 'the region of the export storage'),
  Cell__ExportStorage__Bucket: required('AXIS_E2E_EXPORT_STORAGE_BUCKET', 'the bucket of the export storage'),
  Cell__ExportStorage__AccessKeyId: required('AXIS_E2E_EXPORT_STORAGE_ACCESS_KEY', 'the access key of the export storage'),
  Cell__ExportStorage__SecretAccessKey: required('AXIS_E2E_EXPORT_STORAGE_SECRET_KEY', 'the secret key of the export storage'),
}

/**
 * Adds an operator client to the cell's `axis-operators` realm with `cell operator client add`, as the control plane or a
 * machine client of a spec needs one. The client's id is `prefix` and the time, so two specs never share one. It
 * returns the id and the secret, which the tool prints once.
 */
export async function addOperatorClient(prefix: string): Promise<{ clientId: string; clientSecret: string }> {
  const clientId = `${prefix}-${Date.now()}`
  const added = await runAdmin(['cell', 'operator', 'client', 'add', clientId], 120_000, cellSettings)
  if (added.status !== 0) {
    throw new Error(`cell operator client add printed:\n${added.stdout}\n${added.stderr}`)
  }
  const clientSecret = /client-secret (\S+)/.exec(added.stdout)?.[1]
  if (!clientSecret) throw new Error('The tool prints the secret of the new client once.')
  return { clientId, clientSecret }
}

/**
 * A token of an operator client from `addOperatorClient`, for a machine call to a cell's provisioning API. It asks Keycloak
 * on its plain http address, which is the issuer that a cell's `IdentityProvider__Url` names, so the token's issuer matches.
 */
export async function operatorToken(clientId: string, clientSecret: string): Promise<string> {
  const keycloakUrl = required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak')
  const response = await fetch(`${keycloakUrl}/realms/axis-operators/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  })
  if (!response.ok) throw new Error(`Signing in as ${clientId} failed with HTTP ${response.status}.`)
  return ((await response.json()) as { access_token: string }).access_token
}

/**
 * Starts a cell for a spec: a server on the console host and on the hosts of the tenants under `localhost`, the
 * publisher that runs the jobs the console queues, and a browser that maps every `*.localhost` host on port 443 to the
 * server. `portOffset` is the server's, see `startDirectoryServer`. `serverEnv` adds settings to the server only.
 * `stop` ends the browser, the publisher and the server, and removes the publisher's folder.
 */
export async function startCell(
  portOffset: number,
  serverEnv: Record<string, string> = {},
): Promise<{ server: Awaited<ReturnType<typeof startDirectoryServer>>; browser: Browser; stop(): Promise<void> }> {
  const identityProviderUrl = `${required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak')}/`
  const server = await startDirectoryServer(portOffset, {
    ...cellSettings,
    ...exportStorage,
    Cell__ConsoleClientSecret: 'axis-cell-console-development-secret',
    IdentityProvider__Url: identityProviderUrl,
    ...serverEnv,
  })
  // The create job encrypts its first backup and creates the application's folder, so the publisher needs a backup key
  // and an applications folder.
  const folder = mkdtempSync(path.join(os.tmpdir(), 'axis-cell-'))
  const backupKeyFile = path.join(folder, 'backup.key')
  writeFileSync(backupKeyFile, randomBytes(32).toString('base64'))
  const applications = path.join(folder, 'applications')
  mkdirSync(applications)
  let publisher: Awaited<ReturnType<typeof startPublisher>> | undefined
  let browser: Browser | undefined
  const stop = async () => {
    await browser?.close()
    await publisher?.stop()
    await server.stop()
    rmSync(folder, { recursive: true, force: true })
  }
  try {
    // The run's shared publisher runs no provisioning jobs, so this one runs the jobs that the console queues.
    publisher = await startPublisher({
      ...cellSettings,
      ...exportStorage,
      Cell__BackupKeyFile: backupKeyFile,
      Studio__ApplicationsPath: applications,
      IdentityProvider__Url: identityProviderUrl,
    })
    browser = await chromium.launch({
      args: [`--host-resolver-rules=MAP *.localhost:443 127.0.0.1:${server.httpsPort}`],
    })
  } catch (error) {
    await stop()
    throw error
  }
  return { server, browser: browser!, stop }
}
