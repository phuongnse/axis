import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { runAdmin, startPublisher } from './admin-tool'
import { csrfHeaders } from './csrf'
import { startDirectoryServer } from './directory-server'
import { submitCode, submitPassword } from './keycloak'
import { holdAdvisoryLock } from './postgres'
import { required } from './server-settings'
import { expect } from './test'
import { liveTotp } from './totp'
import { text } from './texts'
import {
  addAuthoringAccount,
  issueTenantCertificate,
  keycloakAdmin,
  prepareAuthoringRealm,
  startTunnelProxy,
  tenantHost,
} from '../../scripts/lib/ai-eval-stack.mjs'

// The tenant setup, the sign-in, the Ask AI call, the publisher, the read and scenario helpers and the lock that the AI authoring
// specs share, see the Ask AI agent spec in docs/testing-e2e-stack.md.

/** Axis's checklist, word for word as a plan must give it, see docs/reference/authoring-requests.md#states. */
const planChecklist = [
  'The draft does what the request and the approved plan say, and nothing more.',
  'A change that a built-in module covers uses it, with a customization layer.',
  'Each behaviour that the draft adds or changes has a scenario.',
  'Every text the draft adds has each locale the application offers.',
]

/** The parts of a plan that `planAnswer` may add to its summary and its one change, as the plan's shape names them. */
export interface PlanExtras {
  questions?: { question: string; options: string[]; recommended: number }[]
  decisions?: { decision: string; reason: string }[]
  risks?: string[]
  checks?: string[]
  details?: string[]
}

/**
 * The answer of a scripted model that ends planning, shaped as a Messages API response: one `propose_plan` call for `application`
 * with a plan of the plan's shape. Its summary is `summary` and its only change is "Change: <summary>", so a page that shows the
 * summary and the changes finds each text once. `extra` adds the plan's questions, decisions, risks, checks and details, which
 * the plan has none of by default.
 */
export function planAnswer(
  application: string,
  summary: string,
  usage: { input_tokens: number; output_tokens: number },
  extra: PlanExtras = {},
) {
  return {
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
            ...extra,
          },
        },
      },
    ],
    stop_reason: 'tool_use',
    usage,
  }
}

/** The findings and criteria that `reviewAnswer` may give, in the review's shape. */
export interface ReviewExtras {
  findings?: { severity: 'blocking' | 'suggestion'; text: string; file: string | null; path: string | null }[]
  /** The plan's checks, word for word: the review meets each of them. */
  checks?: string[]
}

/**
 * The answer of a scripted model that ends a review, shaped as a Messages API response: a text answer in the review's shape, see
 * docs/reference/authoring-requests.md#states. By default the review passes with no finding and no criteria, because the plan of
 * `planAnswer` has no checks, and each item of Axis's checklist is met. `extra` gives findings, and the plan's checks, each of
 * which the review meets. The review passes while no finding is blocking.
 */
export function reviewAnswer(usage: { input_tokens: number; output_tokens: number }, extra: ReviewExtras = {}) {
  const findings = extra.findings ?? []
  const review = {
    outcome: findings.some((finding) => finding.severity === 'blocking') ? 'findings' : 'passed',
    summary: 'The draft does the request.',
    findings,
    criteria: (extra.checks ?? []).map((check) => ({ check, outcome: 'met', note: null })),
    checklist: planChecklist.map((item) => ({ item, outcome: 'met', note: null })),
  }
  return { content: [{ type: 'text', text: JSON.stringify(review) }], stop_reason: 'end_turn', usage }
}

/** An author's account in a tenant's realm: its name, its password and the Base32 secret of its authenticator. */
export interface AuthoringAccount {
  username: string
  password: string
  secret: string
}

/** Signs `account` in on the tenant's `host` in `context` and leaves the page on the tenant's home. */
export async function signIn(context: BrowserContext, host: string, account: AuthoringAccount): Promise<Page> {
  const page = await context.newPage()
  await page.goto(`https://${host}/api/auth/sign-in?returnUrl=/`)
  await submitPassword(page, account.username, account.password)
  await submitCode(page, await liveTotp(account.secret))
  await page.waitForURL(`https://${host}/`)
  return page
}

