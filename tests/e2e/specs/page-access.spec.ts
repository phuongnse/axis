import { expect, test } from '../test'
import type { Page } from '@playwright/test'
import { csrfHeaders } from '../csrf'
import { sessionFile, useSession } from '../sessions'
import { expectShown, fieldValue } from '../fields'
import { applicationText } from '../picker-labels'
import { purchaseRequests } from '../server-settings'
import { text } from '../texts'

// The employee requester may create, update and submit purchase requests. The department manager manager-2
// may only read them and holds no start grant, so the pages hide what manager-2 may not do.
test.use({ storageState: sessionFile('requester') })

// Specs run in parallel against one database, so each test looks only at the request it creates.
const appPath = '/api/apps/PurchaseRequests'
const recordsPath = `${appPath}/entities/PurchaseRequest/records`

/** The id of the seeded department named `name`, read from the record API. */
async function departmentId(page: Page, name: string) {
  const response = await page.request.get(`${appPath}/entities/organization/Department/records?pageSize=100`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { items: { id: string; values: { name: string } }[] }
  const department = body.items.find((item) => item.values.name === name)
  expect(department).toBeDefined()
  return department!.id
}

/** Creates a draft Operations request as the signed-in user, and returns its title and id. */
async function createRequest(page: Page) {
  const title = `Access ${Date.now()}-${test.info().retry}`
  const response = await page.request.post(recordsPath, {
    data: {
      values: {
        title,
        status: 'draft',
        department: await departmentId(page, 'Operations'),
        lineItems: [{ description: 'Item', quantity: 1, unitPrice: 500 }],
      },
    },
    headers: csrfHeaders,
  })
  expect(response.status()).toBe(201)
  return { title, id: ((await response.json()) as { id: string }).id }
}

test('a user without a create grant sees no New button, and one without a start grant no Submit button', async ({
  page,
}) => {
  const newLabel = await applicationText(purchaseRequests, 'actions.new')
  const titleLabel = await applicationText(purchaseRequests, 'purchaseRequest.title')
  const { title, id } = await createRequest(page)

  await page.goto('/purchasing/purchaserequests')
  await expect(page.getByRole('button', { name: newLabel, exact: true })).toBeVisible()
  await page.goto(`/purchasing/purchaserequestform/${id}`)
  await expect(page.getByRole('textbox', { name: titleLabel, exact: true })).toHaveValue(title)
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeVisible()

  await useSession(page, 'manager-2')
  await page.goto('/purchasing/purchaserequests')
  // The rows show once the page has loaded, so the missing button is not just not rendered yet.
  await expect(page.getByRole('table').getByRole('link').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /New/i })).toHaveCount(0)
  await page.goto(`/purchasing/purchaserequestform/${id}`)
  await expectShown(fieldValue(page, 'title'), title)
  await expect(page.getByRole('textbox', { name: titleLabel, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Submit/i })).toHaveCount(0)
})

test('a user without an update grant sees the form read-only and no Save button', async ({ page }) => {
  const titleLabel = await applicationText(purchaseRequests, 'purchaseRequest.title')
  const { title, id } = await createRequest(page)

  await page.goto(`/purchasing/purchaserequestform/${id}`)
  const titleInput = page.getByRole('textbox', { name: titleLabel, exact: true })
  await expect(titleInput).toHaveValue(title)
  await expect(titleInput).not.toHaveAttribute('readonly')
  // The save bar shows once there is a change.
  await expect(page.getByTestId('form-save-bar')).toHaveCount(0)
  await titleInput.fill(`${title} edited`)
  await expect(page.getByRole('button', { name: text('shell.studio.save'), exact: true })).toBeVisible()
  // Putting the value back leaves nothing to save, so leaving the page does not ask.
  await titleInput.fill(title)
  await expect(page.getByTestId('form-save-bar')).toHaveCount(0)

  await useSession(page, 'manager-2')
  await page.goto(`/purchasing/purchaserequestform/${id}`)
  await expectShown(fieldValue(page, 'title'), title)
  await expect(titleInput).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Save/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: text('shell.form.cancel'), exact: true })).toHaveCount(0)
  await expect(page.getByTestId('form-save-bar')).toHaveCount(0)
})
