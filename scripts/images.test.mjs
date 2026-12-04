// Smoke test for the production images axis-server, axis-worker, axis-agent, axis-admin, axis-controlplane, axis-package-host and
// axis-package-host-dotnet, -node and -python, which scripts/smoke.sh builds: checks what they hold, and runs the hosts
// read-only with their settings in /run/secrets files. The test PostgreSQL serves TLS with a certificate from an authority
// made for the run, and the connection strings set SSL Mode=VerifyFull, which the production hosts require. The hosts that read the
// installation key also need a key service, so the test writes a key file and wraps the key with `platform key wrap` in axis-admin, see
// docs/reference/keys-and-data-protection.md#key-policy. Only axis-package-host holds npm, pip and Trivy, so it builds the test
// package of each language from a read-only source, see docs/reference/extension-packages.md#building-a-package. The runner
// images axis-package-host-dotnet, -node and -python hold none of them and refuse `build`, and each runs an operation of its
// language's test package from an installed extensions folder. axis-package-host also runs the Python and the Node.js test
// package in its runners, see D177. Requires Docker and openssl. Run from scripts/smoke.sh.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { listedImage } from './lib/docker-images.mjs'
import { buildPackage, copyReadable, downloadTrivyDatabase, removeAsImageUser, writable } from './lib/package-build.mjs'
import { keyServicePath, wrapKey, writeKeyFile } from './lib/key-service.mjs'
import { smokeImages } from './lib/smoke-images.mjs'
import { issuePostgresCertificate, postgresTlsScript, serverCertificateMount, verifyFull } from './lib/postgres-tls.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const timeout = 20 * 60 * 1000
// The runner images only run an installation's packages and hold no build tool, see D177.
const runnerImages = ['axis-package-host-dotnet', 'axis-package-host-node', 'axis-package-host-python']
const packageHosts = ['axis-package-host', ...runnerImages]
const targets = ['axis-server', 'axis-worker', 'axis-agent', 'axis-admin', 'axis-controlplane', ...packageHosts]
const network = `axis-images-${process.pid}`
const postgres = `axis-images-postgres-${process.pid}`
const secretKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

let version
let folder
let trustDir
// The key file of the key service and the installation key wrapped by it. The hosts refuse a plain key outside Development and Testing.
let keyFile
let wrappedKey
const containers = []

const image = (target) => `${target}:${version}`

const docker = (args, options = {}) => spawnSync('docker', args, { cwd: root, encoding: 'utf8', ...options })

const run = (args) => {
  const result = docker(args)
  assert.equal(result.status, 0, `docker ${args.join(' ')}\n${result.stdout}${result.stderr}`)
  return result.stdout.trim()
}

// writeSecrets: a folder the non-root user in the container can read, with one file per setting.
const writeSecrets = (name, settings) => {
  const dir = join(folder, name)
  mkdirSync(dir)
  chmodSync(dir, 0o755)
  for (const [key, value] of Object.entries(settings)) {
    writeFileSync(join(dir, key), value)
    chmodSync(join(dir, key), 0o644)
  }
  return dir
}

