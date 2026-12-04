import { expect, test } from '../test'
import type { APIRequestContext } from '@playwright/test'
import { csrfHeaders } from '../csrf'
import { applicationText } from '../picker-labels'
import { e2eApp } from '../server-settings'
import { sessionFile } from '../sessions'
import { text } from '../texts'

// The record API needs a session with a grant, so these journeys start signed in as the employee requester.
test.use({ storageState: sessionFile('requester') })

// Specs run in parallel against one database, so these tests rely only on the notes they create.
const notesPath = '/api/apps/E2eApp/entities/Note/records'

async function createNote(request: APIRequestContext, values: Record<string, unknown>) {
  const response = await request.post(notesPath, { data: { values }, headers: csrfHeaders })
  expect(response.status()).toBe(201)
  return (await response.json()) as { id: string }
}

test('a detail page shows a note read-only, its start button closes the note and its edit button opens the form', async ({
  page,
  request,
}) => {
  const titleLabel = await applicationText(e2eApp, 'note.title')
  const run = `${Date.now()}-${test.info().retry}`
  const note = await createNote(request, { title: `Detail ${run}`, status: 'open', priority: 3 })

  await page.goto(`/e2e/notedetail?note=${note.id}`)
  const detail = page.getByTestId('detail')
  await expect(detail).toContainText(`Detail ${run}`)
  await expect(detail).toContainText('Priority')
  await expect(page.getByRole('textbox')).toHaveCount(0)

  await page.getByRole('button', { name: 'Close note', exact: true }).click()
  await expect(page.getByTestId('detail-started')).toHaveText(text('shell.form.processStarted'))
  // The worker runs the first step some time after the start.
  await expect(async () => {
    await page.reload()
    await expect(detail).toContainText('Closed', { timeout: 1_000 })
  }).toPass({ timeout: 30_000 })

  await page.getByRole('button', { name: 'Edit note', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/e2e/noteactions/${note.id}$`))
  await expect(page.getByRole('textbox', { name: titleLabel, exact: true })).toHaveValue(`Detail ${run}`)
})

test('a detail page for a note that does not exist shows the missing-record line', async ({ page }) => {
  await page.goto('/e2e/notedetail?note=0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b')

  await expect(page.getByTestId('record-not-found')).toBeVisible()
})
