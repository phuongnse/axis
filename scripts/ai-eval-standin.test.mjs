// Unit test of the stand-in Messages API in scripts/lib/ai-eval-standin.mjs, see docs/reference/model-bindings.md#the-authoring-eval.
// It sends fixed requests to the stand-in and checks its answers, with no model and no wait for time. The package mode writes each
// given file with `write_package_file`, in order, and then ends its turn. A failed call ends the turn with its error. Without package
// files the stand-in still lists the resources, and a planning step still answers `propose_plan`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { serveStandIn } from './lib/ai-eval-standin.mjs'

const working = "You make an approved change to the application 'App' for the person who asked for it."
const planning = "You plan a change to the application 'App' for the person who asked for it."
const request = { role: 'user', content: [{ type: 'text', text: 'The request: write the package.' }] }
const packageFiles = {
  package: 'check-digits',
  files: [
    { path: 'axis-package.json', content: '{}' },
    { path: 'luhn.py', content: 'def f():\n  pass\n' },
  ],
}

/** Sends one Messages API request to the stand-in and resolves with the answer's JSON. */
async function ask(url, system, messages) {
  const response = await fetch(`${url}/v1/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'standin', system, messages, max_tokens: 1000 }),
  })
  if (response.status !== 200) assert.fail(`The stand-in answered ${response.status}: ${await response.text()}`)
  return response.json()
}

describe('scripts/lib/ai-eval-standin.mjs', () => {
  test('package mode writes each given file with write_package_file, in order, then ends its turn', async () => {
    const standIn = await serveStandIn({ host: '127.0.0.1', packageFiles })
    try {
      const messages = [request]
      const calls = []
      let answer
      // Each answer to a tool call is given its tool result, as the agent host does. The loop stops at a turn limit, so a stand-in that
      // never ends its turn fails the assertions below and does not hang the test.
      for (let turn = 0; turn < 10; turn++) {
        answer = await ask(standIn.url, working, messages)
        messages.push({ role: 'assistant', content: answer.content })
        if (answer.stop_reason === 'end_turn') break
        const [call] = answer.content
        calls.push(call)
        messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: '{}' }] })
      }

      assert.deepEqual(
        calls.map(({ name }) => name),
        ['write_package_file', 'write_package_file'],
      )
      assert.deepEqual(
        calls.map(({ input }) => input),
        [
          { application: 'App', package: 'check-digits', path: 'axis-package.json', content: '{}' },
          { application: 'App', package: 'check-digits', path: 'luhn.py', content: 'def f():\n  pass\n' },
        ],
      )
      assert.equal(answer.stop_reason, 'end_turn')
    } finally {
      await standIn.close()
    }
  })

  test('without package files the working step starts with list_resources, and a plan is proposed', async () => {
    const standIn = await serveStandIn({ host: '127.0.0.1' })
    try {
      const listing = await ask(standIn.url, working, [request])
      assert.equal(listing.stop_reason, 'tool_use')
      assert.equal(listing.content[0].name, 'list_resources')
      assert.deepEqual(listing.content[0].input, { application: 'App' })

      const plan = await ask(standIn.url, planning, [request])
      assert.equal(plan.content[0].name, 'propose_plan')
    } finally {
      await standIn.close()
    }
  })

  test('in package mode a failed write ends the turn with the tool error', async () => {
    const standIn = await serveStandIn({ host: '127.0.0.1', packageFiles })
    try {
      const first = await ask(standIn.url, working, [request])
      const [call] = first.content
      assert.equal(call.name, 'write_package_file')

      const messages = [
        request,
        { role: 'assistant', content: first.content },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'denied' }] },
      ]
      const answer = await ask(standIn.url, working, messages)
      assert.equal(answer.stop_reason, 'end_turn')
      assert.match(answer.content[0].text, /denied/)
    } finally {
      await standIn.close()
    }
  })
})