before(
  async () => {
    version = smokeImages(targets)
    folder = mkdtempSync(join(tmpdir(), 'axis-images-'))

    // The key file sits in a folder of its own, outside the /run/secrets folders, which hosts read as settings.
    const keyServiceDir = join(folder, 'key-service')
    mkdirSync(keyServiceDir)
    chmodSync(keyServiceDir, 0o755)
    keyFile = join(keyServiceDir, 'key')
    writeKeyFile(keyFile)
    wrappedKey = wrapKey({ image: image('axis-admin'), keyFile, key: secretKey })
    assert.notEqual(wrappedKey, secretKey, 'the installation key is not wrapped')

    const certificates = issuePostgresCertificate({
      folder,
      name: postgres,
      openssl: (...args) => {
        const result = spawnSync('openssl', args, { encoding: 'utf8' })
        assert.equal(result.status, 0, `openssl ${args.join(' ')}\n${result.stdout}${result.stderr}`)
      },
    })
    trustDir = certificates.trustDir

    run(['network', 'create', network])
    run([
      'run',
      '-d',
      '--name',
      postgres,
      '--network',
      network,
      '--entrypoint',
      'sh',
      '-e',
      'POSTGRES_USER=axis',
      '-e',
      'POSTGRES_DB=axis',
      '-e',
      'POSTGRES_PASSWORD=images-test',
      '-v',
      `${join(root, 'samples/postgres/init-roles.sql')}:/docker-entrypoint-initdb.d/init-roles.sql:ro`,
      '-v',
      `${certificates.serverDir}:${serverCertificateMount}:ro`,
      listedImage(root, 'postgres'),
      '-c',
      postgresTlsScript,
    ])
    // Check over TCP: the initialization server listens only on the Unix socket, so the check succeeds
    // only after the init scripts have run.
    let ready = false
    let running = true
    for (let i = 0; i < 60 && !ready && running; i++) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000))
      ready = docker(['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'axis', '-d', 'axis']).status === 0
      if (!ready) running = docker(['inspect', '-f', '{{.State.Running}}', postgres]).stdout.trim() === 'true'
    }
    if (!ready) {
      const logs = docker(['logs', postgres])
      assert.fail(
        `PostgreSQL ${running ? 'was not ready after 60 seconds' : 'stopped'}\n${logs.stdout}${logs.stderr}`,
      )
    }
  },
  { timeout },
)

after(() => {
  for (const container of [...containers, postgres]) docker(['rm', '-f', container], { stdio: 'ignore' })
  docker(['network', 'rm', network], { stdio: 'ignore' })
  if (folder) rmSync(folder, { recursive: true, force: true })
})

test('no image holds samples, development settings or source control metadata', { timeout }, () => {
  for (const target of targets) {
    const id = run(['create', image(target)])
    let paths
    try {
      const exported = spawnSync('sh', ['-c', `docker export ${id} | tar -t`], {
        encoding: 'utf8',
        maxBuffer: 1024 * 1024 * 1024,
      })
      assert.equal(exported.status, 0, exported.stderr)
      paths = exported.stdout.split('\n').filter(Boolean)
    } finally {
      docker(['rm', id], { stdio: 'ignore' })
    }

    assert.deepEqual(
      paths.filter((path) => path.startsWith('samples/')),
      [],
      `${target} holds a sample`,
    )
    assert.deepEqual(
      paths.filter((path) => path.endsWith('appsettings.Development.json')),
      [],
      `${target} holds development settings`,
    )
    assert.deepEqual(
      paths.filter((path) => /(^|\/)\.(git|svn)(\/|$)/.test(path)),
      [],
      `${target} holds source control metadata`,
    )
    // The control plane is no host of the platform and the agent host loads no package or module: neither has a mount
    // point for them. A package host image loads no module, so it has only /extensions.
    if (target !== 'axis-controlplane' && target !== 'axis-agent') {
      assert.deepEqual(
        paths.filter((path) => /^(extensions|modules)\/./.test(path)),
        [],
        `${target} holds a package or module`,
      )
      assert.ok(paths.includes('extensions/'), `${target} has no /extensions`)
      assert.equal(paths.includes('modules/'), !packageHosts.includes(target), `${target} has the wrong /modules`)
    }
    if (target === 'axis-server') {
      assert.ok(paths.includes('app/wwwroot/index.html'), 'the server holds no SPA')
      // The server loads the git library at start, to keep each application folder's revisions.
      assert.ok(
        paths.some((path) => /^app\/runtimes\/linux-[^/]+\/native\/libgit2-[^/]+\.so$/.test(path)),
        'the server holds no libgit2',
      )
    }
    if (target === 'axis-controlplane') {
      assert.ok(paths.includes('app/wwwroot/sign-up.html'), 'the control plane holds no sign-up page')
      assert.ok(paths.includes('app/admin/Axis.ControlPlane.Admin.dll'), 'the control plane holds no operator commands')
    }

    // No file of a runner image is npm, npx, pip or Trivy, and axis-package-host holds them all, see D177.
    const buildTool = /(^|\/)(bin\/(npm|npx|pip3?|trivy)|node_modules\/npm\/|(dist|site)-packages\/pip\/)/
    if (runnerImages.includes(target)) {
      assert.deepEqual(
        paths.filter((path) => buildTool.test(path)),
        [],
        `${target} holds a build tool`,
      )
    }
    if (target === 'axis-package-host') {
      for (const tool of ['bin/npm', 'bin/pip3', 'bin/trivy']) {
        assert.ok(
          paths.some((path) => path.endsWith(tool)),
          `${target} holds no ${tool}`,
        )
      }
    }

    const config = JSON.parse(run(['image', 'inspect', image(target)]))[0].Config
    assert.ok(config.User && config.User !== '0' && config.User !== 'root', `${target} runs as ${config.User}`)
    assert.equal(config.Labels['org.opencontainers.image.version'], version)
  }
})

