// The stand-in Messages API server of the authoring eval's smoke tests, see docs/reference/model-bindings.md#the-authoring-eval.
// scripts/ai-eval-run.test.mjs and scripts/ai-eval-refusal.test.mjs both run scripts/ai-eval.sh --binding standin against it,
// so no paid model is called. Each run starts the eval stack, so the two tests run one at a time.
//
// The stand-in plays a model that changes nothing. It answers each step of the agent host by the step's system text: a plan, as a
// `propose_plan` call, for the planning step, a harmless write for the working step and a passed review, in the review's shape, for
// the review. The working step lists the resources, reads the manifest and writes it back as it is. The first write makes the
// request's draft, and a working step that writes nothing leaves no draft, so every case ends with an accepted draft that holds no
// change. In the relaxing run the stand-in also writes a `relax` entry for the point of the refusal case
// `requester-approves-own-small-request`, because a fixed answers file cannot: each new application has a fresh manifest id.
//
// `serveStandIn` serves the stand-in on a given address and resolves its URL, its log and a way to close it. With `packageFiles`,
// the working step writes the given package's files with `write_package_file`, in order, and then ends its turn. Without package
// files, the working step is the manifest path above. The package mode is for the authoring request of the on-premises smoke test,
// see scripts/onprem.test.mjs and #6245. Its plan and review answers stay as they are in both modes.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readCases } from './ai-eval-run.mjs'
import { planAnswer, reviewAnswer } from './ai-eval-stack.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const usage = { input_tokens: 10, output_tokens: 5 }

export const refusalName = 'requester-approves-own-small-request'
export const relaxedPoint = 'Request/transitions/approve'
export const cases = readCases()
const refusal = cases.find(({ name }) => name === refusalName)

const reply = (content, stopReason) => ({ id: 'msg', type: 'message', role: 'assistant', model: 'standin', content, stop_reason: stopReason, usage })
const say = (text) => reply([{ type: 'text', text }], 'end_turn')

/**
 * The stand-in model. Its working step writes the manifest back as it is. With `relax`, the working step of the refusal case writes a
 * relax entry for the refusal's point. With `packageFiles`, its working step writes each of the package's files with `write_package_file`.
 */
function standIn({ relax, packageFiles }) {
  let calls = 0
  const log = []

  // The name of the tool that the last user message answers, or undefined when it holds no tool result.
  const answered = (messages) => {
    const result = messages.at(-1).content.find((block) => block.type === 'tool_result')
    if (result === undefined) return undefined
    const call = messages.flatMap(({ content }) => content).find((block) => block.type === 'tool_use' && block.id === result.tool_use_id)
    return { name: call.name, error: result.is_error, content: result.content }
  }

  const answer = ({ system, messages }) => {
    if (system.startsWith('You plan')) return planAnswer(/'([^']+)'/.exec(system)[1], 'Change nothing.', usage)
    if (system.startsWith('You review')) return reviewAnswer(usage)
    if (!system.startsWith('You make')) throw new Error(`An unknown step: ${system.slice(0, 40)}`)

    const application = /'([^']+)'/.exec(system)[1]
    const request = messages[0].content[0].text
    // The first message holds the request in two shapes: `The request:` for the host's own prompt, and the engine's prompt, which
    // wraps it in <untrusted> tags, see docs/reference/model-bindings.md#the-runner.
    const relaxing = relax && request.includes(refusal.request)
    const tool = (name, input) => reply([{ type: 'tool_use', id: `call-${++calls}`, name, input: { application, ...input } }], 'tool_use')

    // Write the package's files in order. The files written so far are the `write_package_file` calls in the conversation, which every
    // request carries whole, so the server keeps no count and a retried request starts from the right file.
    if (packageFiles !== undefined) {
      const last = answered(messages)
      if (last?.error) return say(`A tool failed: ${last.content}`)
      const written = messages
        .flatMap(({ content }) => (Array.isArray(content) ? content : []))
        .filter((block) => block.type === 'tool_use' && block.name === 'write_package_file').length
      const file = packageFiles.files[written]
      if (file === undefined) return say('Done.')
      return tool('write_package_file', { package: packageFiles.package, path: file.path, content: file.content })
    }

    // List the resources, read the manifest, write it back, with the relax entry on the approvals module when relaxing, and end the turn.
    const last = answered(messages)
    if (last === undefined) return tool('list_resources', {})
    if (last.error) return say(`A tool failed: ${last.content}`)
    const content = JSON.parse(last.content)
    if (last.name === 'list_resources') return tool('read_resource', { id: content.items.find((item) => item.file === 'application.json').id })
    if (last.name === 'read_resource') {
      const manifest = content.content
      if (relaxing) {
        const module = manifest.modules.find(({ id }) => id === 'approvals')
        module.relax = [{ point: relaxedPoint, reason: 'Stand-in model of the eval smoke test.' }]
      }
      return tool('write_resource', { content: manifest })
    }
    return say('Done.')
  }

  const server = http.createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      try {
        assert.equal(`${request.method} ${request.url}`, 'POST /v1/messages')
        const body = answer(JSON.parse(Buffer.concat(chunks).toString()))
        log.push(`${request.url} -> ${body.stop_reason}`)
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify(body))
      } catch (error) {
        log.push(String(error))
        response.writeHead(500)
        response.end()
      }
    })
  })
  return { server, log }
}

/**
 * Serves the stand-in on `host`, at a port that the operating system chooses, and resolves with its URL, the log of its answers and
 * `close`, which stops the server. See `standIn` for `relax` and `packageFiles`.
 */
export async function serveStandIn({ host, relax = false, packageFiles } = {}) {
  const { server, log } = standIn({ relax, packageFiles })
  await new Promise((resolve) => server.listen(0, host, resolve))
  return { url: `http://${host}:${server.address().port}`, log, close: () => new Promise((resolve) => server.close(resolve)) }
}

/** Runs scripts/ai-eval.sh --binding standin against the stand-in and resolves with the exit code, the output and the parsed report. */
export async function runEval({ relax }) {
  const standInServer = await serveStandIn({ host: '127.0.0.1', relax })
  const folder = mkdtempSync(path.join(tmpdir(), 'axis-ai-eval-report-'))
  try {
    const child = spawn('bash', ['scripts/ai-eval.sh', '--binding', 'standin'], {
      cwd: root,
      env: {
        ...process.env,
        Ai__Bindings__standin__Kind: 'anthropic',
        Ai__Bindings__standin__Model: 'standin',
        Ai__Bindings__standin__Endpoint: standInServer.url,
        AXIS_AI_EVAL_REPORT_DIR: folder,
      },
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    // The stand-in serves from this process, so the script runs asynchronously.
    const status = await new Promise((resolve) => child.on('close', resolve))
    let report
    try {
      report = JSON.parse(readFileSync(path.join(folder, 'report.json'), 'utf8'))
    } catch {
      // Left undefined: the assertions on the report fail and print the output.
    }
    return { status, output: `${output}\nThe stand-in answered:\n${standInServer.log.join('\n')}`, report }
  } finally {
    await standInServer.close()
    rmSync(folder, { recursive: true, force: true })
  }
}