/** Sends `request` from the Ask AI panel of the Studio of `application` on `host` and waits until the page of the new request opens. */
export async function askAi(page: Page, host: string, application: string, request: string): Promise<void> {
  await page.goto(`https://${host}/studio?app=${application}`)
  await page.getByTestId('studio-ask-ai').click()
  await page.getByRole('textbox', { name: text('shell.studio.askAi.text'), exact: true }).fill(request)
  await page.getByTestId('studio-ask-ai-send').click()
  await page.waitForURL(/view=requests&request=/)
}

/**
 * The spec's own publisher, with the server's Studio settings, the scenario role and the runtime role. The runtime role
 * gives it the write lock that an accept takes, so without it the accept fails with "The draft is not found."
 * It runs alone under the publishers' lock. See the layer test of the Ask AI agent spec. `env` adds settings after these,
 * such as the application package host of the package spec. The AI specs pass none.
 */
export function startSpecPublisher(applications: string, env: Record<string, string> = {}) {
  return startPublisher(
    {
      Studio__ApplicationsPath: applications,
      Studio__AuthorRole: 'author',
      ConnectionStrings__Platform: required(
        'AXIS_E2E_DATABASE',
        'the PostgreSQL connection string of the runtime role',
      ),
      Scenarios__ServerConnectionString: required(
        'AXIS_E2E_SCENARIO_DATABASE',
        'the PostgreSQL connection string of the scenario role',
      ),
      ...env,
    },
    { alone: true },
  )
}

/** The advisory lock of the AI authoring specs, "AXISE2EA", distinct from the publishers' lock and the product's own keys. */
const aiSpecLockKey = 0x4158_4953_4532_4541n

/**
 * Takes the lock that keeps the AI authoring specs apart, exclusively, and returns once it is held. An agent host serves
 * every directory tenant, so if two of these specs ran at once, one spec's host could plan the other spec's request with
 * the wrong scripted answers. Each spec holds the lock from its `beforeAll` until its `afterAll` ends, and releases it last.
 */
export function holdAiSpecLock(): Promise<{ release(): Promise<void> }> {
  return holdAdvisoryLock(aiSpecLockKey, 'exclusive')
}

/** A tenant that an AI authoring spec runs on, as startAuthoringTenant makes it. */
export interface AuthoringTenant {
  /** The tenant's host, which the browser maps to the server. */
  host: string
  /** The temp folder of the run, which holds the certificate and the applications. */
  folder: string
  /** The trust folder of the run's certificate, which the agent host trusts next to the system's roots. */
  trustDir: string
  /** The folder of the server's applications, which the publisher serves too. */
  applications: string
  proxy: Awaited<ReturnType<typeof startTunnelProxy>>
  browser: Browser
  /** The first author, who has the roles that startAuthoringTenant was given. */
  author: AuthoringAccount
  /** The other accounts, under the names that startAuthoringTenant was given. */
  accounts: Record<string, AuthoringAccount>
  /** Closes the proxy and the browser, stops the server and removes the folder. */
  stop(): Promise<void>
}

/**
 * Creates the tenant `tenant` with its first administrator, its realm and its accounts, and starts what an AI authoring spec
 * needs on it: a certificate for `*.eval.localhost` in a temp folder, the directory server on `portOffset`, a tunnel proxy and
 * a browser that maps the tenant host to the server. `authorRoles` are the author's roles, and `others` maps the names of
 * further accounts to their roles. The server gets the Studio, Ai and Kestrel settings of the AI authoring specs and the
 * publisher role, so an author with that role may publish. `stop()` ends all of it. If a step fails, the steps that started
 * are ended before the error is thrown. `options.server` adds settings to the server's environment after these, such as a
 * binding's `KeyFile`, which makes the server treat the binding as one that needs the author's own key. `options.previewHost` makes
 * the preview tenant `<tenant>-preview` on that host, before the server starts, because the server reads the tenant directory only
 * at its start. Preview the draft needs that tenant, see docs/reference/ai-authoring-in-studio.md#preview-the-draft.
 */
