// Smoke test for the authoring eval's local stack, see docs/reference/model-bindings.md#the-authoring-eval: starts
// PostgreSQL, Keycloak and NexKit's engine in Docker and the built server, publisher and agent host, with the agent host replaying
// scripted answers, so no model provider is called. It creates a tenant from the built-in approvals application. As the
// tenant's signed-in author it reads the application's authoring requests, which answers 200, and without the session,
// which answers 401. It sends an authoring request and sees it reach its plan, which the agent host makes through the
// MCP server at `https://<host>/mcp`. It also sees the MCP server answer 401 over https to a call without a token.
// Keycloak loads Axis's Keycloak provider, which serverinfo lists as the client policy executor axis-redirect-addresses, and runs with its Client ID Metadata Document feature on.
// The stack builds the hosts, the Keycloak theme, Axis's Keycloak provider, the modules and the templates it runs.
// The stack test calls NexKit's engine's describe at the address that the server and the agent host get, and checks that both hosts
// hold that address. A second case shows that an engine that never answers describe stops the start and leaves no container.
// Requires Docker. Run from scripts/smoke.sh.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { applicationName, createTenant, keycloakAdmin, planAnswer, startStack } from './lib/ai-eval-stack.mjs'

const timeout = 30 * 60 * 1000

const start = { from: 'application', name: 'approvals' }
const plan = 'Add a cost centre field to the request.'
const usage = { input_tokens: 1, output_tokens: 1 }

// The answers of the agent host, shaped as Messages API responses: it lists the application's resources and then gives its plan.
const answers = [
  {
    content: [{ type: 'tool_use', id: 'call-1', name: 'list_resources', input: { application: applicationName(start, 'eval-smoke') } }],
    stop_reason: 'tool_use',
    usage,
  },
  planAnswer(applicationName(start, 'eval-smoke'), plan, usage),
]

describe('the authoring eval stack', () => {
  let folder
  let stack
  let tenant

  before(
    async () => {
      folder = mkdtempSync(join(tmpdir(), 'axis-ai-eval-answers-'))
      const answersFile = join(folder, 'answers.json')
      writeFileSync(answersFile, JSON.stringify(answers))
      stack = await startStack({ answersFile })
      try {
        tenant = await createTenant(stack, { id: 'eval-smoke', start })
      } catch (error) {
        console.error(stack.logs())
        throw error
      }
    },
    { timeout },
  )

  after(async () => {
    await stack?.stop()
    if (folder) rmSync(folder, { recursive: true, force: true })
  })

  test('the agent host is ready', { timeout }, async () => {
    try {
      const response = await fetch(`${stack.agentHealthUrl}/health/ready`)
      assert.equal(response.status, 200)
    } catch (error) {
      console.error(stack?.logs())
      throw error
    }
  })

  test("NexKit's engine answers describe at the address the server and the agent host get", { timeout }, async () => {
    try {
      const response = await fetch(`${stack.engineUrl}/describe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ protocol: 1 }),
      })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).protocol.major, 1)
      assert.equal(stack.settings.server.Ai__EngineUrl, stack.engineUrl)
      assert.equal(stack.settings.agent.Ai__EngineUrl, stack.engineUrl)
    } catch (error) {
      console.error(stack?.logs())
      throw error
    }
  })

  test("Keycloak loads Axis's Keycloak provider", { timeout }, async () => {
    try {
      const admin = await keycloakAdmin(stack)
      const info = JSON.parse((await admin('GET', '/admin/serverinfo', undefined, 200)).body)
      const executors = info.componentTypes['org.keycloak.services.clientpolicy.executor.ClientPolicyExecutorProvider']
      assert.ok(
        executors.some((executor) => executor.id === 'axis-redirect-addresses'),
        `the client policy executors: ${JSON.stringify(executors.map((executor) => executor.id))}`,
      )
      // Keycloak runs with the feature that the fixture names, see docs/reference/identity-provider.md#installation.
      const features = readFileSync(new URL('../tests/Axis.Integration.Tests/KeycloakFixture.cs', import.meta.url), 'utf8').match(
        /public const string Features = "([^"]+)";/,
      )?.[1]
      assert.ok(features, 'KeycloakFixture.cs has no Features constant')
      // Keycloak lists a feature that is off in disabledFeatures, so being listed in any other list is not enough.
      const disabled = (info.profileInfo.disabledFeatures ?? []).map((feature) => feature.toLowerCase())
      assert.ok(!disabled.includes(features), `the disabled features: ${JSON.stringify(info.profileInfo.disabledFeatures)}`)
    } catch (error) {
      console.error(stack?.logs())
      throw error
    }
  })

  test('the author reads the authoring requests and a call without the session is refused', { timeout }, async () => {
    try {
      const path = `/api/studio/apps/${tenant.application}/authoring-requests`

      const allowed = await tenant.request(path)
      assert.equal(allowed.status, 200, allowed.body)
      assert.ok(Array.isArray(JSON.parse(allowed.body).items), `a list of requests: ${allowed.body}`)

      const denied = await stack.request(tenant.host, path)
      assert.equal(denied.status, 401, denied.body)
    } catch (error) {
      console.error(stack?.logs())
      throw error
    }
  })

  test('an authoring request reaches its plan through the agent host and the MCP server', { timeout }, async () => {
    try {
      const path = `/api/studio/apps/${tenant.application}/authoring-requests`
      const sent = await tenant.request(path, { method: 'POST', body: { text: 'Add a cost centre to every request.' } })
      assert.equal(sent.status, 202, sent.body)
      const { id } = JSON.parse(sent.body)

      // The request stays in planning until the agent host has called the MCP server and the model has answered.
      let current
      for (let i = 0; i < 120; i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000))
        const read = await tenant.request(`${path}/${id}`)
        assert.equal(read.status, 200, read.body)
        current = JSON.parse(read.body)
        if (current.state !== 'planning') break
      }
      assert.equal(current.state, 'awaitingApproval', JSON.stringify(current))
      assert.equal(current.plan.summary, plan)
    } catch (error) {
      console.error(stack?.logs())
      throw error
    }
  })

  test('the MCP server over https refuses a call without a token', { timeout }, async () => {
    const response = await stack.secureRequest(tenant.host, '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    })
    assert.equal(response.status, 401, response.body)
  })
})

describe('an engine that never answers describe', () => {
  let folder

  before(() => {
    folder = mkdtempSync(join(tmpdir(), 'axis-ai-eval-silent-'))
  })

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true })
  })

  test('the start throws and leaves no engine container', { timeout }, async () => {
    const answersFile = join(folder, 'answers.json')
    writeFileSync(answersFile, JSON.stringify(answers))
    // The engine runs but listens only inside its container, so the published port never answers describe.
    const engineCommand = ['python', '/opt/nexkit/cli/nexkit-engine', 'serve', '--host', '127.0.0.1', '--port', '8080']
    await assert.rejects(startStack({ answersFile, engineCommand }), /NexKit's engine did not answer describe/)
    const left = spawnSync('docker', ['ps', '-a', '--filter', `name=axis-ai-eval-engine-${process.pid}-`, '--format', '{{.Names}}'], {
      encoding: 'utf8',
    }).stdout.trim()
    assert.equal(left, '')
  })
})
