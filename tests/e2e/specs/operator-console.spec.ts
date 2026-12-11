import { spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { csrfHeaders } from '../csrf'
import { waitForDialog } from '../dialogs'
import { fieldLabel } from '../fields'
import { appPath, createRequest, env } from '../purchase-requests'
import { expect, test } from '../test'
import { useSession } from '../sessions'
import { escapeRegExp, text } from '../texts'

const instancesPath = `${appPath}/processes/PurchaseRequestApproval/instances`
// The History row of the failed manager approval, which shows the step's label from the texts of the instance's release
// and whose state is the run state that the platform writes as "Failed".
const failedApproval = new RegExp(`Manager approval.*${escapeRegExp(text('shell.inspector.runStates.failed'))}`)

/**
 * Starts the approval of a new request as the requester and waits, as the operator, until the instance waits at
 * manager approval. Then it marks the instance as failed with a history error at that step, through the E2E database,
 * because the engine fails no step of the sample. It returns the instance's id.
 */
async function failedInstance(page: Page, error = 'System.InvalidOperationException') {
  await useSession(page, 'requester')
  const { id } = await createRequest(page, 'Zz Console', 500)
  const started = await page.request.post(instancesPath, { data: { subjectId: id }, headers: csrfHeaders })
  expect(started.status()).toBe(201)

  await useSession(page, 'operator')
  let instanceId = ''
  await expect(async () => {
    const response = await page.request.get(`${instancesPath}?state=waiting&pageSize=100`)
    expect(response.status()).toBe(200)
    const body = (await response.json()) as { items: { id: string; subjectId: string; step: string }[] }
    const item = body.items.find((candidate) => candidate.subjectId === id && candidate.step === 'managerApproval')
    expect(item).toBeDefined()
    instanceId = item!.id
  }).toPass({ timeout: 30_000 })

  const query =
    `UPDATE axis.process_instances SET state = 'failed', ended_at = now() WHERE id = '${instanceId}'; ` +
    'INSERT INTO axis.process_step_history (id, process_instance_id, step, revision, input, error, started_at, finished_at) ' +
    `SELECT gen_random_uuid(), id, 'managerApproval', revision, '{}'::jsonb, '${error}', now(), now() ` +
    `FROM axis.process_instances WHERE id = '${instanceId}'`
  const result = spawnSync(
    'docker',
    ['exec', env('AXIS_E2E_POSTGRES_CONTAINER'), 'psql', '-U', 'axis', '-d', 'axis', '-tAc', query],
    { encoding: 'utf8' },
  )
  if (result.status !== 0) {
    throw new Error(`psql failed with status ${result.status}: ${result.stderr}`)
  }
  return instanceId
}

test('the platform operator opens the operator console from the app switcher and sees the tenant', async ({ page }) => {
  await useSession(page, 'platform-operator')
  await page.goto('/')

  await page.getByRole('banner').getByRole('button', { name: text('shell.appSwitcher.label'), exact: true }).click()
  await page.getByRole('menuitem', { name: text('shell.appSwitcher.console'), exact: true }).click()

  await expect(page).toHaveURL(/\/console$/)
  const tenant = page.getByTestId('console-tenant')
  await expect(tenant.getByText(text('shell.console.tenant.status.active'), { exact: true })).toBeVisible()
  await expect(tenant.getByRole('cell', { name: 'E2eApp', exact: true })).toBeVisible()
  await expect(tenant.getByRole('cell', { name: 'PurchaseRequests', exact: true })).toBeVisible()
  await expect(page.getByTestId('console-webhook-deliveries')).toBeVisible()
  await expect(page.getByTestId('console-publishing')).toBeVisible()
})

test('a person without the operator role is told the page is for operators', async ({ page }) => {
  await useSession(page, 'author')
  await page.goto('/console')

  await expect(page.getByTestId('console-forbidden')).toBeVisible()
  await expect(page.getByText(text('shell.console.forbidden'), { exact: true })).toBeVisible()
})

test('the platform operator opens a failed instance from Failed work and sees its graph and failed step', async ({
  page,
}) => {
  const instanceId = await failedInstance(page)

  await useSession(page, 'platform-operator')
  await page.goto('/console')
  await page.getByTestId(`console-failed-work-open-${instanceId}`).click()

  await expect(page).toHaveURL(new RegExp(`/console/instances/${instanceId}$`))
  await expect(page.getByTestId('rf__node-submit').getByRole('img', { name: text('shell.inspector.runStates.done'), exact: true })).toBeVisible()
  const failed = page.getByTestId('rf__node-managerApproval')
  await expect(failed).toContainText('Manager approval')
  await expect(failed.getByRole('img', { name: text('shell.inspector.runStates.failed'), exact: true })).toBeVisible()
  await page.getByRole('tab', { name: text('shell.inspector.tabs.history'), exact: true }).click()
  await expect(page.getByRole('row', { name: failedApproval })).toBeVisible()
  await expect(page.getByTestId('inspector-failure')).toContainText('System.InvalidOperationException')
  await expect(page.getByTestId('inspector-command-retry')).toBeVisible()
})

test('the platform operator sees the named point of a refused write in Failed work', async ({ page }) => {
  // No application in this stack has a module contract, so the error is the text the engine writes
  // when a contract refuses a step's write. The integration tests prove the engine writes it.
  const error =
    'The record update was rejected: /values/status: requests.request.amountRequired (named point Request/transitions/submit)'
  const instanceId = await failedInstance(page, error)

  await useSession(page, 'platform-operator')
  await page.goto('/console')
  await expect(page.getByTestId('console-failed-work')).toContainText('named point Request/transitions/submit')
  await page.getByTestId(`console-failed-work-open-${instanceId}`).click()

  await expect(page).toHaveURL(new RegExp(`/console/instances/${instanceId}$`))
  await page.getByRole('tab', { name: text('shell.inspector.tabs.history'), exact: true }).click()
  await expect(page.getByRole('row', { name: failedApproval })).toBeVisible()
  await expect(page.getByTestId('inspector-failure')).toContainText('named point Request/transitions/submit')
})

test('the platform operator retries a failed instance from the console with a reason and it leaves Failed work', async ({
  page,
}) => {
  const instanceId = await failedInstance(page)

  await useSession(page, 'platform-operator')
  await page.goto(`/console/instances/${instanceId}`)
  await page.getByTestId('inspector-command-retry').click()
  const dialog = await waitForDialog(page)
  await dialog.getByLabel(fieldLabel(text('shell.inspector.commands.reason'))).fill('The manager is set now')
  await dialog.getByRole('button', { name: text('shell.inspector.commands.send'), exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('inspector-command-retry')).toHaveCount(0)

  await page.goto('/console')
  await expect(page.getByTestId('console-failed-work')).toBeVisible()
  await expect(page.getByTestId(`console-failed-work-open-${instanceId}`)).toHaveCount(0)
})