export async function startAuthoringTenant(
  tenant: string,
  portOffset: number,
  authorRoles: string[],
  others: Record<string, string[]>,
  options: { server?: Record<string, string>; previewHost?: string } = {},
): Promise<AuthoringTenant> {
  const host = tenantHost(tenant)
  const created = await runAdmin(['tenant', 'create', tenant, '--host', host, '--administrator', `first-admin@${tenant}.test`])
  expect(created.status, `${created.stdout}\n${created.stderr}`).toBe(0)
  const admin = await keycloakAdmin({
    keycloakUrl: required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak'),
    adminSecret: required('AXIS_E2E_IDENTITY_ADMIN_SECRET', 'the secret of the axis-admin client'),
  })
  const author = await prepareAuthoringRealm({
    admin,
    realm: tenant,
    redirectUris: [`https://${host}/*`],
    roles: authorRoles,
    username: `author@${tenant}.test`,
  })
  const accounts: Record<string, AuthoringAccount> = {}
  for (const [name, roles] of Object.entries(others)) {
    accounts[name] = await addAuthoringAccount({ admin, realm: tenant, roles, username: `${name}@${tenant}.test` })
  }
  if (options.previewHost !== undefined) {
    const preview = await runAdmin([
      'tenant',
      'create',
      `${tenant}-preview`,
      '--preview-of',
      tenant,
      '--host',
      options.previewHost,
    ])
    expect(preview.status, `${preview.stdout}\n${preview.stderr}`).toBe(0)
  }

  // The tenant's own certificate for `*.eval.localhost`: OpenSSL in the agent host refuses the run's `*.localhost` wildcard, see tenantDomain.
  const folder = await mkdtemp(path.join(os.tmpdir(), `axis-${tenant}-`))
  let server: Awaited<ReturnType<typeof startDirectoryServer>> | undefined
  let proxy: AuthoringTenant['proxy'] | undefined
  let browser: Browser | undefined
  const stop = async () => {
    proxy?.close()
    await browser?.close()
    await server?.stop()
    await rm(folder, { recursive: true, force: true })
  }
  try {
    const tls = issueTenantCertificate(folder)
    const applications = path.join(folder, 'applications')
    await mkdir(applications)
    server = await startDirectoryServer(portOffset, {
      Studio__AuthorRole: 'author',
      Studio__PublisherRole: 'publisher',
      Studio__ApplicationsPath: applications,
      Ai__DefaultBinding: 'scripted',
      Kestrel__Certificates__Default__Path: path.join(tls.serverDir, 'server.crt'),
      Kestrel__Certificates__Default__KeyPath: path.join(tls.serverDir, 'server.key'),
      ...options.server,
    })
    proxy = await startTunnelProxy(server.httpsPort)
    browser = await chromium.launch({
      args: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${server.httpsPort}`],
    })
    return { host, folder, trustDir: tls.trustDir, applications, proxy, browser, author, accounts, stop }
  } catch (error) {
    // No caller holds `stop` yet, so the steps that started are ended here before the setup's error is rethrown.
    await stop().catch(() => undefined)
    throw error
  }
}

/**
 * Makes the application `application` from the built-in `template` in the tenant of `page`, and expects the server to answer
 * 201. The call runs in the page, because the browser maps the tenant host to the server and the request context does not.
 */
export async function createApplication(page: Page, application: string, template: string): Promise<void> {
  const status = await page.evaluate(
    async ({ headers, name, kind }) => {
      const response = await fetch('/api/studio/apps', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, template: kind }),
      })
      return response.status
    },
    { headers: csrfHeaders, name: application, kind: template },
  )
  expect(status).toBe(201)
}

/** A resource as the application's resource list answers it. */
export interface Resource {
  id: string
  kind: string
  name: string | null
}

/** The module's ApprovalStep, as its JSON file holds it, with the fields the journey changes. */
export interface ApprovalStep {
  id: string
  fields: { name: string; values?: string[]; valueLabels?: Record<string, unknown> }[]
}

/** Reads `url` in `page`, with the page's session, and answers its JSON. */
export async function readJson<T>(page: Page, url: string): Promise<T> {
  return (await page.evaluate(async (target) => (await fetch(target)).json(), url)) as T
}

/** Reads `url` in `page`, with the page's session, and answers its text. */
export function readText(page: Page, url: string): Promise<string> {
  return page.evaluate(async (target) => (await fetch(target)).text(), url)
}

/** The content of a texts resource with the text `key` set to `label`. */
export function withText(content: Record<string, unknown>, key: string, label: string) {
  return { ...content, texts: { ...(content.texts as Record<string, string>), [key]: label } }
}

/**
 * A scenario for the approvals application: a request type with the line manager as its first step and the approver kind
 * `approver` as its second step, which a request from `minAmount` on needs, and which `dan` decides. The request of the
 * amount `amounts.large` goes to the line manager and then to that step, and the one of `amounts.small` to the manager alone.
 */
export function largeRequestScenario(name: string, approver: string, minAmount: number, amounts: { large: number; small: number }) {
  return {
    id: randomUUID(),
    kind: 'scenario',
    name,
    formatVersion: 1,
    now: '2026-11-02T09:00:00Z',
    users: { admin: ['admin'], ann: ['employee'], mia: ['employee'], dan: ['employee'] },
    steps: [
      {
        type: 'createRecord',
        entity: 'organization/Employee',
        as: 'admin',
        save: 'mia',
        values: { fullName: 'Mia Tran', workEmail: 'mia@example.com', user: 'mia' },
      },
      {
        type: 'createRecord',
        entity: 'organization/Employee',
        as: 'admin',
        save: 'dan',
        values: { fullName: 'Dan Pham', workEmail: 'dan@example.com', user: 'dan' },
      },
      {
        type: 'createRecord',
        entity: 'organization/Employee',
        as: 'admin',
        save: 'annEmployee',
        values: { fullName: 'Ann Nguyen', workEmail: 'ann@example.com', user: 'ann', manager: 'mia' },
      },
      {
        type: 'createRecord',
        entity: 'approvals/RequestType',
        as: 'admin',
        save: 'purchase',
        values: {
          name: 'Purchase',
          code: 'PURCHASE',
          steps: [
            { sequence: 1, approver: 'lineManager' },
            { sequence: 2, approver, employee: 'dan', minAmount },
          ],
        },
      },
      {
        type: 'createRecord',
        entity: 'approvals/Request',
        as: 'ann',
        save: 'large',
        values: { type: 'purchase', title: 'Monitor', amount: amounts.large },
      },
      { type: 'startProcess', process: 'approvals/RequestApproval', record: 'large', as: 'ann' },
      { type: 'expectTask', record: 'large', step: 'decide', assignee: { user: 'mia' } },
      { type: 'completeTask', record: 'large', step: 'decide', outcome: 'approve', as: 'mia' },
      { type: 'expectTask', record: 'large', step: 'decide', assignee: { user: 'dan' } },
      { type: 'completeTask', record: 'large', step: 'decide', outcome: 'approve', as: 'dan' },
      { type: 'expectInstance', process: 'approvals/RequestApproval', record: 'large', state: 'completed' },
      {
        type: 'expectRecord',
        record: 'large',
        values: { status: 'approved', stepsRequired: 2, step: 2 },
      },
      {
        type: 'createRecord',
        entity: 'approvals/Request',
        as: 'ann',
        save: 'small',
        values: { type: 'purchase', title: 'Keyboard', amount: amounts.small },
      },
      { type: 'startProcess', process: 'approvals/RequestApproval', record: 'small', as: 'ann' },
      { type: 'expectTask', record: 'small', step: 'decide', assignee: { user: 'mia' } },
      { type: 'completeTask', record: 'small', step: 'decide', outcome: 'approve', as: 'mia' },
      { type: 'expectInstance', process: 'approvals/RequestApproval', record: 'small', state: 'completed' },
      {
        type: 'expectRecord',
        record: 'small',
        values: { status: 'approved', stepsRequired: 1, step: 1 },
      },
    ],
  }
}