// The settings that give a host the key service, which a host outside Development and Testing needs for a key.
const keyService = () => ['-v', `${keyFile}:${keyServicePath}:ro`, '-e', 'KeyService__Kind=file', '-e', `KeyService__KeyFile=${keyServicePath}`]

// startReadOnly: starts a host read-only with its settings in a /run/secrets folder and returns its health URL.
const startReadOnly = (target, secrets, port, extra) => {
  const id = run([
    'run',
    '-d',
    '--read-only',
    '--network',
    network,
    '-p',
    `127.0.0.1::${port}`,
    '-v',
    `${secrets}:/run/secrets:ro`,
    '-v',
    `${trustDir}:/run/test-ca:ro`,
    '-e',
    'Tenancy__Source=directory',
    '-e',
    'Extensions__Path=/extensions',
    '-e',
    'Modules__Path=/modules',
    ...extra,
    image(target),
  ])
  containers.push(id)
  const mapped = run(['port', id, `${port}/tcp`]).split('\n')[0]
  return { id, url: `http://127.0.0.1:${mapped.split(':').pop()}/health/live` }
}

const connection = (user) => `Host=${postgres};Database=axis;Username=${user};Password=axis${verifyFull('/run/test-ca/ca.crt')}`

const waitLive = async ({ id, url }) => {
  let status = 0
  for (let i = 0; i < 120 && status !== 200; i++) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000))
    if (run(['inspect', '-f', '{{.State.Running}}', id]) !== 'true') break
    status = await fetch(url).then(
      (response) => response.status,
      () => 0,
    )
  }
  if (status !== 200) docker(['logs', id], { stdio: 'inherit' })
  assert.equal(status, 200, `${url} did not answer 200`)
  assert.notEqual(run(['exec', id, 'id', '-u']), '0')
}

test('the server starts read-only with its settings in /run/secrets', { timeout }, async () => {
  const secrets = writeSecrets('server', {
    ConnectionStrings__Platform: connection('axis_runtime'),
    ConnectionStrings__PlatformSchema: connection('axis_schema'),
    Platform__SecretKey: wrappedKey,
  })
  await waitLive(startReadOnly('axis-server', secrets, 8080, keyService()))
})

test('the worker starts read-only with its settings in /run/secrets', { timeout }, async () => {
  const secrets = writeSecrets('worker', {
    ConnectionStrings__Platform: connection('axis_runtime'),
    Platform__SecretKey: wrappedKey,
  })
  await waitLive(startReadOnly('axis-worker', secrets, 5208, [...keyService(), '-e', 'Health__Urls=http://0.0.0.0:5208']))
})

