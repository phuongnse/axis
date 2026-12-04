import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { applicationText } from './picker-labels.ts'

const purchaseRequests = fileURLToPath(new URL('../../samples/apps/purchase-requests', import.meta.url))
const approvalsModule = fileURLToPath(new URL('../../modules/approvals', import.meta.url))

function englishTexts(folder: string): Record<string, string> {
  return JSON.parse(readFileSync(path.join(folder, 'texts', 'en.json'), 'utf8')).texts
}

test('applicationText returns the text of an application for its key', async () => {
  assert.equal(
    await applicationText(purchaseRequests, 'purchaseRequest.title'),
    englishTexts(purchaseRequests)['purchaseRequest.title'],
  )
})

test('applicationText returns the text of a module for its key', async () => {
  assert.equal(
    await applicationText(approvalsModule, 'approvals.request.title'),
    englishTexts(approvalsModule)['approvals.request.title'],
  )
})

test('applicationText throws for a key that the folder holds no text for', async () => {
  await assert.rejects(applicationText(purchaseRequests, 'no.such.key'), /has no text with the key no\.such\.key/)
})