test('the agent host starts read-only and answers /health/live', { timeout }, async () => {
  await waitLive(startReadOnly('axis-agent', writeSecrets('agent', {}), 5209, ['-e', 'Health__Urls=http://0.0.0.0:5209']))
})

test('the agent host starts read-only with AI authoring on and its settings in /run/secrets', { timeout }, async () => {
  const secrets = writeSecrets('agent-ai', {
    ConnectionStrings__Platform: connection('axis_runtime'),
    Platform__SecretKey: wrappedKey,
  })
  // It is live while the first read of the tenant directory retries.
  await waitLive(
    startReadOnly('axis-agent', secrets, 5209, [
      ...keyService(),
      '-e',
      'Ai__Bindings__main__Kind=anthropic',
      '-e',
      'Ai__Bindings__main__Model=model-1',
      '-e',
      'Ai__DefaultBinding=main',
      '-e',
      'Ai__AllowTenantKeys=true',
      '-e',
      'Health__Urls=http://0.0.0.0:5209',
    ]),
  )
})

test('the control plane starts read-only with its connection string in /run/secrets', { timeout }, async () => {
  const secrets = writeSecrets('controlplane', {
    ControlPlane__ConnectionString: `Host=${postgres};Database=axis;Username=axis;Password=images-test${verifyFull('/run/test-ca/ca.crt')}`,
  })
  const started = startReadOnly('axis-controlplane', secrets, 8080, [
    '-e',
    'ControlPlane__Region=vn',
    '-e',
    'ControlPlane__TenantDomain=vn.example.com',
    '-e',
    'ControlPlane__MailFrom=no-reply@vn.example.com',
    '-e',
    'ControlPlane__Mail__Host=mail.invalid',
  ])
  await waitLive(started)
  // The operator's commands read the same settings and the schema that the service has migrated.
  const list = run(['exec', started.id, 'dotnet', '/app/admin/Axis.ControlPlane.Admin.dll', 'sign-ups', 'list'])
  assert.ok(list.startsWith('id'), 'sign-ups list printed no header')
})

// The chart's own render is the source of the settings and paths, so a wrong path in the chart fails here.
// scripts/smoke.sh sets HELM to the pinned binary that scripts/setup.sh installs.
const renderControlPlane = () => {
  const settings = {
    'controlPlane.region': 'vn',
    'controlPlane.tenantDomain': 'vn.example.com',
    'controlPlane.mailFrom': 'no-reply@vn.example.com',
    'controlPlane.mail.host': 'mail.invalid',
    'controlPlane.cells[0].id': 'vn-1',
    'controlPlane.cells[0].internalUrl': 'https://vn-1.invalid',
    'controlPlane.cells[0].tokenUrl': 'https://vn-1.invalid/token',
    'controlPlane.cells[0].clientId': 'axis-controlplane',
    'controlPlane.cells[0].clientSecret.name': 'cell-vn-1',
    'secrets.connectionString.name': 'db',
    'secrets.certificate.name': 'tls',
    'secrets.cellClientCertificate.name': 'client',
    'secrets.cellCertificateAuthority.name': 'ca',
  }
  const chart = join(root, 'deploy/helm/axis-controlplane')
  const result = spawnSync(
    process.env.HELM ?? 'helm',
    ['template', 'axis-controlplane', chart, ...Object.entries(settings).flatMap(([key, value]) => ['--set', `${key}=${value}`])],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

test('the control plane starts with one cell from the settings that its chart renders', { timeout }, async () => {
  const rendered = renderControlPlane()
  const env = [...rendered.matchAll(/- name: (ControlPlane__\w+)\n\s+value: "?([^"\n]*)"?\n/g)].map(([, name, value]) => [name, value])
  assert.ok(env.some(([name]) => name === 'ControlPlane__Cells__0__Id'), 'the chart rendered no cell')
  const mountPath = (volume) => rendered.match(new RegExp(`- name: ${volume}\\n\\s+mountPath: (\\S+)\\n`))[1]
  const cellSecretFile = rendered.match(/path: (ControlPlane__CellSecrets__vn-1)\n/)[1]

  const clientDir = join(folder, 'cell-client')
  mkdirSync(clientDir)
  chmodSync(clientDir, 0o755)
  const openssl = spawnSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=axis-controlplane', '-keyout', join(clientDir, 'tls.key'), '-out', join(clientDir, 'tls.crt')],
    { encoding: 'utf8' },
  )
  assert.equal(openssl.status, 0, openssl.stderr)
  for (const file of ['tls.key', 'tls.crt']) chmodSync(join(clientDir, file), 0o644)

  const secrets = writeSecrets('controlplane-cell', {
    ControlPlane__ConnectionString: `Host=${postgres};Database=axis;Username=axis;Password=images-test${verifyFull('/run/test-ca/ca.crt')}`,
    [cellSecretFile]: 'cell-client-secret',
  })
  await waitLive(
    startReadOnly('axis-controlplane', secrets, 8080, [
      ...env.flatMap(([name, value]) => ['-e', `${name}=${value}`]),
      '-v',
      `${clientDir}:${mountPath('cell-client-tls')}:ro`,
      '-v',
      `${trustDir}:${mountPath('cell-ca')}:ro`,
    ]),
  )
})

test('the admin tool prints its version and has the PostgreSQL 18 tools', { timeout }, () => {
  assert.equal(run(['run', '--rm', '--read-only', image('axis-admin'), 'version']), version)
  const dump = run(['run', '--rm', '--read-only', '--entrypoint', 'pg_dump', image('axis-admin'), '--version'])
  assert.match(dump, /\(PostgreSQL\) 18\./)
  assert.notEqual(run(['run', '--rm', '--entrypoint', 'id', image('axis-admin'), '-u']), '0')
})

// The version that scripts/lib/trivy.sh pins, which axis-package-host must hold.
const trivyVersion = readFileSync(join(root, 'scripts/lib/trivy.sh'), 'utf8').match(/^TRIVY_VERSION=(\S+)$/m)[1]

// The sorted paths under a folder, to show that a build leaves its read-only source as it was.
const listing = (dir) =>
  readdirSync(dir, { recursive: true })
    .map((entry) => `${entry} ${statSync(join(dir, entry)).isDirectory() ? 'dir' : statSync(join(dir, entry)).size}`)
    .sort()

describe('the package host images', () => {
  const packageUid = 1654
  const wheel = 'axis_fixture_dependency-1.0.0-py3-none-any.whl'
  let work
  let cache
  // The extensions folders that axis-package-host built, which the runner images run packages from.
  let csharp
  let node
  let python

  // The folders of the non-root user are 0777 so that it can write them. Trivy's vulnerability database is downloaded
  // once, see scripts/lib/package-build.mjs.
  before(
    async () => {
      work = mkdtempSync(join(tmpdir(), 'axis-package-hosts-'))
      chmodSync(work, 0o755)
      cache = writable(join(work, 'trivy-cache'))
      await downloadTrivyDatabase({ image: image('axis-package-host'), cache })
    },
    { timeout },
  )

  // The files of the builds are owned by the user of the image, which the host user cannot delete, so the image's
  // own shell deletes them first.
  after(() => {
    if (!work) return
    removeAsImageUser(image('axis-package-host'), work)
    rmSync(work, { recursive: true, force: true })
  })

  // Builds the source in the image, with the source read-only, and checks the written package.
  const build = (target, { source, id, marker }) => {
    const extensions = writable(join(work, `${target}-${id}-extensions`))
    const unchanged = listing(source)
    const output = buildPackage({ image: image(target), source, extensions, cache })
    assert.match(output, new RegExp(`Built ${id} 1\\.0\\.0 in ${id}/1\\.0\\.0/\\.`))
    const manifest = join(extensions, id, '1.0.0', 'axis-package.json')
    assert.ok(existsSync(manifest), `${manifest} was not written`)
    assert.equal(statSync(manifest).uid, packageUid, 'the package is not owned by the image user')
    if (marker) assert.ok(existsSync(join(extensions, id, '1.0.0', marker)), `${marker} was not written`)
    assert.deepEqual(listing(source), unchanged, 'the build changed its source')
    return extensions
  }

  // The Python test package's source in a read-only folder: its adapter and a requirements.txt with the wheel of its one dependency.
  // axis-package-host's own Python writes the wheel, and `name` keeps the folders of one test from another's.
  const pythonSource = (name) => {
    const source = join(work, `${name}-python-source`)
    copyReadable(join(root, 'tests/packages/PythonPackage/package'), source)
    const dependency = join(work, `${name}-python-dependency`)
    copyReadable(join(root, 'tests/packages/PythonPackage/dependency'), dependency)
    const wheels = writable(join(source, 'wheels'))
    // The wheel is a zip of the dependency, written with the image's own Python as ZipFile.CreateFromDirectory does it
    // in tests/Axis.PackageHost.Tests: each file at its path relative to the folder.
    run([
      'run',
      '--rm',
      '--entrypoint',
      'python3',
      '-v',
      `${dependency}:/dependency:ro`,
      '-v',
      `${wheels}:/wheels`,
      image('axis-package-host'),
      '-c',
      [
        'import os, sys, zipfile',
        'with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as archive:',
        '    for folder, _, names in os.walk("/dependency"):',
        '        for name in sorted(names):',
        '            path = os.path.join(folder, name)',
        '            archive.write(path, os.path.relpath(path, "/dependency"))',
      ].join('\n'),
      `/wheels/${wheel}`,
    ])
    const hash = createHash('sha256').update(readFileSync(join(wheels, wheel))).digest('hex')
    writeFileSync(join(source, 'requirements.txt'), `./wheels/${wheel} --hash=sha256:${hash}\n`)
    chmodSync(join(source, 'requirements.txt'), 0o644)
    return source
  }

  // The files of a built package, each path written with `/` and mapped to its content in base64, as a `build` answer and a
  // `start` with files hold them. Symbolic links are left out, as the host's `built` answer leaves them out.
  const builtFiles = (folder) => {
    const files = {}
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const path = join(entry.parentPath, entry.name)
      files[path.slice(folder.length + 1).split('\\').join('/')] = readFileSync(path).toString('base64')
    }
    return files
  }

  // Starts the image as a host and sends a `start` and a `run` of the operation, then checks the `result`. By default the
  // `start` carries the built package's files and a tenant, and the `usage` follows the result, the way the worker and the
  // publisher call application-package-host. With `installed` the image mounts the extensions folder at /extensions and the
  // `start` sends no files, the way the worker calls a runner image, which sends no `usage` for it.
  const callOperation = async ({ target, extensions, id, operation = 'greet', expected, installed = false }) => {
    const mount = installed ? ['-v', `${extensions}:/extensions:ro`] : []
    const container = run(['run', '-d', '--read-only', '--tmpfs', '/tmp', ...mount, '-p', '127.0.0.1::5310', image(target), 'host'])
    containers.push(container)
    const port = Number(run(['port', container, '5310/tcp']).split('\n')[0].split(':').pop())
    const logs = () => {
      const result = docker(['logs', container])
      return `${result.stdout}${result.stderr}`
    }

    // Docker's port proxy accepts a connection before the host listens and then closes it, so the host's own start-up line
    // says when it is ready, for up to 60 seconds.
    let started = false
    for (let i = 0; i < 60 && !started; i++) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000))
      started = /Application started/.test(logs())
    }
    assert.ok(started, `the host did not start within 60 seconds\n${logs()}`)
    const socket = await new Promise((resolve, reject) => {
      const connected = net.connect(port, '127.0.0.1')
      connected.once('connect', () => resolve(connected))
      connected.once('error', reject)
    })

    const lines = []
    const waiting = []
    let pending = ''
    let closed = false
    const settle = () => {
      while (waiting.length && (lines.length || closed)) waiting.shift()(lines.shift())
    }
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      pending += chunk
      let end
      while ((end = pending.indexOf('\n')) >= 0) {
        lines.push(pending.slice(0, end))
        pending = pending.slice(end + 1)
      }
      settle()
    })
    socket.on('close', () => {
      closed = true
      settle()
    })
    socket.on('error', () => {})
    // The next line, or undefined when the connection closed or nothing came in 120 seconds, as a runner needs time to load.
    const next = () =>
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve(undefined), 120_000)
        waiting.push((line) => {
          clearTimeout(timer)
          resolve(line)
        })
        settle()
      })
    const send = (message) => socket.write(`${JSON.stringify(message)}\n`)

    try {
      send({
        type: 'start',
        package: id,
        version: '1.0.0',
        proxy: '127.0.0.1:5311',
        proxyToken: 'smoke',
        ...(installed ? {} : { tenant: 'smoke', files: builtFiles(join(extensions, id, '1.0.0')) }),
      })
      const ready = JSON.parse((await next()) ?? '{}')
      assert.equal(ready.type, 'ready', `${id} did not answer ready\n${logs()}`)
      send({ type: 'run', operation, operationId: randomUUID(), input: { name: 'Axis' }, bindings: { urls: {}, secrets: {} } })
      const result = JSON.parse((await next()) ?? '{}')
      assert.equal(result.type, 'result', `${id} did not answer a result: ${JSON.stringify(result)}\n${logs()}`)
      assert.match(result.output.greeting, expected)
      if (!installed) {
        const usage = JSON.parse((await next()) ?? '{}')
        assert.equal(usage.type, 'usage', `${id} sent no usage after the result\n${logs()}`)
      }
    } finally {
      socket.destroy()
    }
  }

  for (const target of packageHosts) {
    test(`${target} runs as UID ${packageUid}`, { timeout }, () => {
      assert.equal(run(['run', '--rm', '--entrypoint', 'id', image(target), '-u']), String(packageUid))
    })
  }

  test(`axis-package-host holds Trivy ${trivyVersion}`, { timeout }, () => {
    assert.match(run(['run', '--rm', '--entrypoint', 'trivy', image('axis-package-host'), '--version']), new RegExp(`^Version: ${trivyVersion.replaceAll('.', '\\.')}$`, 'm'))
  })

  test('axis-package-host builds the C# test package from a read-only source', { timeout }, () => {
    const project = 'tests/packages/TestPackage.V1/TestPackage.V1.csproj'
    const built = spawnSync('dotnet', ['build', project, '-c', 'Release'], { cwd: root, encoding: 'utf8' })
    assert.equal(built.status, 0, `${built.stdout}${built.stderr}`)
    const source = join(work, 'dotnet-source')
    copyReadable(join(root, 'tests/packages/TestPackage.V1/bin/Release/net10.0'), source)
    csharp = build('axis-package-host', { source, id: 'test-package' })
  })

  test('axis-package-host builds the TypeScript test package from a read-only source', { timeout }, () => {
    const source = join(work, 'node-source')
    copyReadable(join(root, 'tests/packages/node-test-package'), source, (name) => name === 'node_modules')
    node = build('axis-package-host', {
      source,
      id: 'node-test-package',
      marker: 'node_modules/axis-test-dependency/package.json',
    })
  })

  test('axis-package-host builds the Python test package from a read-only source', { timeout }, () => {
    const source = pythonSource('python-host')
    python = build('axis-package-host', { source, id: 'python-test-package', marker: 'axis_fixture_dependency/__init__.py' })
  })

  test('axis-package-host-node holds the Node.js runner beside the package host', { timeout }, () => {
    run(['run', '--rm', '--entrypoint', 'test', image('axis-package-host-node'), '-f', '/app/sdk/node/runner.js'])
  })

  test('axis-package-host-python imports axis_sdk from /app/sdk/python', { timeout }, () => {
    // The host starts the Python runner from this folder, see docs/reference/package-runners.md#package-runners.
    const output = run([
      'run',
      '--rm',
      '--entrypoint',
      'python3',
      image('axis-package-host-python'),
      '-I',
      '-B',
      '-c',
      "import sys; sys.path.insert(0, '/app/sdk/python'); import axis_sdk; print(axis_sdk.RetryableError.__name__)",
    ])
    assert.equal(output, 'RetryableError')
  })

  // Each runner image runs an operation of its language's test package from the extensions folder that axis-package-host built.
  // The tests above build the packages, and a test of this describe block runs after the one before it.
  test('axis-package-host-dotnet runs an operation of the C# test package installed in /extensions', { timeout }, async () => {
    assert.ok(csharp, 'axis-package-host built no C# test package')
    await callOperation({ target: 'axis-package-host-dotnet', extensions: csharp, id: 'test-package', operation: 'describe', expected: /^Hello, Axis\.$/, installed: true })
  })

  test('axis-package-host-node runs an operation of the TypeScript test package installed in /extensions', { timeout }, async () => {
    assert.ok(node, 'axis-package-host built no TypeScript test package')
    await callOperation({ target: 'axis-package-host-node', extensions: node, id: 'node-test-package', expected: /Axis/, installed: true })
  })

  test('axis-package-host-python runs an operation of the Python test package installed in /extensions', { timeout }, async () => {
    assert.ok(python, 'axis-package-host built no Python test package')
    await callOperation({ target: 'axis-package-host-python', extensions: python, id: 'python-test-package', expected: /^Hello, Axis$/, installed: true })
  })

  // A runner image only runs packages, so `build` is refused at once with a setup error that names the image that builds.
  for (const target of runnerImages) {
    test(`${target} refuses build and names axis-package-host`, { timeout }, () => {
      const source = join(work, `${target}-refused-source`)
      mkdirSync(source)
      chmodSync(source, 0o755)
      const extensions = writable(join(work, `${target}-refused-extensions`))
      const result = docker(['run', '--rm', '-v', `${source}:/source:ro`, '-v', `${extensions}:/extensions`, image(target), 'build', '/source'])
      assert.equal(result.status, 2, `${result.stdout}${result.stderr}`)
      assert.match(`${result.stdout}${result.stderr}`, /axis-package-host/)
      assert.deepEqual(readdirSync(extensions), [], `${target} wrote to the extensions folder`)
    })
  }

  test('axis-package-host holds Node.js, npm, Python 3, pip and both runners', { timeout }, () => {
    const entrypoint = (...command) => run(['run', '--rm', '--entrypoint', command[0], image('axis-package-host'), ...command.slice(1)])
    assert.match(entrypoint('node', '--version'), /^v24\./)
    assert.match(entrypoint('npm', '--version'), /^\d+\./)
    assert.match(entrypoint('python3', '-m', 'pip', '--version'), /^pip \d+/)
    entrypoint('test', '-f', '/app/sdk/node/runner.js')
    assert.equal(
      entrypoint('python3', '-I', '-B', '-c', "import sys; sys.path.insert(0, '/app/sdk/python'); import axis_sdk; print(axis_sdk.RetryableError.__name__)"),
      'RetryableError',
    )
  })

  test('axis-package-host runs an operation of the Python and the Node.js test package it built in its runners', { timeout }, async () => {
    assert.ok(python && node, 'axis-package-host built no Python or TypeScript test package')
    await callOperation({ target: 'axis-package-host', extensions: python, id: 'python-test-package', expected: /^Hello, Axis$/ })
    await callOperation({ target: 'axis-package-host', extensions: node, id: 'node-test-package', expected: /Axis/ })
  })
})
