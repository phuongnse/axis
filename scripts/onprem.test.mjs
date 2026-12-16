// Smoke test for the on-premises installation: installs deploy/compose/compose.yaml from the eight
// production images exactly as docs/reference/installation-on-premises.md says. It runs against a test PostgreSQL
// and the example's own identity provider, creates two tenants and their realms there, activates the leave request sample and checks each tenant's
// site and sign-in, suspend and resume, an unknown host, and a publish request that the installed
// publisher runs in each tenant. It then starts a second server replica, signs requester in
// through the TLS proxy on the Axis theme, and restarts the first replica. The servers listen on HTTPS only, with a certificate of the
// test authority for the name servers, and the proxy trusts that authority only. With Studio on, it saves a resource through one replica,
// reads it back through the other, and checks that a stale save answers 409. It checks each package host's (C#, Python and Node.js) read-only root, limits, environment
// and network: it reaches the worker only, and the worker reaches it on 5310. It then starts application-package-host with the
// application-packages profile and checks that Docker runs it under runsc, gVisor, and no package-host-* container, and that the
// worker and the publisher reach it on 5310. It recreates the worker with
// Extensions__ApplicationPackages on, and the worker becomes ready only because that host answers that it runs under gVisor, see
// docs/reference/package-runners.md#an-applications-packages. Each start of a service that publishes a port picks that
// port right before it, and Docker's bind error starts it again on new ports. Before any start it builds the sample packages
// payment-references and payment-terms with the `build` command of the axis-package-host image, into the folder that
// AXIS_EXTENSIONS_DIR names, which the worker and the package hosts mount read-only. It gives tenant one the deployment
// bindings of the purchase request sample, every url binding over https, and activates the sample there only. At the end it runs
// the purchasing system stub over https, with a certificate of the test authority, which the worker trusts. The requester of tenant
// one submits a purchase request, the department's manager approves it, and the test checks the purchase order that the stub holds,
// the payment reference and the payment due date, and that runners in the package hosts gave the last two and the worker holds no
// package code. It also builds the test package test-package 1.0.0 in the axis-package-host image, and activates the fixture
// application tests/smoke/package-probe-app on tenant one. Its operator starts the process that calls the package's probe
// operation in ownOtherHost mode, where the package's own HTTP client calls an undeclared host. The instance ends failed, its step
// error names the operation and the package and not the host, and requester, who lacks the fixture's role, is refused the instance.
// A second test turns application packages on for tenant one, as its administrator. It then starts the engine and runs the agent host
// with an anthropic binding with no key file, against a stand-in model that it serves on its own address in the Compose network. author
// sends an authoring request on the fixture tests/smoke/application-package-app. The Studio copy of the fixture leaves out its Python
// package, and the stand-in writes that package's files into the request. author approves the plan and sees the request reach ready, with
// its compile, package, scenario and review checks passed. author then accepts the request and publishes the fixture through Studio. The
// publisher builds the accepted Python package in application-package-host under gVisor, with the test's Trivy database mounted in.
// operator's process step calls the package and the record holds the check digit that the test computes itself. A second operation that
// calls an undeclared host fails its step, and requester is refused that instance.
// The fixture also holds a customer-hosted package, whose manifest the release stores and pins with no file built. The tenant's administrator
// creates a package runner, the test builds the customer's own copy of the package, and a container of axis-package-host-python started with
// `connect` registers it and takes the call that waited for it. The instance completes and the record holds the digit sum.
// Requires Docker with gVisor registered as runsc, which scripts/setup.sh does, openssl, the .NET SDK, network access for Trivy's
// vulnerability database, which the builds scan with, and the sample modules in artifacts/modules, which scripts/smoke.sh installs. Run from scripts/smoke.sh.
//
// Everything the test adds lives in an override file in a temporary folder: PostgreSQL over TLS, the development
// realm that the identity provider imports, a certificate authority made for the run, the modules folder and a short
// refresh interval. compose.scenarios.yaml and an axis_scenario role come with it, because the publisher runs the contract
// scenarios of the organization module, which the leave request sample needs, when it publishes.
// PostgreSQL serves a certificate of the same authority, every connection string sets SSL Mode=VerifyFull with
// that authority as Root Certificate, and the test checks in pg_stat_ssl that every Axis connection uses TLS.
// The production hosts refuse a connection string with a weaker mode.
// They also refuse a plain installation key and a missing key service, so the setup writes a key file, wraps the installation key with
// `platform key wrap` in the admin image, and Compose mounts the key file on every service that reads the key.
// The identity provider imports a copy of the development realm that adds the https redirect addresses of the tenants.
// The production server refuses an identity provider over plain http. The proxy serves the identity host over https, and
// only the server, the worker, the agent host, the admin tool and the publisher in this test trust the certificate authority, through SSL_CERT_FILE.
// The publisher updates a tenant's realm after it activates a release.
// The identity provider starts with an admin client, which `tenant create` signs in as to create each tenant's realm.
// A new realm has no accounts, no redirect address and no roles mapper, so the test adds them to realm one through the
// admin API before the activation, which copies them to the site clients, and before the proxy signs the requester
// and the author in there. The realm accounts and the sign-in steps are those of scripts/lib/keycloak-sign-in.mjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { connect as tlsConnect } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { mapPlatformRoles } from './lib/ai-eval-stack.mjs'
import { serveStandIn } from './lib/ai-eval-standin.mjs'
import { runDocker } from './lib/docker-build.mjs'
import { listedImage } from './lib/docker-images.mjs'
import { freePort, startOnFreePorts } from './lib/free-ports.mjs'
import { addAccount, cookieHeader, preparePlatformClient, signIn } from './lib/keycloak-sign-in.mjs'
import { buildPackage, copyReadable, downloadTrivyDatabase, removeAsImageUser, writable } from './lib/package-build.mjs'
import { keyServicePath, wrapKey, writeKeyFile } from './lib/key-service.mjs'
import { smokeImages } from './lib/smoke-images.mjs'
import { issuePostgresCertificate, postgresTlsScript, serverCertificateMount, verifyFull } from './lib/postgres-tls.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const composeFile = join(root, 'deploy/compose/compose.yaml')
const scenariosFile = join(root, 'deploy/compose/compose.scenarios.yaml')
const timeout = 30 * 60 * 1000
const targets = ['axis-server', 'axis-worker', 'axis-agent', 'axis-admin', 'axis-package-host-dotnet', 'axis-package-host-python', 'axis-package-host-node', 'axis-package-host']
const identityHost = 'id.axis.test'
const identityAuthority = `https://${identityHost}/realms/axis`
const passThrough = ['AXIS_OIDC_CLIENT_SECRET']
// The package hosts of the example: the image of each service and the worker setting that points at it.
const packageHosts = {
  'package-host-dotnet': { image: 'axis-package-host-dotnet', setting: 'Extensions__Runners__Dotnet' },
  'package-host-python': { image: 'axis-package-host-python', setting: 'Extensions__Runners__Python' },
  'package-host-node': { image: 'axis-package-host-node', setting: 'Extensions__Runners__Node' },
}
// The package host under gVisor, behind its own profile.
const applicationPackageHost = 'application-package-host'
// Every profile of the example.
const allProfiles = ['admin', 'replicas', 'application-packages']
const hosts = { one: 'one.axis.test', two: 'two.axis.test' }

// The key file of the key service. The hosts read /run/secrets as settings, so it is mounted outside it, at keyServicePath.
const keyFile = 'KeyService__KeyFile'

const secretFiles = {
  server: ['ConnectionStrings__Platform', 'ConnectionStrings__PlatformSchema', 'Platform__SecretKey', keyFile],
  'server-2': ['ConnectionStrings__Platform', 'ConnectionStrings__PlatformSchema', 'Platform__SecretKey', keyFile],
  proxy: [],
  identity: ['IdentityProvider__AdminClientSecret', 'KC_DB_PASSWORD', 'KC_DB_URL', 'KC_DB_USERNAME'],
  worker: ['ConnectionStrings__Platform', 'Platform__SecretKey', keyFile],
  agent: ['ConnectionStrings__Platform', 'Platform__SecretKey', keyFile],
  engine: [],
  'package-host-dotnet': [],
  'package-host-python': [],
  'package-host-node': [],
  'application-package-host': [],
  admin: ['Admin__ConnectionString', 'ConnectionStrings__PlatformSchema', 'IdentityProvider__AdminClientSecret', 'IdentityProvider__DatabaseConnectionString', 'Platform__SecretKey', keyFile],
  publisher: ['ConnectionStrings__Platform', 'ConnectionStrings__PlatformSchema', 'Platform__SecretKey', keyFile],
}

// secretTarget: where Compose mounts a secret: /run/secrets/<name>, and the key file at keyServicePath.
const secretTarget = (source) => (source === keyFile ? keyServicePath : `/run/secrets/${source}`)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const password = () => randomBytes(18).toString('hex')

const developmentRealm = () => JSON.parse(readFileSync(join(root, 'samples/keycloak/axis-realm.json'), 'utf8'))

// developmentCredential: the otp credential (the authenticator) of a development user, as the realm file holds it.
const developmentCredential = (username) => {
  const credential = developmentRealm().users.find((user) => user.username === username)?.credentials.find((item) => item.type === 'otp')
  assert.ok(credential, `the development realm has no authenticator for ${username}`)
  return credential
}

// developmentSecret: the Base32 secret of a development user's authenticator, from which the sign-in computes the one-time code.
const developmentSecret = (username) => JSON.parse(developmentCredential(username).secretData).value

// creditorReference: the ISO 11649 creditor reference of a reference, computed as samples/packages/PaymentReferences does: RF, two
// mod-97 check digits, then the ASCII letters and digits of the reference in upper case.
const creditorReference = (reference) => {
  const body = reference.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  let remainder = 0
  for (const character of `${body}RF00`) {
    const value = parseInt(character, 36)
    remainder = (value < 10 ? remainder * 10 + value : remainder * 100 + value) % 97
  }
  return `RF${String(98 - remainder).padStart(2, '0')}${body}`
}

// luhnCheckDigit: the Luhn check digit of a string of digits, computed here from the rule and not from the fixture package's code
// (tests/smoke/application-package-app/packages/check-digits/luhn.py), so the test checks the package's output against its own sum.
const luhnCheckDigit = (digits) => {
  const sum = [...digits].reverse().reduce((total, character, index) => {
    const digit = Number(character)
    const doubled = index % 2 === 0 ? digit * 2 : digit
    return total + (doubled > 9 ? doubled - 9 : doubled)
  }, 0)
  return (10 - (sum % 10)) % 10
}

// digitSum: the sum of the digits of a string of digits, computed here from the rule and not from the customer's copy of the package
// (tests/smoke/digit-sums-package/adapter.py), so the test checks the runner's output against its own sum.
const digitSum = (digits) => [...digits].reduce((total, character) => total + Number(character), 0)

// paymentDueDate: the due date that samples/packages/payment-terms gives a request submitted at `submittedAt`: 30 days later in
// UTC, moved to the last day of that month, as YYYY-MM-DD.
const paymentDueDate = (submittedAt) => {
  const later = new Date(new Date(submittedAt).getTime() + 30 * 24 * 60 * 60 * 1000)
  return new Date(Date.UTC(later.getUTCFullYear(), later.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
}

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  )

// openToAll: makes every folder under dir, and dir itself, 0777 and every file 0666, so UID 1654 can write them.
const openToAll = (dir) => {
  chmodSync(dir, 0o777)
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) openToAll(path)
    else chmodSync(path, 0o666)
  }
}

// render: the config of the example with the profiles on, every profile by default, and no variable set but the version and the identity
// host. `extraFiles` are added after compose.yaml with -f.
const render = (extraFiles = [], profiles = allProfiles) => {
  const env = { ...process.env, AXIS_VERSION: 'x', AXIS_IDENTITY_HOST: identityHost, ...Object.fromEntries(passThrough.map((name) => [name, ''])) }
  for (const name of Object.keys(env)) if (name.startsWith('AXIS_') && !['AXIS_VERSION', 'AXIS_IDENTITY_HOST', 'AXIS_OIDC_CLIENT_SECRET'].includes(name)) delete env[name]
  for (const name of Object.keys(env)) if (name.startsWith('Studio__') || name.startsWith('Ai__')) delete env[name]
  const rendered = spawnSync(
    'docker',
    ['compose', '-f', composeFile, ...extraFiles.flatMap((file) => ['-f', file]), ...profiles.flatMap((profile) => ['--profile', profile]), 'config', '--format', 'json'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(rendered.status, 0, rendered.stderr)
  return JSON.parse(rendered.stdout)
}

describe('the example holds no secret', () => {
  test('no file under deploy/compose holds a password, a client secret or a key', () => {
    const found = files(join(root, 'deploy/compose'))
    assert.ok(found.length > 0)
    for (const file of found) {
      const text = readFileSync(file, 'utf8')
      assert.doesNotMatch(text, /Password\s*=/i, `${file} holds a password`)
      assert.doesNotMatch(text, /[A-Z ]*PRIVATE KEY/, `${file} holds a private key`)
      assert.doesNotMatch(text, /[A-Za-z0-9+/]{40,}={0,2}/, `${file} holds a long secret-like value`)
    }
  })

  test('the rendered config takes every connection string and the installation key only from secrets files', () => {
    const config = render()
    assert.deepEqual(Object.keys(config.services).sort(), ['admin', 'agent', 'application-package-host', 'engine', 'identity', 'package-host-dotnet', 'package-host-node', 'package-host-python', 'proxy', 'publisher', 'server', 'server-2', 'worker'])

    for (const [name, service] of Object.entries(config.services)) {
      for (const [key, value] of Object.entries(service.environment ?? {})) {
        if (passThrough.includes(key)) {
          assert.ok(value === null || value === undefined || value === '', `${name} sets ${key}`)
        } else {
          assert.doesNotMatch(key, /ConnectionString|Secret|Password/i, `${name} sets ${key} in its environment`)
        }
      }
      const secrets = (service.secrets ?? []).map((secret) => secret.source).sort()
      assert.deepEqual(secrets, [...secretFiles[name]].sort(), `${name} secrets`)
      for (const secret of service.secrets ?? []) assert.equal(secret.target, secretTarget(secret.source), `${name} mounts ${secret.source} elsewhere`)
    }
    assert.equal(
      config.services.worker.secrets.some((secret) => secret.source === 'ConnectionStrings__PlatformSchema'),
      false,
      'the worker holds the schema connection string',
    )
    assert.deepEqual(config.services.admin.profiles, ['admin'])
    assert.equal(config.services.server.profiles, undefined)
    assert.equal(config.services.proxy.profiles, undefined, 'the proxy has a profile')
    assert.equal(config.services.identity.profiles, undefined, 'the identity provider has a profile')
    assert.deepEqual(config.services['server-2'].profiles, ['replicas'])
    assert.deepEqual(config.services[applicationPackageHost].profiles, ['application-packages'])
    assert.equal(config.services.worker.profiles, undefined)
    assert.equal(config.services.agent.profiles, undefined)
    const publisher = config.services.publisher
    assert.equal(publisher.profiles, undefined)
    assert.ok((publisher.ports ?? []).length === 0, 'the publisher publishes a port')
    assert.deepEqual(publisher.command, ['publisher'])
    assert.match(publisher.image, /axis-admin:/)
    for (const secret of Object.values(config.secrets)) assert.ok(secret.file, 'a secret has no file')
  })

  test("the on-premises install doc's 'Mounted in' table lists the secret files of each service as the rendered config mounts them", () => {
    const { services } = render([scenariosFile])
    const mounted = {}
    for (const [name, service] of Object.entries(services)) {
      for (const secret of service.secrets ?? []) (mounted[secret.source] ??= []).push(name)
    }
    const doc = readFileSync(join(root, 'docs/reference/installation-on-premises.md'), 'utf8')
    const start = doc.indexOf('| File | Mounted in |')
    assert.notEqual(start, -1, 'no Mounted in table')
    const listed = {}
    for (const line of doc.slice(start).split('\n').slice(2)) {
      if (!line.startsWith('|')) break
      const cells = line.split('|').map((cell) => cell.trim())
      const file = /`([^`]+)`/.exec(cells[1])?.[1]
      assert.ok(file, `no file in ${line}`)
      listed[file] = cells[2].split(',').map((service) => service.trim())
    }
    assert.ok(Object.keys(mounted).length > 0, 'the config mounts no secret')
    const sort = (table) => Object.fromEntries(Object.entries(table).map(([file, names]) => [file, [...names].sort()]).sort(([a], [b]) => a.localeCompare(b)))
    // The doc says "server" for both replicas.
    for (const files of Object.values(mounted)) {
      if (files.includes('server-2')) files.splice(files.indexOf('server-2'), 1)
    }
    assert.deepEqual(sort(listed), sort(mounted))
  })

  test('every service that mounts the installation key mounts the key file at the path KeyService__KeyFile names, with the file key service, and no other service mounts it', () => {
    const { services } = render([scenariosFile])
    for (const [name, service] of Object.entries(services)) {
      const sources = (service.secrets ?? []).map((secret) => secret.source)
      const mountsKey = sources.includes('Platform__SecretKey')
      assert.equal(sources.includes(keyFile), mountsKey, `${name} mounts the installation key and the key file together or neither`)
      if (!mountsKey) continue
      const mount = service.secrets.find((secret) => secret.source === keyFile)
      assert.equal(mount.target, keyServicePath, `${name} key file target`)
      assert.equal(service.environment.KeyService__Kind, 'file', `${name} KeyService__Kind`)
      assert.equal(service.environment.KeyService__KeyFile, mount.target, `${name} KeyService__KeyFile names another path than the mount`)
    }
    assert.ok(Object.values(services).some((service) => (service.secrets ?? []).some((secret) => secret.source === keyFile)), 'no service mounts the key file')
  })

  test('the scenario secret and Studio__Tests come only with compose.scenarios.yaml, in the publisher and the servers', () => {
    const scenario = 'Scenarios__ServerConnectionString'
    for (const [name, service] of Object.entries(render().services)) {
      assert.equal(
        (service.secrets ?? []).some((secret) => secret.source === scenario),
        false,
        `${name} has the scenario secret without compose.scenarios.yaml`,
      )
      assert.equal(service.environment?.Studio__Tests, undefined, `${name} sets Studio__Tests without compose.scenarios.yaml`)
    }

    const { services, secrets } = render([scenariosFile])
    const publisherSecrets = (services.publisher.secrets ?? []).map((secret) => secret.source).sort()
    assert.deepEqual(publisherSecrets, [...secretFiles.publisher, scenario].sort())
    for (const secret of services.publisher.secrets) assert.equal(secret.target, secretTarget(secret.source))
    assert.ok(secrets[scenario].file, 'the scenario secret has no file')
    for (const name of ['server', 'server-2']) {
      assert.equal(services[name].environment.Studio__Tests, 'true', `${name} Studio__Tests`)
      assert.equal((services[name].secrets ?? []).some((secret) => secret.source === scenario), false, `${name} has the scenario secret`)
    }
    for (const name of ['worker', 'agent', 'admin', 'proxy', 'identity']) {
      assert.equal((services[name].secrets ?? []).some((secret) => secret.source === scenario), false, `${name} has the scenario secret`)
      assert.equal(services[name].environment?.Studio__Tests, undefined, `${name} sets Studio__Tests`)
    }
    assert.deepEqual(services['server-2'].profiles, ['replicas'])
    assert.equal(services.publisher.environment?.Studio__Tests, undefined)
  })

  test('the agent host mounts the platform connection, the installation key and the key file only, and publishes only its health port on 127.0.0.1', () => {
    const { agent } = render().services
    assert.deepEqual((agent.secrets ?? []).map((secret) => secret.source).sort(), ['ConnectionStrings__Platform', keyFile, 'Platform__SecretKey'])
    assert.equal(agent.environment.Tenancy__Source, 'directory')
    assert.equal((agent.secrets ?? []).some((secret) => secret.source === 'ConnectionStrings__PlatformSchema'), false, 'the agent host holds the schema connection string')
    assert.deepEqual(
      (agent.ports ?? []).map((port) => [port.host_ip, port.target]),
      [['127.0.0.1', 5209]],
    )
    assert.match(agent.image, /axis-agent:/)
  })

  test('the servers publish only on 127.0.0.1, and the proxy takes its certificate from a mounted folder', () => {
    const { server, 'server-2': second, proxy } = render().services
    for (const [name, service] of Object.entries({ server, 'server-2': second })) {
      assert.ok(service.ports.length > 0, `${name} publishes no port`)
      for (const port of service.ports) assert.equal(port.host_ip, '127.0.0.1', `${name} publishes ${port.published} beyond 127.0.0.1`)
    }

    const certs = proxy.volumes.filter((volume) => volume.target === '/certs')
    assert.equal(certs.length, 1)
    assert.equal(certs[0].type, 'bind')
    assert.equal(certs[0].read_only, true)
    assert.equal(certs[0].source, join(root, 'deploy/compose/tls'))
    assert.deepEqual(proxy.secrets ?? [], [])
    assert.deepEqual(
      proxy.ports.map((port) => port.target),
      [443],
    )
    for (const [name, service] of Object.entries({ server, 'server-2': second })) {
      assert.deepEqual(
        service.ports.map((port) => port.target),
        [8443],
        `${name} publishes a port other than 8443`,
      )
    }

    // Both servers trust the forwarded headers of the proxy's fixed address and of no other.
    const address = proxy.networks.default.ipv4_address
    assert.match(address, /^\d+\.\d+\.\d+\.\d+$/)
    for (const [name, service] of Object.entries({ server, 'server-2': second })) {
      assert.equal(service.environment.ForwardedHeaders__KnownProxies__0, address, `${name} proxy address`)
      assert.equal(service.environment.ForwardedHeaders__KnownProxies__1, undefined)
      assert.equal(service.environment.ForwardedHeaders__KnownNetworks__0, undefined)
    }
  })
})

describe('the identity provider', () => {
  test('it runs the pinned Keycloak, takes its database and admin client from secret files and publishes no port', () => {
    const { services } = render()
    const { identity } = services
    const fixture = readFileSync(join(root, 'tests/Axis.Integration.Tests/KeycloakFixture.cs'), 'utf8')
    const pinned = fixture.match(/public const string Image = "([^"]+)";/)?.[1]
    assert.ok(pinned, 'KeycloakFixture.cs has no Image constant')
    assert.equal(identity.image, pinned)
    assert.deepEqual(identity.command, ['start'])
    assert.deepEqual(identity.ports ?? [], [], 'the identity provider publishes a port')
    assert.notEqual(identity.read_only, true)

    const environment = identity.environment ?? {}
    for (const key of ['KC_DB_URL', 'KC_DB_USERNAME', 'KC_DB_PASSWORD', 'KC_BOOTSTRAP_ADMIN_CLIENT_SECRET', 'KC_BOOTSTRAP_ADMIN_PASSWORD', 'KC_HTTP_ENABLED']) {
      assert.equal(environment[key], undefined, `identity sets ${key} in its environment`)
    }
    assert.equal(environment.KC_HOSTNAME, `https://${identityHost}`)
    assert.equal(environment.KC_BOOTSTRAP_ADMIN_CLIENT_ID, 'axis-admin')
    // Keycloak's Client ID Metadata Document feature is on, by the name that the fixture holds, see docs/reference/identity-provider.md#installation.
    const features = fixture.match(/public const string Features = "([^"]+)";/)?.[1]
    assert.ok(features, 'KeycloakFixture.cs has no Features constant')
    assert.equal(environment.KC_FEATURES, features)
    assert.equal(environment.KC_PROXY_TRUSTED_ADDRESSES, services.proxy.networks.default.ipv4_address)
    assert.equal(environment.KC_HTTPS_CERTIFICATE_FILE, '/identity-tls/tls.crt')
    assert.equal(environment.KC_HTTPS_CERTIFICATE_KEY_FILE, '/identity-tls/tls.key')

    const mounts = (service, target) => (service.volumes ?? []).filter((volume) => volume.target === target)
    assert.equal(mounts(identity, '/identity-tls').length, 1)
    assert.equal(mounts(identity, '/identity-tls')[0].read_only, true)
    assert.equal(mounts(identity, '/identity-tls')[0].source, join(root, 'deploy/compose/identity-tls'))
    assert.equal(mounts(identity, '/db-ca').length, 1)
    assert.equal(mounts(identity, '/db-ca')[0].read_only, true)
    assert.equal(mounts(identity, '/opt/keycloak/themes')[0]?.read_only, true)
    assert.equal(mounts(identity, '/opt/keycloak/providers').length, 1)
    assert.equal(mounts(identity, '/opt/keycloak/providers')[0].read_only, true)
    assert.equal(mounts(identity, '/opt/keycloak/providers')[0].source, join(root, 'deploy/compose/keycloak-providers'))
    assert.equal(mounts(identity, '/opt/keycloak/data/password-blacklists')[0]?.read_only, true)
    for (const [name, service] of Object.entries(services)) {
      if (name === 'identity') continue
      assert.equal(mounts(service, '/identity-tls').length, 0, `${name} mounts the identity certificate folder`)
      assert.equal(mounts(service, '/db-ca').length, 0, `${name} mounts the identity database authority folder`)
    }
  })

  test('the admin tool reaches the identity provider at its public address, and the proxy answers to that name', () => {
    const { admin, proxy } = render().services
    assert.equal(admin.environment.IdentityProvider__Url, `https://${identityHost}/`)
    assert.equal(admin.environment.IdentityProvider__AdminClientId, 'axis-admin')
    assert.ok(admin.secrets.some((secret) => secret.source === 'IdentityProvider__AdminClientSecret'), 'the admin service has no admin client secret')
    assert.ok(proxy.networks.default.aliases.includes(identityHost), 'the proxy has no alias for the identity host')
    assert.equal(proxy.environment.AXIS_IDENTITY_HOST, identityHost)
  })
})

describe('the server certificate', () => {
  test('both servers listen on HTTPS only, and only they mount the certificate folder, read-only', () => {
    const { services } = render()
    for (const name of ['server', 'server-2']) {
      const environment = services[name].environment
      assert.match(environment.Kestrel__Endpoints__Https__Url, /^https:\/\/\+:8443$/, `${name} endpoint URL`)
      assert.equal(environment.Kestrel__Endpoints__Https__Certificate__Path, '/server-tls/tls.crt')
      assert.equal(environment.Kestrel__Endpoints__Https__Certificate__KeyPath, '/server-tls/tls.key')
      assert.equal(
        Object.keys(environment).some((key) => /^Kestrel__Endpoints__(?!Https__)/.test(key)),
        false,
        `${name} sets another Kestrel endpoint`,
      )
      const mounts = services[name].volumes.filter((volume) => volume.target === '/server-tls')
      assert.equal(mounts.length, 1, `${name} mounts /server-tls ${mounts.length} times`)
      assert.equal(mounts[0].type, 'bind')
      assert.equal(mounts[0].read_only, true, `${name} mounts /server-tls read-write`)
      assert.equal(mounts[0].source, join(root, 'deploy/compose/server-tls'))
    }
    for (const name of ['proxy', 'worker', 'agent', 'publisher', 'admin', 'identity']) {
      const service = services[name]
      assert.equal(
        (service.volumes ?? []).some((volume) => volume.target === '/server-tls' || volume.source === join(root, 'deploy/compose/server-tls')),
        false,
        `${name} mounts the server certificate folder`,
      )
      assert.equal(
        Object.keys(service.environment ?? {}).some((key) => key.startsWith('Kestrel__')),
        false,
        `${name} sets a Kestrel setting`,
      )
    }
  })
})

describe('the TLS proxy', () => {
  // The Caddyfile without its comments, one trimmed line each.
  const lines = readFileSync(join(root, 'deploy/compose/Caddyfile'), 'utf8')
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .filter((line) => line.trim() !== '')

  test('the Caddyfile accepts only TLS 1.2 and 1.3, and on 1.2 only ECDHE ciphers with AEAD', () => {
    assert.ok(lines.some((line) => line.trim() === 'protocols tls1.2 tls1.3'), 'protocols is not tls1.2 tls1.3')
    const ciphers = lines.filter((line) => /^\s*ciphers\s/.test(line))
    assert.equal(ciphers.length, 1, 'the Caddyfile does not set ciphers exactly once')
    const names = ciphers[0].trim().split(/\s+/).slice(1)
    assert.ok(names.length > 0, 'the cipher list is empty')
    for (const name of names) {
      assert.match(name, /^TLS_ECDHE_(ECDSA|RSA)_WITH_(AES_128_GCM_SHA256|AES_256_GCM_SHA384|CHACHA20_POLY1305_SHA256)$/, `${name} is not an ECDHE AEAD cipher`)
    }
  })

  // The lines of the block that opens with `opening`, up to its closing brace.
  const block = (opening) => {
    const start = lines.findIndex((line) => line.trim() === opening)
    assert.ok(start >= 0, `the Caddyfile has no "${opening}" block`)
    const indent = lines[start].match(/^\s*/)[0].length
    const end = lines.findIndex((line, i) => i > start && line.trim() === '}' && line.match(/^\s*/)[0].length === indent)
    return lines.slice(start + 1, end).map((line) => line.trim())
  }

  test('the proxy forwards to the servers on port 8443 over TLS, checks the name servers and trusts only the server authority', () => {
    assert.ok(lines.some((line) => line.trim() === 'dynamic a servers 8443 {'), 'the upstream is not servers on port 8443')
    const servers = block('handle {')
    assert.ok(servers.includes('transport http {'), 'the servers block has no transport http block')
    for (const directive of ['tls', 'tls_server_name servers', 'tls_trust_pool file /certs/server-ca.crt']) {
      assert.equal(servers.filter((line) => line === directive).length, 1, `the servers block does not hold "${directive}" exactly once`)
    }
    assert.ok(!servers.includes('tls_server_name identity'), 'the servers block checks the name identity')
    assert.ok(!lines.some((line) => /tls_insecure_skip_verify/.test(line)), 'the Caddyfile skips the verification of the server certificate')
    assert.ok(!lines.some((line) => line.includes('8080')), 'the Caddyfile names port 8080')
  })

  test('the proxy sends the identity host to identity on port 8443 over TLS, checks the name identity and trusts only the server authority', () => {
    assert.ok(lines.some((line) => line.trim() === '@identity host {$AXIS_IDENTITY_HOST}'), 'the Caddyfile does not match the identity host')
    const handle = block('handle @identity {')
    assert.ok(handle.includes('reverse_proxy identity:8443 {'), 'the identity upstream is not identity on port 8443')
    for (const directive of ['tls', 'tls_server_name identity', 'tls_trust_pool file /certs/server-ca.crt']) {
      assert.equal(handle.filter((line) => line === directive).length, 1, `the identity block does not hold "${directive}" exactly once`)
    }
    assert.equal(
      lines.filter((line) => line.trim() === 'tls_trust_pool file /certs/server-ca.crt').length,
      2,
      'the trust pool is not /certs/server-ca.crt in both blocks',
    )
  })

  test(':443 is the only site address and nothing serves plain HTTP', () => {
    const sites = lines.filter((line) => /^\S/.test(line) && line.trimEnd().endsWith('{') && line.trim() !== '{').map((line) => line.trim())
    assert.deepEqual(sites, [':443 {'])
    assert.ok(!lines.some((line) => line.includes('http://')), 'the Caddyfile names an http:// address')
  })
})

describe('the tenant model key setting', () => {
  test('no service takes Ai__AllowTenantKeys', () => {
    const { services } = render()
    for (const [name, service] of Object.entries(services)) {
      assert.equal(Object.hasOwn(service.environment ?? {}, 'Ai__AllowTenantKeys'), false, `${name} has Ai__AllowTenantKeys`)
    }
  })
})

describe('the default model binding setting', () => {
  test('both servers take Ai__DefaultBinding from the shell, and no other service does', () => {
    const { services } = render()
    for (const name of ['server', 'server-2']) {
      assert.ok(Object.hasOwn(services[name].environment, 'Ai__DefaultBinding'), `${name} has no Ai__DefaultBinding`)
      const value = services[name].environment.Ai__DefaultBinding
      assert.ok(value === null || value === undefined || value === '', `${name} sets Ai__DefaultBinding`)
    }
    for (const name of ['agent', 'worker', 'publisher', 'admin']) {
      assert.equal(services[name].environment?.Ai__DefaultBinding, undefined, `${name} has Ai__DefaultBinding`)
    }
  })
})

describe('the package hosts', () => {
  // See docs/reference/package-runners.md#package-runners and the threats P151 and P152 in docs/reference/threat-model-product.md.
  for (const [name, host] of Object.entries(packageHosts)) {
    test(`${name} runs the host command on a read-only root with limits, no settings, secret or port, and only the packages, read-only`, () => {
      const { services } = render()
      const packageHost = services[name]
      assert.match(packageHost.image, new RegExp(`${host.image}:`))
      assert.deepEqual(packageHost.command, ['host'])
      assert.equal(packageHost.read_only, true)
      assert.ok(packageHost.tmpfs.includes('/tmp'), 'no /tmp tmpfs')
      assert.equal(Number(packageHost.cpus), 1)
      assert.equal(Number(packageHost.mem_limit), 1024 ** 3)
      assert.deepEqual(Object.keys(packageHost.environment ?? {}), [])
      assert.deepEqual(packageHost.secrets ?? [], [])
      assert.deepEqual(packageHost.ports ?? [], [])
      assert.equal(packageHost.volumes.length, 1)
      const [mount] = packageHost.volumes
      assert.equal(mount.target, '/extensions')
      assert.equal(mount.read_only, true)
      const workerMount = services.worker.volumes.find((volume) => volume.target === '/extensions')
      assert.equal(workerMount.read_only, true, 'the worker mounts /extensions read-write')
      assert.equal(mount.source, workerMount.source)
    })
  }

  test('application-package-host runs the package host image with every runtime under runsc, behind the application-packages profile, with the rules of the others', () => {
    // See docs/reference/package-runners.md#an-applications-packages and the threat P145 in docs/reference/threat-model-product.md.
    const { services } = render()
    const host = services[applicationPackageHost]
    assert.match(host.image, /axis-package-host:/)
    assert.deepEqual(host.command, ['host'])
    assert.equal(host.runtime, 'runsc')
    assert.deepEqual(host.profiles, ['application-packages'])
    assert.equal(host.read_only, true)
    assert.ok(host.tmpfs.includes('/tmp'), 'no /tmp tmpfs')
    assert.equal(Number(host.cpus), 1)
    assert.equal(Number(host.mem_limit), 1024 ** 3)
    assert.deepEqual(Object.keys(host.environment ?? {}), [])
    assert.deepEqual(host.secrets ?? [], [])
    assert.deepEqual(host.ports ?? [], [])
    assert.deepEqual(Object.keys(host.networks), ['runners'])
    assert.equal(host.volumes.length, 1)
    const [mount] = host.volumes
    assert.equal(mount.target, '/extensions')
    assert.equal(mount.read_only, true)
    assert.equal(mount.source, services.worker.volumes.find((volume) => volume.target === '/extensions').source)
    assert.equal(services.worker.environment.Extensions__Runners__Application, `${applicationPackageHost}:5310`)
    assert.equal(services.publisher.environment.Extensions__Runners__Application, `${applicationPackageHost}:5310`)
    for (const name of Object.keys(packageHosts)) assert.equal(services[name].runtime, undefined, `${name} runtime`)
  })

  test('application-package-host is absent without its profile, and a plain docker compose up does not start it', () => {
    const { services } = render([], ['admin', 'replicas'])
    assert.equal(services[applicationPackageHost], undefined)
    assert.equal(services.worker.environment.Extensions__Runners__Application, `${applicationPackageHost}:5310`)
    assert.equal(services.publisher.environment.Extensions__Runners__Application, `${applicationPackageHost}:5310`)
    const env = { ...process.env, AXIS_VERSION: 'x', AXIS_IDENTITY_HOST: identityHost }
    for (const name of Object.keys(env)) if (name.startsWith('COMPOSE_')) delete env[name]
    const listed = spawnSync('docker', ['compose', '-f', composeFile, 'config', '--services'], { cwd: root, encoding: 'utf8', env })
    assert.equal(listed.status, 0, listed.stderr)
    assert.equal(listed.stdout.split('\n').includes(applicationPackageHost), false, 'docker compose up starts application-package-host')
  })

  test('are only on the internal network runners, which only they, the worker and the publisher share, and the worker calls each there', () => {
    const config = render()
    const { services } = config
    assert.equal(config.networks.runners.internal, true)
    assert.deepEqual(Object.keys(services[applicationPackageHost].networks), ['runners'], `${applicationPackageHost} networks`)
    for (const [name, host] of Object.entries(packageHosts)) {
      assert.deepEqual(Object.keys(services[name].networks), ['runners'], `${name} networks`)
      assert.equal(services.worker.environment[host.setting], `${name}:5310`, `${host.setting}`)
    }
    const members = Object.keys(services).filter((name) => Object.hasOwn(services[name].networks ?? {}, 'runners'))
    assert.deepEqual(members.sort(), ['application-package-host', 'package-host-dotnet', 'package-host-node', 'package-host-python', 'publisher', 'worker'])
    assert.ok(Object.hasOwn(services.worker.networks, 'default'), 'the worker left the default network')
    // The publisher keeps the default network for PostgreSQL and the identity provider.
    assert.deepEqual(Object.keys(services.publisher.networks).sort(), ['default', 'runners'])
  })
})

describe("NexKit's engine", () => {
  // See docs/reference/installation-on-premises.md#on-premises and D171. The image starts `nexkit-engine serve` itself.
  test('runs the listed pinned image with no setting, secret, port or volume, and is only on the internal network engine that the servers and the agent host share', () => {
    const config = render()
    const { services } = config
    const engine = services.engine
    assert.equal(engine.image, listedImage(root, 'ghcr.io/phuongnse/nexkit-engine'))
    assert.equal(engine.read_only, true)
    assert.ok(engine.tmpfs.includes('/tmp'), 'no /tmp tmpfs')
    assert.deepEqual(engine.cap_drop, ['ALL'])
    assert.deepEqual(Object.keys(engine.environment ?? {}), [])
    assert.deepEqual(engine.secrets ?? [], [])
    assert.deepEqual(engine.ports ?? [], [])
    assert.deepEqual(engine.volumes ?? [], [])
    assert.equal(engine.depends_on, undefined)
    assert.equal(services.agent.depends_on, undefined)

    assert.equal(config.networks.engine.internal, true)
    assert.deepEqual(Object.keys(engine.networks), ['engine'])
    const members = Object.keys(services).filter((name) => Object.hasOwn(services[name].networks ?? {}, 'engine'))
    assert.deepEqual(members.sort(), ['agent', 'engine', 'server', 'server-2'])
    // The agent host and the servers keep the default network for PostgreSQL. The servers keep their alias on it.
    assert.deepEqual(Object.keys(services.agent.networks).sort(), ['default', 'engine'])
    for (const name of ['server', 'server-2']) {
      assert.deepEqual(Object.keys(services[name].networks).sort(), ['default', 'engine'])
      assert.deepEqual(services[name].networks.default.aliases, ['servers'])
    }
  })

  test('is not one of the images that AXIS_VERSION and AXIS_IMAGE_PREFIX name', () => {
    const env = { ...process.env, AXIS_VERSION: 'x', AXIS_IMAGE_PREFIX: 'registry.example.com/axis/', AXIS_IDENTITY_HOST: identityHost }
    for (const name of Object.keys(env)) if (name.startsWith('COMPOSE_')) delete env[name]
    const result = spawnSync('docker', ['compose', '-f', composeFile, 'config', '--format', 'json'], { cwd: root, encoding: 'utf8', env })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).services.engine.image, listedImage(root, 'ghcr.io/phuongnse/nexkit-engine'))
  })
})

describe('the Studio folder', () => {
  test('only the servers and the publisher mount the Studio folder, read-write, and Studio is off without shell values', () => {
    const { services } = render()
    const sources = []
    for (const name of ['server', 'server-2', 'publisher']) {
      const mounts = services[name].volumes.filter((volume) => volume.target === '/studio')
      assert.equal(mounts.length, 1, `${name} mounts /studio ${mounts.length} times`)
      assert.equal(mounts[0].type, 'bind')
      assert.notEqual(mounts[0].read_only, true, `${name} mounts /studio read-only`)
      sources.push(mounts[0].source)
      const keys = name === 'publisher' ? ['Studio__Folders__0'] : ['Studio__Folders__0', 'Studio__AuthorRole', 'Studio__PublisherRole']
      for (const key of keys) {
        const value = services[name].environment[key]
        assert.ok(value === null || value === undefined || value === '', `${name} sets ${key}`)
      }
    }
    assert.equal(new Set(sources).size, 1, 'the servers and the publisher mount one folder')
    assert.equal(sources[0], join(root, 'deploy/compose/studio'))
    // The roles decide what a signed-in user may do, and the publisher serves no users.
    assert.equal(services.publisher.environment.Studio__AuthorRole, undefined)
    assert.equal(services.publisher.environment.Studio__PublisherRole, undefined)
    for (const name of ['worker', 'agent', 'admin', 'proxy', 'identity']) {
      assert.equal(
        (services[name].volumes ?? []).some((volume) => volume.target === '/studio'),
        false,
        `${name} mounts /studio`,
      )
    }
  })
})

describe('the on-premises installation', () => {
  const project = `axis-onprem-${process.pid}`
  let version
  let folder
  let env
  let serverPort
  let workerPort
  let agentPort
  let httpsPort
  let server2Port
  let purchasingPort
  let built
  let extensions
  let trivyCache
  let overrideFile
  let caCertificate
  let adminClientSecret
  const realmPassword = password()

  const docker = (args, options = {}) => spawnSync('docker', args, { cwd: root, encoding: 'utf8', ...options })

  const composeArgs = (args) => ['compose', '-p', project, '-f', composeFile, '-f', scenariosFile, '-f', overrideFile, ...args]

  const compose = (args, options = {}) =>
    spawnSync('docker', composeArgs(args), {
      cwd: root,
      env,
      encoding: 'utf8',
      ...options,
    })

  const run = (args, options) => {
    const result = compose(args, options)
    assert.equal(result.status, 0, `docker compose ${args.join(' ')}\n${result.stdout}${result.stderr}`)
    return result.stdout.trim()
  }

  // up: starts services on ports picked right before the start, and on new ports when Docker finds one taken.
  const up = async (services, pick) => {
    const result = await startOnFreePorts({ pick, start: () => compose(['up', '-d', ...services]) })
    assert.equal(result.status, 0, `docker compose up -d ${services.join(' ')}\n${result.stdout}${result.stderr}`)
  }

  const dumpLogs = () => {
    for (const service of ['server', 'server-2', 'proxy', 'identity', 'worker', 'agent', 'engine', 'package-host-dotnet', 'package-host-node', 'package-host-python', applicationPackageHost, 'publisher', 'purchasing']) {
      console.log(`--- docker compose logs ${service}`)
      console.log(compose(['--profile', 'application-packages', 'logs', '--no-color', service]).stdout)
    }
  }

  // keepIdentityLog: writes the identity provider's log to the results folder, which the smoke check uploads as evidence, so a
  // failed sign-in keeps Keycloak's own reason for refusing a code. The folder is AXIS_TEST_RESULTS_DIR, as scripts/lib/test-results.sh
  // uses it, or artifacts/test-results.
  const keepIdentityLog = () => {
    const resultsDir = process.env.AXIS_TEST_RESULTS_DIR || join(root, 'artifacts/test-results')
    mkdirSync(resultsDir, { recursive: true })
    // A log that docker cannot print is an empty file, so this never hides the failure that the caller rethrows.
    writeFileSync(join(resultsDir, 'onprem-identity.log'), compose(['logs', '--no-color', 'identity']).stdout ?? '')
  }

  // writeFile: readable by the non-root user in the containers, written with no trailing newline.
  const writeFile = (path, content) => {
    writeFileSync(path, content)
    chmodSync(path, 0o644)
  }

  const openssl = (...args) => {
    const result = spawnSync('openssl', args, { cwd: folder, encoding: 'utf8' })
    assert.equal(result.status, 0, `openssl ${args.join(' ')}\n${result.stdout}${result.stderr}`)
  }

  // request: sends a request to the server or the worker with a Host header, which fetch cannot set.
  const request = (port, host, path, headers = {}, { method = 'GET', body } = {}) =>
    new Promise((resolve) => {
      const sent = body === undefined ? headers : { ...headers, 'content-length': String(Buffer.byteLength(body)) }
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host, ...sent } }, (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }),
        )
      })
      req.setTimeout(10000, () => req.destroy())
      req.on('error', () => resolve({ status: 0, headers: {}, body: '' }))
      req.end(body)
    })

  // tlsRequest: sends a request over HTTPS to a port on this machine. It sets the Host header and the name
  // the certificate is checked against, which is the host unless `servername` says otherwise, and trusts only
  // the test certificate authority.
  const tlsRequest = (port, host, path, { method = 'GET', headers = {}, body, servername = host.split(':')[0] } = {}) =>
    new Promise((resolve) => {
      const req = https.request(
        { host: '127.0.0.1', port, path, method, servername, ca: caCertificate, headers: { host, ...headers } },
        (response) => {
          const chunks = []
          response.on('data', (chunk) => chunks.push(chunk))
          response.on('end', () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              setCookie: response.headers['set-cookie'] ?? [],
              body: Buffer.concat(chunks).toString(),
            }),
          )
        },
      )
      req.setTimeout(10000, () => req.destroy())
      req.on('error', () => resolve({ status: 0, headers: {}, setCookie: [], body: '' }))
      req.end(body)
    })

  // serverRequest: sends a request to a server replica's own port over HTTPS. The servers' certificate is for
  // the name servers, whatever the Host header says.
  const serverRequest = (port, host, path, headers = {}, { method = 'GET', body } = {}) =>
    tlsRequest(port, host, path, { method, headers, body, servername: 'servers' })

  const server = (host, path) => serverRequest(serverPort, host, path)

  // handshake: opens a TLS connection to the proxy with the given options and reports the protocol and cipher it
  // negotiated, or the error that refused it.
  const handshake = (options) =>
    new Promise((resolve) => {
      const socket = tlsConnect({ host: '127.0.0.1', port: httpsPort, servername: hosts.one, ca: caCertificate, ...options })
      socket.setTimeout(10000, () => {
        socket.destroy()
        resolve({ error: new Error('timeout') })
      })
      socket.on('secureConnect', () => {
        resolve({ protocol: socket.getProtocol(), cipher: socket.getCipher().name })
        socket.end()
      })
      socket.on('error', (error) => resolve({ error }))
    })

  const viaProxy = (path, jar, headers = {}) =>
    tlsRequest(httpsPort, hosts.one, path, { headers: { ...cookieHeader(jar), ...headers } })

  // keycloak: sends a request through the proxy to the identity provider for a URL on the identity host's origin,
  // which only the containers can resolve. It reaches the proxy on its published port.
  const keycloak = (url, jar, { method = 'GET', form } = {}) => {
    const target = new URL(url)
    assert.equal(target.origin, `https://${identityHost}`, `unexpected identity provider address ${url}`)
    const body = form ? new URLSearchParams(form).toString() : undefined
    const headers = { ...cookieHeader(jar) }
    if (body !== undefined) {
      headers['content-type'] = 'application/x-www-form-urlencoded'
      headers['content-length'] = String(Buffer.byteLength(body))
    }
    return tlsRequest(httpsPort, target.host, `${target.pathname}${target.search}`, { method, headers, body })
  }

  // keycloakAdmin: sends a JSON request to the admin API of the identity provider through the proxy as the admin client.
  const keycloakAdmin = (method, path, token, body) => {
    const json = body === undefined ? undefined : JSON.stringify(body)
    const headers = { authorization: `Bearer ${token}` }
    if (json !== undefined) {
      headers['content-type'] = 'application/json'
      headers['content-length'] = String(Buffer.byteLength(json))
    }
    return tlsRequest(httpsPort, identityHost, path, { method, headers, body: json })
  }

  // realmAdmin: signs the admin client in to the identity provider's master realm, and returns the admin call that checks each answer's
  // status against the statuses it is given. A token lives for a minute, so each caller asks for its own.
  const realmAdmin = async () => {
    const tokenResponse = await keycloak(`https://${identityHost}/realms/master/protocol/openid-connect/token`, new Map(), {
      method: 'POST',
      form: { grant_type: 'client_credentials', client_id: 'axis-admin', client_secret: adminClientSecret },
    })
    assert.equal(tokenResponse.status, 200, `the admin token: ${tokenResponse.body}`)
    const adminToken = JSON.parse(tokenResponse.body).access_token
    return async (method, path, body, ...statuses) => {
      const response = await keycloakAdmin(method, path, adminToken, body)
      assert.ok(statuses.includes(response.status), `${method} ${path} answered ${response.status}: ${response.body}`)
      return response
    }
  }

  // hostAddressIn: this machine's IPv4 address inside a subnet such as 172.31.250.0/24, which is the address of the Compose network's
  // bridge here. Containers reach this machine there, and the stand-in model listens on it alone. Undefined when none matches.
  const hostAddressIn = (subnet) => {
    const [base, bits] = subnet.split('/')
    const toNumber = (address) => address.split('.').reduce((value, part) => value * 256 + Number(part), 0)
    const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0
    return Object.values(networkInterfaces())
      .flat()
      .find((entry) => entry?.family === 'IPv4' && ((toNumber(entry.address) & mask) >>> 0) === ((toNumber(base) & mask) >>> 0))?.address
  }

  // signInViaProxy: signs a user of tenant one's realm in through the proxy over HTTPS and returns the cookie jar
  // with the sign-in and callback responses. The steps are those of scripts/lib/keycloak-sign-in.mjs. The identity provider
  // refuses a one-time code that its user has used, and a code holds for a 30-second window, so a user who signs in again
  // waits for a window after that of the last sign-in.
  const codeWindows = new Map()
  const codeWindow = () => Math.floor(Date.now() / 30000)
  const signInViaProxy = async (username, userPassword, extraHeaders = {}, returnUrl = '/leave') => {
    while (codeWindows.get(username) >= codeWindow()) await sleep(500)
    const result = await signIn({
      app: viaProxy,
      identity: keycloak,
      realm: 'one',
      callbackOrigin: `https://${hosts.one}`,
      returnUrl,
      username,
      password: userPassword,
      secret: developmentSecret(username),
      startHeaders: extraHeaders,
    })
    codeWindows.set(username, codeWindow())
    return result
  }

  // waitFor: polls until the status is the expected one and returns the last response.
  const waitFor = async (get, status, seconds) => {
    let response
    for (let i = 0; i < seconds; i++) {
      if (i > 0) await sleep(1000)
      response = await get()
      if (response.status === status) break
    }
    return response
  }

  const admin = (args, { env: extraEnv = {}, input } = {}) =>
    compose(['run', '--rm', '--no-TTY', 'admin', ...args], { env: { ...env, ...extraEnv }, input })

  // psql: runs SQL in tenant `id`'s database as postgres.
  const psql = (id, sql) =>
    compose(['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', `axis_${id}`, '-v', 'ON_ERROR_STOP=1', '-tA'], {
      input: sql,
    })

  // api: sends a request to tenant one's host through the proxy as the user whose cookie jar it gets.
  const api = (jar, method, path, body, headers = {}) => {
    const json = body === undefined ? undefined : JSON.stringify(body)
    const sent = { ...cookieHeader(jar), 'x-axis-csrf': '1', ...headers }
    if (json !== undefined) {
      sent['content-type'] = 'application/json'
      sent['content-length'] = String(Buffer.byteLength(json))
    }
    return tlsRequest(httpsPort, hosts.one, path, { method, headers: sent, body: json })
  }

  // inspect: the `docker inspect` record of a container or an image.
  const inspect = (target) => {
    const result = docker(['inspect', target])
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)[0]
  }

  // addressOf: a service's address on the example's default network.
  const addressOf = (service) => {
    const id = run(['ps', '-q', service])
    const address = inspect(id).NetworkSettings.Networks[`${project}_default`]?.IPAddress
    assert.ok(address, `${service} has no address on the default network`)
    return address
  }

  before(
    async () => {
      folder = mkdtempSync(join(tmpdir(), 'axis-onprem-'))
      chmodSync(folder, 0o755)

      // The identity provider mounts the Axis theme from artifacts/keycloak-theme, so it is built first.
      const theme = spawnSync('npm', ['run', 'build:keycloak-theme', '--prefix', 'web'], { cwd: root, encoding: 'utf8' })
      assert.equal(theme.status, 0, `npm run build:keycloak-theme\n${theme.stdout}${theme.stderr}`)

      // The identity provider also mounts Axis's Keycloak provider from artifacts/keycloak-providers, built from source.
      const provider = spawnSync('bash', ['scripts/lib/build-keycloak-provider.sh'], { cwd: root, encoding: 'utf8' })
      assert.equal(provider.status, 0, `bash scripts/lib/build-keycloak-provider.sh\n${provider.stdout}${provider.stderr}`)

      // Step 1, the images. scripts/smoke.sh built the eight targets with the version that compose.yaml requires.
      version = smokeImages(targets)

      // The sample packages that the purchase request sample declares, built with the `build` command of the
      // axis-package-host image, as an operator does, into the folder that AXIS_EXTENSIONS_DIR names. Every service that mounts
      // /extensions reads it at its start, so the builds finish before the first `up`. See
      // docs/reference/extension-packages.md#building-a-package.
      built = writable(join(folder, 'built'))
      extensions = writable(join(built, 'extensions'))
      trivyCache = writable(join(built, 'trivy-cache'))
      await downloadTrivyDatabase({ image: `axis-package-host:${version}`, cache: trivyCache })

      const referencesProject = 'samples/packages/PaymentReferences/PaymentReferences.csproj'
      const compiled = spawnSync('dotnet', ['build', referencesProject, '-c', 'Release'], { cwd: root, encoding: 'utf8' })
      assert.equal(compiled.status, 0, `dotnet build ${referencesProject}\n${compiled.stdout}${compiled.stderr}`)
      const referencesSource = join(folder, 'sources', 'payment-references')
      copyReadable(join(root, 'samples/packages/PaymentReferences/bin/Release/net10.0'), referencesSource)
      const references = buildPackage({ image: `axis-package-host:${version}`, source: referencesSource, extensions, cache: trivyCache })
      assert.match(references, /Built payment-references 1\.0\.0 in payment-references\/1\.0\.0\//)

      const termsSource = join(folder, 'sources', 'payment-terms')
      copyReadable(join(root, 'samples/packages/payment-terms'), termsSource, (name) => name === 'node_modules')
      const terms = buildPackage({ image: `axis-package-host:${version}`, source: termsSource, extensions, cache: trivyCache })
      assert.match(terms, /Built payment-terms 1\.0\.0 in payment-terms\/1\.0\.0\//)

      // The C# test package, whose `probe` operation the package probe fixture calls.
      const testProject = 'tests/packages/TestPackage.V1/TestPackage.V1.csproj'
      const testCompiled = spawnSync('dotnet', ['build', testProject, '-c', 'Release'], { cwd: root, encoding: 'utf8' })
      assert.equal(testCompiled.status, 0, `dotnet build ${testProject}\n${testCompiled.stdout}${testCompiled.stderr}`)
      const testSource = join(folder, 'sources', 'test-package')
      copyReadable(join(root, 'tests/packages/TestPackage.V1/bin/Release/net10.0'), testSource)
      const testPackage = buildPackage({ image: `axis-package-host:${version}`, source: testSource, extensions, cache: trivyCache })
      assert.match(testPackage, /Built test-package 1\.0\.0 in test-package\/1\.0\.0\//)
      for (const file of [
        'payment-references/1.0.0/axis-package.json',
        'payment-terms/1.0.0/axis-package.json',
        'payment-terms/1.0.0/node_modules/dayjs/package.json',
        'test-package/1.0.0/axis-package.json',
      ]) {
        assert.ok(existsSync(join(extensions, file)), `${file} was not written to the extensions folder`)
      }

      // Step 2, the secret files. The folder and the files are readable by UID 1654.
      const secrets = join(folder, 'secrets')
      mkdirSync(secrets)
      chmodSync(secrets, 0o755)
      const passwords = { schema: password(), platform: password(), admin: password(), scenario: password(), postgres: password(), identity: password(), reader: password() }
      const trust = verifyFull('/run/test-ca/ca.crt')
      const connection = (user, pass) =>
        `Host=postgres;Port=5432;Database=axis_platform;Username=${user};Password=${pass}${trust}`
      writeFile(join(secrets, 'ConnectionStrings__PlatformSchema'), connection('axis_platform_schema', passwords.schema))
      writeFile(join(secrets, 'ConnectionStrings__Platform'), connection('axis_platform', passwords.platform))
      writeFile(
        join(secrets, 'Admin__ConnectionString'),
        `Host=postgres;Port=5432;Database=postgres;Username=axis_admin;Password=${passwords.admin}${trust}`,
      )
      // The scenario role owns no database, so its connection string names the postgres database.
      writeFile(
        join(secrets, 'Scenarios__ServerConnectionString'),
        `Host=postgres;Port=5432;Database=postgres;Username=axis_scenario;Password=${passwords.scenario}${trust}`,
      )
      // The installation key is wrapped with `platform key wrap` in the admin image, as the doc says, so the hosts, which refuse a plain key,
      // start with the key file and the wrapped key.
      const installationKey = randomBytes(32).toString('base64')
      writeKeyFile(join(secrets, keyFile))
      const wrapped = wrapKey({ image: `axis-admin:${version}`, keyFile: join(secrets, keyFile), key: installationKey })
      assert.notEqual(wrapped, installationKey, 'the installation key is not wrapped')
      assert.notEqual(Buffer.from(wrapped, 'base64').length, 32, 'the wrapped key is as long as a plain key')
      writeFile(join(secrets, 'Platform__SecretKey'), wrapped)
      adminClientSecret = password()
      writeFile(join(secrets, 'IdentityProvider__AdminClientSecret'), adminClientSecret)
      // The identity provider's own database, with the same trust as every other connection.
      writeFile(join(secrets, 'KC_DB_URL'), 'jdbc:postgresql://postgres:5432/axis_identity?sslmode=verify-full&sslrootcert=/db-ca/root.crt')
      writeFile(join(secrets, 'KC_DB_USERNAME'), 'axis_identity')
      writeFile(join(secrets, 'KC_DB_PASSWORD'), passwords.identity)
      // The read-only role of the identity provider's database, which `tenant backup` reads to write realm.json.
      writeFile(
        join(secrets, 'IdentityProvider__DatabaseConnectionString'),
        `Host=postgres;Port=5432;Database=axis_identity;Username=axis_identity_reader;Password=${passwords.reader}${trust}`,
      )

      // Step 3, the database roles. This is the SQL of docs/reference/installation-on-premises.md#database-roles.
      const initSql = join(folder, 'init-roles.sql')
      writeFile(
        initSql,
        [
          `CREATE ROLE axis_platform_schema LOGIN PASSWORD '${passwords.schema}';`,
          `CREATE ROLE axis_platform LOGIN PASSWORD '${passwords.platform}';`,
          `CREATE ROLE axis_admin LOGIN PASSWORD '${passwords.admin}' CREATEDB CREATEROLE;`,
          `CREATE ROLE axis_scenario LOGIN PASSWORD '${passwords.scenario}' CREATEDB;`,
          'CREATE DATABASE axis_platform OWNER axis_platform_schema;',
          `CREATE ROLE axis_identity LOGIN PASSWORD '${passwords.identity}';`,
          'CREATE DATABASE axis_identity OWNER axis_identity;',
          `CREATE ROLE axis_identity_reader LOGIN PASSWORD '${passwords.reader}';`,
          '',
        ].join('\n'),
      )

      // Step 4, the certificates: a certificate authority, a certificate of the identity provider for the name identity,
      // a certificate of PostgreSQL for the name postgres and a certificate of the proxy for the two tenant hosts and
      // the identity host.
      const certs = join(folder, 'certs')
      mkdirSync(certs)
      chmodSync(certs, 0o755)
      const at = (name) => join('certs', name)
      openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Axis onprem test CA', '-keyout', at('ca.key'), '-out', at('ca.crt'), '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
      for (const name of readdirSync(certs)) chmodSync(join(certs, name), 0o644)
      caCertificate = readFileSync(join(certs, 'ca.crt'))
      const { serverDir } = issuePostgresCertificate({
        folder,
        openssl,
        name: 'postgres',
        ca: { certificate: join(certs, 'ca.crt'), key: join(certs, 'ca.key') },
      })

      // The identity provider's folder holds tls.crt and tls.key for the name identity, which is what AXIS_IDENTITY_TLS_DIR names.
      const identityTls = join(folder, 'identity-tls')
      mkdirSync(identityTls)
      chmodSync(identityTls, 0o755)
      writeFile(join(folder, 'identity.ext'), 'subjectAltName=DNS:identity\nbasicConstraints=CA:FALSE\n')
      openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=identity', '-keyout', join('identity-tls', 'tls.key'), '-out', join('certs', 'identity.csr'))
      openssl('x509', '-req', '-in', join('certs', 'identity.csr'), '-CA', at('ca.crt'), '-CAkey', at('ca.key'), '-CAcreateserial', '-days', '2', '-extfile', 'identity.ext', '-out', join('identity-tls', 'tls.crt'))
      for (const name of readdirSync(identityTls)) chmodSync(join(identityTls, name), 0o644)

      // The identity provider's database authority, which is what AXIS_IDENTITY_DB_CA_DIR names. KC_DB_URL points at root.crt in it.
      const identityDbCa = join(folder, 'db-ca')
      mkdirSync(identityDbCa)
      chmodSync(identityDbCa, 0o755)
      writeFileSync(join(identityDbCa, 'root.crt'), readFileSync(join(certs, 'ca.crt')))
      chmodSync(join(identityDbCa, 'root.crt'), 0o644)

      // The proxy's folder holds tls.crt and tls.key, which is what AXIS_TLS_DIR names.
      const tls = join(folder, 'tls')
      mkdirSync(tls)
      chmodSync(tls, 0o755)
      writeFile(join(folder, 'proxy.ext'), `subjectAltName=DNS:${hosts.one},DNS:${hosts.two},DNS:${identityHost}\nbasicConstraints=CA:FALSE\n`)
      openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${hosts.one}`, '-keyout', join('tls', 'tls.key'), '-out', join('certs', 'proxy.csr'))
      openssl('x509', '-req', '-in', join('certs', 'proxy.csr'), '-CA', at('ca.crt'), '-CAkey', at('ca.key'), '-CAcreateserial', '-days', '2', '-extfile', 'proxy.ext', '-out', join('tls', 'tls.crt'))
      for (const name of readdirSync(tls)) chmodSync(join(tls, name), 0o644)

      // The servers' folder holds tls.crt and tls.key for the name servers, which is what AXIS_SERVER_TLS_DIR names.
      // The proxy's folder also holds the authority certificate that is the only one it trusts for the servers.
      const serverTls = join(folder, 'server-tls')
      mkdirSync(serverTls)
      chmodSync(serverTls, 0o755)
      writeFile(join(folder, 'server.ext'), 'subjectAltName=DNS:servers\nbasicConstraints=CA:FALSE\n')
      openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=servers', '-keyout', join('server-tls', 'tls.key'), '-out', join('certs', 'server.csr'))
      openssl('x509', '-req', '-in', join('certs', 'server.csr'), '-CA', at('ca.crt'), '-CAkey', at('ca.key'), '-CAcreateserial', '-days', '2', '-extfile', 'server.ext', '-out', join('server-tls', 'tls.crt'))
      for (const name of readdirSync(serverTls)) chmodSync(join(serverTls, name), 0o644)
      cpSync(join(certs, 'ca.crt'), join(tls, 'server-ca.crt'))
      chmodSync(join(tls, 'server-ca.crt'), 0o644)

      // The purchasing system stub's folder holds tls.crt and tls.key for the name purchasing. The stub serves https only.
      const purchasingTls = join(folder, 'purchasing-tls')
      mkdirSync(purchasingTls)
      chmodSync(purchasingTls, 0o755)
      writeFile(join(folder, 'purchasing.ext'), 'subjectAltName=DNS:purchasing\nbasicConstraints=CA:FALSE\n')
      openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=purchasing', '-keyout', join('purchasing-tls', 'tls.key'), '-out', join('certs', 'purchasing.csr'))
      openssl('x509', '-req', '-in', join('certs', 'purchasing.csr'), '-CA', at('ca.crt'), '-CAkey', at('ca.key'), '-CAcreateserial', '-days', '2', '-extfile', 'purchasing.ext', '-out', join('purchasing-tls', 'tls.crt'))
      for (const name of readdirSync(purchasingTls)) chmodSync(join(purchasingTls, name), 0o644)

      // A copy of the development realm that also accepts the https addresses of the two tenants.
      const realm = join(folder, 'realm')
      mkdirSync(realm)
      chmodSync(realm, 0o755)
      const realmJson = JSON.parse(readFileSync(join(root, 'samples/keycloak/axis-realm.json'), 'utf8'))
      const client = realmJson.clients.find((candidate) => candidate.clientId === 'axis')
      assert.ok(client, 'the development realm has no axis client')
      const origins = Object.values(hosts).map((host) => `https://${host}/*`)
      // The copy's users lose their ids, because the ids of users are global in the identity provider and tenant one's realm
      // needs the id manager-2 for the head of the Operations department.
      for (const user of realmJson.users) delete user.id
      client.redirectUris.push(...origins)
      client.attributes['post.logout.redirect.uris'] += `##${origins.join('##')}`
      writeFile(join(realm, 'axis-realm.json'), JSON.stringify(realmJson))

      // A copy of the leave request sample that the servers may write: UID 1654 is not the owner, so the
      // folders are 0777 and the files 0666.
      const studio = join(folder, 'studio')
      cpSync(join(root, 'samples/apps/leave-requests'), join(studio, 'leave-requests'), { recursive: true })
      // The fixture whose Python package the author publishes through Studio, see docs/testing.md#smoke-test-fixtures. The copy leaves out
      // packages/check-digits: the authoring request writes that package, and the author's accept puts it into this folder.
      const fixture = join(root, 'tests/smoke/application-package-app')
      const leftOut = join(fixture, 'packages', 'check-digits')
      cpSync(fixture, join(studio, 'application-package-app'), { recursive: true, filter: (source) => source !== leftOut && !source.startsWith(leftOut + sep) })
      // Drafts and revisions live in a git repository for each folder, see docs/reference/revisions-and-drafts.md#the-repository.
      // The host makes the folder, so it is 0777 and the servers and the publisher, UID 1654, can write in it.
      mkdirSync(join(studio, '.revisions'))
      openToAll(studio)

      serverPort = await freePort()
      workerPort = await freePort()
      agentPort = await freePort()
      httpsPort = await freePort()
      server2Port = await freePort()
      purchasingPort = await freePort()

      const rendered = render()

      // The override file. JSON is valid YAML, so the test writes it as JSON.
      const refresh = { Tenancy__RefreshInterval: '00:00:02' }
      // The servers serve the second Studio folder and tenant one's administrator, who turns application packages on.
      const serverOverride = {
        environment: {
          ...refresh,
          SSL_CERT_FILE: '/run/test-ca/ca.crt',
          Studio__Folders__1: '/studio/application-package-app',
          Studio__DeveloperRole: 'developer',
          Studio__RevisionsPath: '/studio/.revisions',
          Users__AdministratorRole: 'tenant-administrator',
        },
        volumes: [`${certs}:/run/test-ca:ro`],
      }
      // Every host reads the authority certificate that its connection strings name.
      const trustOverride = { volumes: [`${certs}:/run/test-ca:ro`] }
      overrideFile = join(folder, 'override.json')
      writeFile(
        overrideFile,
        JSON.stringify({
          services: {
            postgres: {
              image: listedImage(root, 'postgres'),
              environment: { POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: passwords.postgres },
              entrypoint: ['sh', '-c', postgresTlsScript],
              volumes: [
                `${initSql}:/docker-entrypoint-initdb.d/init-roles.sql:ro`,
                `${serverDir}:${serverCertificateMount}:ro`,
              ],
            },
            // The example's identity provider also imports the development realm.
            identity: {
              command: [...rendered.services.identity.command, '--import-realm'],
              volumes: [`${realm}:/opt/keycloak/data/import:ro`],
            },
            server: serverOverride,
            'server-2': serverOverride,
            // Compose interpolates Extensions__ApplicationPackages, so the test turns it on after the application package host runs.
            worker: {
              environment: { ...refresh, SSL_CERT_FILE: '/run/test-ca/ca.crt', Extensions__ApplicationPackages: '${AXIS_TEST_APPLICATION_PACKAGES:-false}' },
              ...trustOverride,
            },
            // The purchasing system stub of the sample, from the purchasing stage of the Dockerfile, serves https only.
            purchasing: {
              build: { context: root, target: 'purchasing' },
              environment: {
                Kestrel__Endpoints__Https__Url: 'https://+:8443',
                Kestrel__Endpoints__Https__Certificate__Path: '/purchasing-tls/tls.crt',
                Kestrel__Endpoints__Https__Certificate__KeyPath: '/purchasing-tls/tls.key',
              },
              volumes: [`${purchasingTls}:/purchasing-tls:ro`],
              ports: ['127.0.0.1:${AXIS_PURCHASING_PORT}:8443'],
            },
            // The publisher builds an application's package in application-package-host, so the test turns Extensions__ApplicationPackages on
            // before the journey of the application package, as it does on the worker.
            publisher: {
              environment: {
                ...refresh,
                SSL_CERT_FILE: '/run/test-ca/ca.crt',
                Studio__Folders__1: '/studio/application-package-app',
                Studio__RevisionsPath: '/studio/.revisions',
                Extensions__ApplicationPackages: '${AXIS_TEST_APPLICATION_PACKAGES:-false}',
              },
              ...trustOverride,
            },
            // The build's scan reads Trivy's vulnerability database, which the sandbox has no network to download. The test mounts the
            // database that it downloaded for its own builds, a folder that UID 1654 can write.
            [applicationPackageHost]: {
              environment: { TRIVY_CACHE_DIR: '/trivy-cache', TRIVY_SKIP_DB_UPDATE: 'true' },
              volumes: [`${trivyCache}:/trivy-cache`],
            },
            // The agent host stays idle until the second test sets the binding. It trusts the test authority, which its connection string
            // also names, and reaches the tenant's host at the proxy.
            agent: {
              environment: {
                ...refresh,
                SSL_CERT_FILE: '/run/test-ca/ca.crt',
                Ai__DefaultBinding: '${AXIS_TEST_AI_BINDING:-}',
                Ai__Bindings__standin__Kind: 'anthropic',
                Ai__Bindings__standin__Model: 'standin',
                Ai__Bindings__standin__Endpoint: '${AXIS_TEST_STANDIN_URL:-}',
              },
              volumes: [`${certs}:/run/test-ca:ro`],
              extra_hosts: [`${hosts.one}:${'${AXIS_PROXY_ADDRESS:-172.31.250.10}'}`],
            },
            admin: {
              environment: { SSL_CERT_FILE: '/run/test-ca/ca.crt' },
              volumes: [`${certs}:/run/test-ca:ro`, `${join(root, 'tests/smoke/package-probe-app')}:/fixtures/package-probe-app:ro`],
            },
          },
        }),
      )

      env = {
        ...process.env,
        AXIS_VERSION: version,
        AXIS_SECRETS_DIR: secrets,
        AXIS_MODULES_DIR: join(root, 'artifacts/modules'),
        AXIS_EXTENSIONS_DIR: extensions,
        AXIS_APPS_DIR: join(root, 'samples/apps'),
        AXIS_SERVER_PORT: String(serverPort),
        AXIS_SERVER_2_PORT: String(server2Port),
        AXIS_PURCHASING_PORT: String(purchasingPort),
        AXIS_HTTPS_PORT: String(httpsPort),
        AXIS_TLS_DIR: tls,
        AXIS_IDENTITY_HOST: identityHost,
        AXIS_IDENTITY_TLS_DIR: identityTls,
        AXIS_IDENTITY_DB_CA_DIR: identityDbCa,
        AXIS_IDENTITY_THEME_DIR: join(root, 'artifacts/keycloak-theme'),
        AXIS_IDENTITY_PROVIDERS_DIR: join(root, 'artifacts/keycloak-providers'),
        AXIS_SERVER_TLS_DIR: serverTls,
        AXIS_WORKER_HEALTH_PORT: String(workerPort),
        AXIS_AGENT_HEALTH_PORT: String(agentPort),
        AXIS_STUDIO_DIR: studio,
        Studio__Folders__0: '/studio/leave-requests',
        Studio__AuthorRole: 'author',
        Studio__PublisherRole: 'publisher',
        // The servers only check that the setting has a value. The agent host's own override sets the binding.
        Ai__DefaultBinding: 'standin',
      }
      delete env.AXIS_OIDC_CLIENT_SECRET
      assert.ok(statSync(env.AXIS_MODULES_DIR).isDirectory(), 'run scripts/smoke.sh, which installs the sample modules: artifacts/modules is missing')
    },
    { timeout },
  )

  after(() => {
    compose(['down', '-v', '--remove-orphans'], { stdio: 'ignore', env: { ...env, COMPOSE_PROFILES: allProfiles.join(',') } })
    // The built packages and Trivy's database belong to UID 1654, which the host user cannot delete, so the image's own
    // shell deletes them first.
    if (built) removeAsImageUser(`axis-package-host:${version}`, built)
    // The servers write the revisions' repositories as UID 1654, so the image's own shell empties them first.
    if (folder) removeAsImageUser(`axis-package-host:${version}`, join(folder, 'studio', '.revisions'))
    // The accept writes the package's files into the Studio folder as UID 1654, so the image's own shell empties that folder first.
    if (folder) removeAsImageUser(`axis-package-host:${version}`, join(folder, 'studio', 'application-package-app', 'packages'))
    if (folder) rmSync(folder, { recursive: true, force: true })
  })

  test('the guide installs two tenants and serves them', { timeout }, async () => {
    try {
      // The database server runs outside the example. The identity provider and the proxy that serves it are the
      // example's own, and start with `up` like the rest.
      run(['up', '-d', 'postgres'])

      // Check over TCP: the initialization server listens only on the Unix socket, so the check
      // succeeds only after the init script has run.
      let ready = false
      for (let i = 0; i < 60 && !ready; i++) {
        if (i > 0) await sleep(1000)
        ready = compose(['exec', '-T', 'postgres', 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0
      }
      assert.ok(ready, `PostgreSQL was not ready after 60 seconds\n${compose(['logs', 'postgres']).stdout}`)

      // Start the identity provider and the proxy, and wait until the development realm answers through the proxy on
      // the identity host. The first start builds Keycloak and imports the realm.
      await up(['identity', 'proxy'], async () => {
        httpsPort = await freePort()
        env.AXIS_HTTPS_PORT = String(httpsPort)
      })
      const discovery = await waitFor(() => tlsRequest(httpsPort, identityHost, '/realms/axis/.well-known/openid-configuration'), 200, 240)
      assert.equal(discovery.status, 200, `the identity provider did not serve the axis realm\n${compose(['logs', 'identity']).stdout}`)
      assert.equal(JSON.parse(discovery.body).issuer, identityAuthority)

      // The sign-in page of a realm shows the Axis theme, and the theme's script answers through the proxy.
      const page = await tlsRequest(httpsPort, identityHost, '/realms/axis/protocol/openid-connect/auth?client_id=axis&response_type=code&scope=openid&redirect_uri=' + encodeURIComponent(`https://${hosts.one}/api/auth/callback`))
      assert.equal(page.status, 200, `the sign-in page: ${page.body}`)
      assert.match(page.body, /id="axis-sign-in-context"/)
      const stylesheet = page.body.match(/href="([^"]+axis-sign-in\.css)"/)
      assert.ok(stylesheet, 'the sign-in page links no Axis theme stylesheet')
      assert.equal((await tlsRequest(httpsPort, identityHost, stylesheet[1])).status, 200, 'the theme stylesheet did not answer 200')

      // The guide: step 2, migrate. It runs before the first server start and does nothing then.
      const migrate = admin(['migrate'])
      assert.equal(migrate.status, 0, `migrate\n${migrate.stdout}${migrate.stderr}`)

      // Step 3, start the server, the worker, the agent host and the package hosts, and wait until the server is ready.
      await up(['server', 'worker', 'agent', 'package-host-dotnet', 'package-host-node', 'package-host-python'], async () => {
        serverPort = await freePort()
        workerPort = await freePort()
        agentPort = await freePort()
        env.AXIS_SERVER_PORT = String(serverPort)
        env.AXIS_WORKER_HEALTH_PORT = String(workerPort)
        env.AXIS_AGENT_HEALTH_PORT = String(agentPort)
      })
      const ready200 = await waitFor(() => server('localhost', '/health/ready'), 200, 120)
      assert.equal(ready200.status, 200, 'the server never answered /health/ready with 200')

      // The server listens on HTTPS only: a plain HTTP request to its port gets no HTTP response.
      const plain = await request(serverPort, 'localhost', '/health/ready')
      assert.equal(plain.status, 0, `the server answered plain HTTP on its port with ${plain.status}`)

      // The publisher exits until the server has created the platform tables, so it starts now.
      run(['up', '-d', 'publisher'])

      // Step 4, create two tenants. Each gets a realm of its own in the identity provider. The compose file points the
      // admin tool at the identity host, and the admin client secret is a secret file that both sides read.
      for (const [id, host] of Object.entries(hosts)) {
        const create = admin(['tenant', 'create', id, '--host', host])
        assert.equal(create.status, 0, `tenant create ${id}\n${create.stdout}${create.stderr}`)
        assert.match(create.stdout, new RegExp(`^${id} realm ok$`, 'm'))
        assert.match(create.stdout, new RegExp(`^${id} version ok$`, 'm'))
        assert.doesNotMatch(create.stdout + create.stderr, new RegExp(adminClientSecret))
      }

      // A new realm has no accounts, no redirect address and no roles mapper. Add them to realm one through the admin
      // API, as the axis-admin client, so that requester and author can sign in there. The authenticators are the ones
      // of the development users, so the sign-in still computes their codes. This comes before the activation, because the
      // activation copies the redirect addresses and mappers of the axis client to the client of each site.
      const adminCall = await realmAdmin()

      const platformClient = await preparePlatformClient({
        admin: adminCall,
        realm: 'one',
        redirectUris: [`https://${hosts.one}/*`],
        roles: ['employee', 'requester', 'department-manager', 'author', 'publisher', 'developer', 'operator', 'tenant-administrator'],
      })
      for (const [username, roles] of Object.entries({
        requester: ['employee', 'requester'],
        author: ['author', 'publisher', 'developer'],
        operator: ['operator'],
        administrator: ['tenant-administrator'],
      })) {
        await addAccount({
          admin: adminCall,
          realm: 'one',
          client: platformClient,
          username,
          password: realmPassword,
          credential: developmentCredential(username),
          roles,
        })
      }
      // The sample's Operations department has the head user manager-2, and the approval task goes to that user id, which is
      // the `sub` of a session. A new account gets a random id, so manager-2 is added with this one.
      await addAccount({
        admin: adminCall,
        realm: 'one',
        client: platformClient,
        username: 'manager-2',
        id: 'manager-2',
        password: realmPassword,
        credential: developmentCredential('manager-2'),
        roles: ['department-manager'],
      })

      // Step 5, activate the leave request sample for every active tenant.
      const activate = admin(['activate', '/apps/leave-requests'])
      assert.equal(activate.status, 0, `activate\n${activate.stdout}${activate.stderr}`)
      for (const id of Object.keys(hosts)) assert.match(activate.stdout, new RegExp(`^${id} activate ok$`, 'm'))

      // The purchase request sample, on tenant one only: it gets the sample's deployment bindings, every url binding over
      // https, and the activation checks each of them. See docs/reference/integration-resources.md#deployment-bindings.
      const urlBindings = {
        PurchasingSystemUrl: 'https://purchasing:8443',
        PurchasingSystemTokenUrl: 'https://purchasing:8443/oauth/token',
        PurchaseRequestApprovedWebhookUrl: 'https://purchasing:8443/webhooks/purchase-request-approved',
        CompanyIssuer: identityAuthority,
      }
      for (const [name, value] of Object.entries(urlBindings)) {
        const set = admin(['tenant', 'binding', 'set', 'one', name, '--url', value])
        assert.equal(set.status, 0, `tenant binding set one ${name}\n${set.stdout}${set.stderr}`)
      }
      // The connector and the webhook use the stub's default credentials, see docs/testing.md#purchasing-system-stub.
      const secretBindings = {
        PurchasingSystemClientId: 'axis-purchasing',
        PurchasingSystemClientSecret: 'axis-development-purchasing-secret',
        PurchaseRequestApprovedWebhookSecret: 'whsec_YXhpcy1kZXZlbG9wbWVudC13ZWJob29rLXNlY3JldA==',
        CompanyClientId: password(),
        CompanyClientSecret: password(),
      }
      for (const [name, value] of Object.entries(secretBindings)) {
        const set = admin(['tenant', 'binding', 'set', 'one', name, '--secret'], { input: value })
        assert.equal(set.status, 0, `tenant binding set one ${name}\n${set.stdout}${set.stderr}`)
      }
      const bindings = admin(['tenant', 'binding', 'list', 'one'])
      assert.equal(bindings.status, 0, `tenant binding list one\n${bindings.stdout}${bindings.stderr}`)
      const urls = bindings.stdout
        .trim()
        .split('\n')
        .slice(1)
        .map((row) => row.trim().split(/\s{2,}/))
        .filter(([, kind]) => kind === 'url')
      assert.deepEqual(urls.map(([name]) => name).sort(), Object.keys(urlBindings).sort())
      for (const [name, , value] of urls) assert.match(value, /^https:\/\//, `the url binding ${name} is not https`)

      const purchasing = admin(['activate', '/apps/purchase-requests', '--tenant', 'one'])
      assert.equal(purchasing.status, 0, `activate purchase-requests\n${purchasing.stdout}${purchasing.stderr}`)
      assert.match(purchasing.stdout, /^one activate ok$/m)

      // The hosts serve a tenant after their next refresh, here two seconds.
      for (const host of Object.values(hosts)) {
        const site = await waitFor(() => server(host, '/leave'), 200, 60)
        assert.equal(site.status, 200, `${host} did not serve /leave`)
      }

      // The hosts are ready.
      assert.equal((await server('localhost', '/health/ready')).status, 200)
      assert.equal((await request(workerPort, 'localhost', '/health/ready')).status, 200)
      assert.equal((await request(agentPort, 'localhost', '/health/ready')).status, 200)

      // The package hosts: a read-only root with a writable /tmp, the limits of the example, and the environment of their image
      // and no more. See docs/reference/installation-on-premises.md#on-premises.
      // The worker and each package host mount the folder that the test built the packages in, read-only.
      const extensionsMount = (container, name) => {
        const mount = container.Mounts.find((candidate) => candidate.Destination === '/extensions')
        assert.ok(mount, `${name} mounts no /extensions`)
        assert.equal(mount.Source, extensions, `${name} /extensions source`)
        assert.equal(mount.RW, false, `${name} mounts /extensions read-write`)
      }
      extensionsMount(inspect(run(['ps', '-q', 'worker'])), 'worker')
      for (const [name, host] of Object.entries(packageHosts)) {
        const packageHost = inspect(run(['ps', '-q', name]))
        extensionsMount(packageHost, name)
        assert.equal(packageHost.HostConfig.ReadonlyRootfs, true, `${name} root`)
        assert.equal(packageHost.HostConfig.NanoCpus, 1e9, `${name} CPUs`)
        assert.equal(packageHost.HostConfig.Memory, 1024 ** 3, `${name} memory`)
        assert.deepEqual(packageHost.Config.Env, inspect(`${host.image}:${version}`).Config.Env, `${name} environment`)
        // UID 1654 cannot write / even on a writable root, so the error text proves that the root is read-only.
        const writeRoot = compose(['exec', '-T', name, 'touch', '/probe'])
        assert.notEqual(writeRoot.status, 0, `${name} wrote /`)
        assert.match(writeRoot.stderr, /Read-only file system/)
        assert.equal(compose(['exec', '-T', name, 'touch', '/tmp/probe']).status, 0, `${name} cannot write /tmp`)
      }

      // The network boundary. The probes use bash's /dev/tcp, because the images have no curl, and the proxy and PostgreSQL by
      // address, so that a name that does not resolve cannot pass the check for the wrong reason. The same probes run from the
      // worker as a positive control: a failed probe of a package host is the network's doing, not the probe's.
      const reach = (service, host, port) =>
        compose(['exec', '-T', service, 'timeout', '5', 'bash', '-c', 'exec 3<>/dev/tcp/$0/$1', host, String(port)]).status === 0
      const proxyAddress = addressOf('proxy')
      const postgresAddress = addressOf('postgres')
      for (const name of Object.keys(packageHosts)) {
        assert.equal(reach(name, 'worker', 5208), true, `${name} does not reach the worker`)
        assert.equal(reach(name, proxyAddress, 443), false, `${name} reaches the proxy`)
        assert.equal(reach(name, postgresAddress, 5432), false, `${name} reaches PostgreSQL`)
        assert.equal(reach(name, '1.1.1.1', 443), false, `${name} reaches an outside address`)
        assert.equal(reach('worker', name, 5310), true, `the worker does not reach ${name} on 5310`)
      }
      assert.equal(reach('worker', proxyAddress, 443), true, 'the worker does not reach the proxy')
      assert.equal(reach('worker', postgresAddress, 5432), true, 'the worker does not reach PostgreSQL')

      // The application package host runs under gVisor, which the profile starts, and no package host does. The worker, recreated with
      // Extensions__ApplicationPackages on, asks it at start and becomes ready only when it answers that it runs under gVisor.
      // See docs/reference/package-runners.md#an-applications-packages.
      run(['--profile', 'application-packages', 'up', '-d', applicationPackageHost])
      const applicationHost = inspect(run(['--profile', 'application-packages', 'ps', '-q', applicationPackageHost]))
      assert.equal(applicationHost.HostConfig.Runtime, 'runsc', `${applicationPackageHost} runtime`)
      for (const name of Object.keys(packageHosts)) {
        assert.notEqual(inspect(run(['ps', '-q', name])).HostConfig.Runtime, 'runsc', `${name} runs under runsc`)
      }
      let applicationHostReached = false
      for (let i = 0; i < 60 && !applicationHostReached; i++) {
        if (i > 0) await sleep(1000)
        applicationHostReached = reach('worker', applicationPackageHost, 5310)
      }
      assert.equal(applicationHostReached, true, `the worker does not reach ${applicationPackageHost} on 5310`)
      assert.equal(reach('publisher', applicationPackageHost, 5310), true, `the publisher does not reach ${applicationPackageHost} on 5310`)
      env.AXIS_TEST_APPLICATION_PACKAGES = 'true'
      await up(['worker'], async () => {
        workerPort = await freePort()
        env.AXIS_WORKER_HEALTH_PORT = String(workerPort)
      })
      const workerReady = await waitFor(() => request(workerPort, 'localhost', '/health/ready'), 200, 120)
      assert.equal(workerReady.status, 200, 'the worker with Extensions__ApplicationPackages on never became ready')
      const hostLog = compose(['--profile', 'application-packages', 'logs', '--no-color', applicationPackageHost])
      assert.match(hostLog.stdout, /Answered a sandbox question: gVisor True/)
      assert.doesNotMatch(compose(['logs', '--no-color', 'worker']).stdout, /does not run under gVisor/)

      // Every connection that an Axis host holds uses TLS. The check itself connects as postgres over the Unix socket,
      // so it leaves out that user.
      const connections = compose(
        [
          'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-tA', '-F', ',', '-c',
          `select count(*) filter (where s.ssl), count(*) filter (where not s.ssl)
             from pg_stat_activity a join pg_stat_ssl s using (pid)
            where a.backend_type = 'client backend' and a.usename <> 'postgres'`,
        ],
      )
      assert.equal(connections.status, 0, connections.stderr)
      const [withTls, withoutTls] = connections.stdout.trim().split(',').map(Number)
      assert.ok(withTls > 0, `no Axis connection uses TLS\n${connections.stdout}`)
      assert.equal(withoutTls, 0, `${withoutTls} Axis connections do not use TLS`)

      // Each tenant's database holds its active sites: tenant one has the purchase request sample too.
      const activeSites = { one: 'leave\npurchasing', two: 'leave' }
      for (const id of Object.keys(hosts)) {
        const sites = compose(['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', `axis_${id}`, '-tAc', 'select path from axis.active_sites order by path'])
        assert.equal(sites.status, 0, sites.stderr)
        assert.equal(sites.stdout.trim(), activeSites[id], `axis_${id} active sites`)
      }

      // Each tenant has its own sign-in: a redirect to the authorization endpoint of its own realm that returns to its own host.
      // The return URL opens the active site "leave", so the sign-in uses that site's client in the realm.
      for (const [id, host] of Object.entries(hosts)) {
        let signIn
        // The server fetches the OIDC metadata when it first needs it, so the first try can fail.
        for (let i = 0; i < 15; i++) {
          if (i > 0) await sleep(1000)
          signIn = await server(host, '/api/auth/sign-in?returnUrl=%2Fleave')
          if (signIn.status === 302) break
        }
        assert.equal(signIn.status, 302, `${host} sign-in: ${signIn.body}`)
        const location = new URL(signIn.headers.location)
        assert.equal(`${location.origin}${location.pathname}`, `https://${identityHost}/realms/${id}/protocol/openid-connect/auth`)
        assert.equal(location.searchParams.get('client_id'), 'site-leave')
        assert.equal(location.searchParams.get('redirect_uri'), `https://${host}/api/auth/callback`)
      }

      // A host that no tenant holds answers 404.
      const unknown = await server('unknown.axis.test', '/leave')
      assert.equal(unknown.status, 404)
      assert.match(unknown.headers['content-type'], /^application\/problem\+json/)

      // Suspend the second tenant. It answers 503 and the first keeps serving.
      const suspend = admin(['tenant', 'suspend', 'two'])
      assert.equal(suspend.status, 0, `tenant suspend\n${suspend.stdout}${suspend.stderr}`)
      const suspended = await waitFor(() => server(hosts.two, '/leave'), 503, 60)
      assert.equal(suspended.status, 503, `${hosts.two} did not answer 503`)
      assert.equal((await server(hosts.one, '/leave')).status, 200)

      // Resume it, and it serves again.
      const resume = admin(['tenant', 'resume', 'two'])
      assert.equal(resume.status, 0, `tenant resume\n${resume.stdout}${resume.stderr}`)
      const resumed = await waitFor(() => server(hosts.two, '/leave'), 200, 60)
      assert.equal(resumed.status, 200, `${hosts.two} did not serve /leave after resume`)

      // Queue one publish request of the leave request sample in each tenant. The installed publisher runs both.
      const application = join(root, 'samples/apps/leave-requests')
      const applicationId = JSON.parse(readFileSync(join(application, 'application.json'), 'utf8')).id
      const snapshot = JSON.stringify(
        files(application)
          .filter((file) => file.endsWith('.json'))
          .map((file) => ({ file: relative(application, file).split(sep).join('/'), bytes: readFileSync(file) }))
          .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
          .map(({ file, bytes }) => ({
            file,
            version: createHash('sha256').update(bytes).digest('hex'),
            content: bytes.toString('utf8'),
          })),
      )
      assert.ok(!snapshot.includes('$snap$'))
      const queued = {}
      for (const id of Object.keys(hosts)) {
        const insert = psql(
          id,
          `INSERT INTO axis.publish_requests (id, application_id, kind, status, snapshot, requested_by, requested_at)
VALUES (gen_random_uuid(), '${applicationId}', 'publish', 'queued', $snap$${snapshot}$snap$::jsonb, 'onprem-test', clock_timestamp())
RETURNING id;`,
        )
        assert.equal(insert.status, 0, `queue a publish request for ${id}\n${insert.stdout}${insert.stderr}`)
        queued[id] = insert.stdout.trim().split('\n')[0]
        assert.match(queued[id], /^[0-9a-f-]{36}$/)
      }
      for (const [id, request] of Object.entries(queued)) {
        let status = ''
        for (let i = 0; i < 60 && status !== 'succeeded'; i++) {
          if (i > 0) await sleep(1000)
          const result = psql(id, `select status from axis.publish_requests where id = '${request}'`)
          assert.equal(result.status, 0, result.stderr)
          status = result.stdout.trim()
          if (status === 'failed') break
        }
        assert.equal(status, 'succeeded', `the publish request of ${id} did not succeed`)
      }
      const publisherLog = compose(['logs', '--no-color', '--no-log-prefix', 'publisher']).stdout
      for (const id of Object.keys(hosts)) assert.match(publisherLog, new RegExp(`^${id} claim ok$`, 'm'))
      assert.match(run(['ps', '--status', 'running', '--services']), /^publisher$/m)

      // Step 8, a second replica and the TLS proxy. The second replica starts once the first is ready. The proxy has
      // run since the start of the test.
      await up(['server-2'], async () => {
        server2Port = await freePort()
        env.AXIS_SERVER_2_PORT = String(server2Port)
      })
      const ready2 = await waitFor(() => serverRequest(server2Port, 'localhost', '/health/ready'), 200, 120)
      assert.equal(ready2.status, 200, 'the second server never answered /health/ready with 200')
      const site2 = await waitFor(() => serverRequest(server2Port, hosts.one, '/leave'), 200, 60)
      assert.equal(site2.status, 200, 'the second server did not serve /leave')

      const proxied = await waitFor(() => viaProxy('/leave', new Map()), 200, 60)
      assert.equal(proxied.status, 200, 'the proxy did not serve /leave')

      // A default handshake negotiates TLS 1.3. TLS 1.2 works with an ECDHE AEAD cipher, and is refused when the
      // client offers only CBC ciphers.
      assert.equal((await handshake({})).protocol, 'TLSv1.3')
      const tls12 = await handshake({ maxVersion: 'TLSv1.2' })
      assert.equal(tls12.protocol, 'TLSv1.2', `TLS 1.2 handshake: ${tls12.error}`)
      assert.match(tls12.cipher, /^ECDHE-.*(GCM|CHACHA20)/)
      const cbc = await handshake({
        minVersion: 'TLSv1.2',
        maxVersion: 'TLSv1.2',
        ciphers: 'ECDHE-RSA-AES128-SHA:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA256',
      })
      assert.ok(cbc.error, 'the proxy accepted a CBC cipher on TLS 1.2')
      assert.equal(cbc.protocol, undefined)

      // The sign-in redirect names the tenant host over https, even when the client sends its own
      // forwarded headers, which the proxy replaces.
      const { jar: proxyJar, done } = await signInViaProxy('requester', realmPassword, {
        'x-forwarded-proto': 'http',
        'x-forwarded-host': hosts.two,
        'x-forwarded-for': '203.0.113.9',
      })

      // The stack runs in Production, so every session cookie the callback sets is a __Host- cookie: Secure,
      // Path=/ and no domain.
      const sessionCookies = done.setCookie.filter((line) => line.startsWith('__Host-Axis.Session='))
      assert.ok(sessionCookies.length > 0, 'the callback set no __Host-Axis.Session cookie')
      for (const line of sessionCookies) {
        assert.match(line, /;\s*secure/i, `not Secure: ${line}`)
        assert.match(line, /;\s*path=\/(;|$)/i, `not Path=/: ${line}`)
        assert.doesNotMatch(line, /;\s*domain=/i, `has a domain: ${line}`)
      }
      const me = await viaProxy('/api/me', proxyJar)
      assert.equal(me.status, 200, `GET /api/me through the proxy: ${me.body}`)

      // Restart the first replica. The same cookie works through the proxy and on each replica's own port.
      run(['restart', 'server'])
      const restarted = await waitFor(() => server('localhost', '/health/ready'), 200, 120)
      assert.equal(restarted.status, 200, 'the server never answered /health/ready after the restart')
      const back = await waitFor(() => server(hosts.one, '/leave'), 200, 60)
      assert.equal(back.status, 200, 'the server did not serve /leave after the restart')
      const meAfter = await waitFor(() => viaProxy('/api/me', proxyJar), 200, 30)
      assert.equal(meAfter.status, 200, `GET /api/me through the proxy after the restart: ${meAfter.body}`)
      for (const port of [serverPort, server2Port]) {
        const direct = await serverRequest(port, hosts.one, '/api/me', cookieHeader(proxyJar))
        assert.equal(direct.status, 200, `GET /api/me on port ${port} after the restart: ${direct.body}`)
      }

      // Step 9, Studio on a shared folder. author saves through server, reads through server-2 and a stale save
      // through server-2 answers 409.
      const { jar: authorJar } = await signInViaProxy('author', realmPassword)
      const resource = '/api/studio/apps/LeaveRequests/resources/bb5c622e-a7f8-41d4-8a6f-15fe463455b8'
      const patch = (port, version, value) =>
        serverRequest(
          port,
          hosts.one,
          resource,
          {
            ...cookieHeader(authorJar),
            'x-axis-csrf': '1',
            'if-match': version,
            'content-type': 'application/json-patch+json',
          },
          { method: 'PATCH', body: JSON.stringify([{ op: 'replace', path: '/texts/site.title', value }]) },
        )
      const original = await serverRequest(serverPort, hosts.one, resource, cookieHeader(authorJar))
      assert.equal(original.status, 200, `GET the resource through server: ${original.body}`)
      const etag0 = original.headers.etag
      assert.ok(etag0, 'the resource has no ETag')

      const saved = await patch(serverPort, etag0, 'Leave (on premises)')
      assert.equal(saved.status, 200, `PATCH through server: ${saved.body}`)
      const etag1 = saved.headers.etag
      assert.ok(etag1 && etag1 !== etag0, 'the save did not change the ETag')

      const read = await serverRequest(server2Port, hosts.one, resource, cookieHeader(authorJar))
      assert.equal(read.status, 200, `GET through server-2: ${read.body}`)
      assert.equal(read.headers.etag, etag1)
      assert.equal(JSON.parse(read.body).content.texts['site.title'], 'Leave (on premises)')

      const stale = await patch(server2Port, etag0, 'Leave (stale)')
      assert.equal(stale.status, 409, `a stale PATCH through server-2: ${stale.body}`)

      // The approval journey of the purchase request sample on tenant one. The purchasing system stub serves https only, with
      // a certificate of the test authority, which the worker trusts. A request below the finance threshold needs its manager.
      assert.equal(creditorReference('539007547034'), 'RF18539007547034', 'the ISO 11649 example')
      await runDocker(composeArgs(['build', 'purchasing']), { env, label: 'docker compose build purchasing' })
      await up(['purchasing'], async () => {
        purchasingPort = await freePort()
        env.AXIS_PURCHASING_PORT = String(purchasingPort)
      })
      const stubHealth = await waitFor(() => tlsRequest(purchasingPort, 'purchasing', '/health'), 200, 60)
      assert.equal(stubHealth.status, 200, `the purchasing system stub did not answer over https\n${compose(['logs', 'purchasing']).stdout}`)
      const stubPlain = await request(purchasingPort, 'localhost', '/health')
      assert.equal(stubPlain.status, 0, `the purchasing system stub answered plain HTTP on its port with ${stubPlain.status}`)

      // requester submits a request of Operations, whose head is manager-2, and manager-2 approves it.
      const { jar: requesterJar } = await signInViaProxy('requester', realmPassword, {}, '/purchasing')
      const { jar: managerJar } = await signInViaProxy('manager-2', realmPassword, {}, '/purchasing')
      const appApi = '/api/apps/PurchaseRequests'
      const recordPath = `${appApi}/entities/PurchaseRequest/records`
      const created = await api(requesterJar, 'POST', recordPath, {
        values: {
          title: 'On-premises approval',
          status: 'draft',
          department: 'd1b09f14-34f5-4831-9708-158361c860df',
          lineItems: [{ description: 'Desk', quantity: 1, unitPrice: 500 }],
        },
      })
      assert.equal(created.status, 201, `create the request: ${created.body}`)
      const subjectId = JSON.parse(created.body).id
      const started = await api(requesterJar, 'POST', `${appApi}/processes/PurchaseRequestApproval/instances`, { subjectId }, { 'idempotency-key': randomUUID() })
      assert.equal(started.status, 201, `start the approval: ${started.body}`)

      // The worker creates manager-2's task some time after the start.
      let task
      for (let i = 0; i < 60 && !task; i++) {
        if (i > 0) await sleep(1000)
        const listed = await api(managerJar, 'GET', `${appApi}/tasks?pageSize=100`)
        assert.equal(listed.status, 200, `manager-2 lists tasks: ${listed.body}`)
        task = JSON.parse(listed.body).items.find((item) => item.subject.id === subjectId)
      }
      assert.ok(task, 'manager-2 got no task for the request')

      // The task is manager-2's: requester cannot complete it, and the request stays submitted.
      const denied = await api(requesterJar, 'POST', `${appApi}/tasks/${task.id}/complete`, { outcome: 'approve' })
      assert.equal(denied.status, 403, `requester completed manager-2's task: ${denied.body}`)
      const stillSubmitted = await api(requesterJar, 'GET', `${recordPath}/${subjectId}`)
      assert.equal(stillSubmitted.status, 200, stillSubmitted.body)
      assert.equal(JSON.parse(stillSubmitted.body).values.status, 'submitted')
      const approved = await api(managerJar, 'POST', `${appApi}/tasks/${task.id}/complete`, { outcome: 'approve' })
      assert.equal(approved.status, 200, `manager-2 approves: ${approved.body}`)

      // After the approval the worker creates the purchase order through the connector, and the two package runners give the
      // payment reference and the payment due date.
      let record
      for (let i = 0; i < 180; i++) {
        if (i > 0) await sleep(1000)
        const read = await api(requesterJar, 'GET', `${recordPath}/${subjectId}`)
        assert.equal(read.status, 200, read.body)
        record = JSON.parse(read.body)
        if (record.values.paymentDueDate) break
      }
      assert.ok(
        record.values.paymentDueDate,
        `the request got no payment due date in 180 seconds\n${JSON.stringify(record)}\n${psql('one', `select state, step from axis.process_instances where subject_id = '${subjectId}'`).stdout}`,
      )
      const { number, submittedAt, purchaseOrderNumber } = record.values
      assert.equal(record.values.status, 'approved')
      assert.match(number, /\S/)
      assert.equal(record.values.paymentReference, creditorReference(number))
      assert.equal(record.values.paymentDueDate, paymentDueDate(submittedAt))

      // The stub holds the request's purchase order, made with the connector's client.
      const orderList = await tlsRequest(purchasingPort, 'purchasing', '/purchase-orders')
      assert.equal(orderList.status, 200, orderList.body)
      const orders = JSON.parse(orderList.body).filter((order) => order.requestNumber === number)
      assert.deepEqual(orders.map((order) => order.orderNumber), [purchaseOrderNumber])
      assert.equal(orders[0].clientId, 'axis-purchasing')

      // The two values came from runners in the package hosts, not from the worker. A runner of each package is a process of
      // its host, and the worker's memory maps the worker's own assembly and no file of the extensions folder.
      assert.match(run(['top', 'package-host-dotnet']), /runner \/extensions payment-references 1\.0\.0/, 'no runner of payment-references in the C# package host')
      assert.match(run(['top', 'package-host-node']), /runner \/extensions payment-terms 1\.0\.0/, 'no runner of payment-terms in the Node.js package host')
      const maps = run(['exec', '-T', 'worker', 'cat', '/proc/1/maps'])
      assert.match(maps, /Axis\.Worker\.dll/, 'the worker maps no Axis.Worker.dll')
      assert.deepEqual(
        maps.split('\n').filter((line) => line.includes(' /extensions/')),
        [],
        'the worker maps a file of the extensions folder',
      )

      // A runner's own HTTP client that calls a host the package did not declare. The test package's `probe` operation, in
      // `ownOtherHost` mode, sends its request to localhost with a `new HttpClient()` of its own, in place of the declared
      // TestUrl host. The runner's only route out is the worker's egress proxy, which refuses a host that the call was not given,
      // so the step fails. The error names the operation and the package and not the host. See
      // docs/reference/extension-package-limits.md#in-package-runners.
      for (const [name, args, input] of [
        ['TestUrl', ['--url', 'https://purchasing:8443'], undefined],
        ['TestToken', ['--secret'], password()],
      ]) {
        const set = admin(['tenant', 'binding', 'set', 'one', name, ...args], { input })
        assert.equal(set.status, 0, `tenant binding set one ${name}\n${set.stdout}${set.stderr}`)
      }
      const probeApp = admin(['activate', '/fixtures/package-probe-app', '--tenant', 'one'])
      assert.equal(probeApp.status, 0, `activate package-probe-app\n${probeApp.stdout}${probeApp.stderr}`)
      assert.match(probeApp.stdout, /^one activate ok$/m)

      // The operator has the fixture's `operator` role, requester does not. The hosts serve the release after their next refresh,
      // so the start answers 404 until then.
      const { jar: operatorJar } = await signInViaProxy('operator', realmPassword)
      const probePath = '/api/apps/PackageProbeApp/processes/PackageProbe/instances'
      const probeKey = randomUUID()
      let probeStart
      for (let i = 0; i < 30; i++) {
        if (i > 0) await sleep(1000)
        probeStart = await api(operatorJar, 'POST', probePath, { parameters: { mode: 'ownOtherHost' } }, { 'idempotency-key': probeKey })
        if (probeStart.status !== 404) break
      }
      assert.equal(probeStart.status, 201, `the operator starts the probe: ${probeStart.body}`)
      const detailPath = `${probePath}/${JSON.parse(probeStart.body).id}`

      let detail
      for (let i = 0; i < 120; i++) {
        if (i > 0) await sleep(1000)
        const read = await api(operatorJar, 'GET', detailPath)
        assert.equal(read.status, 200, `the operator inspects the probe: ${read.body}`)
        detail = JSON.parse(read.body)
        if (detail.state === 'failed' || detail.state === 'completed') break
      }
      const dump = () =>
        `${JSON.stringify(detail)}\n${psql('one', 'select * from axis.process_instances').stdout}\n${psql('one', 'select * from axis.package_calls').stdout}`
      assert.equal(detail.state, 'failed', `the probe instance did not fail\n${dump()}`)
      const failures = detail.path.filter((entry) => entry.error)
      assert.equal(failures.length, 1, `the probe path has ${failures.length} failed steps\n${dump()}`)
      assert.equal(failures[0].step, 'probe')
      assert.ok(
        failures[0].error.includes("'probe'") && failures[0].error.includes("'test-package'"),
        `the error does not name the operation and the package: ${failures[0].error}`,
      )
      assert.ok(!failures[0].error.includes('localhost'), `the error names the host: ${failures[0].error}`)

      // requester does not have the operator role, so the inspection is refused.
      const refused = await api(requesterJar, 'GET', detailPath)
      assert.equal(refused.status, 403, `requester inspected the probe: ${refused.body}`)
    } catch (error) {
      keepIdentityLog()
      dumpLogs()
      throw error
    }
  })

  // The journey of an application's own Python package, on the install of the test above. The author publishes the fixture
  // tests/smoke/application-package-app through Studio, the publisher builds its package in application-package-host under gVisor,
  // and the operator's process step calls it in the tenant's runner. See docs/reference/package-runners.md#an-applications-packages.
  // The fixture also holds a customer-hosted package. The tenant's administrator creates a package runner, and a container of
  // axis-package-host-python with `connect` registers the customer's own build of the package and takes a call that waits for it.
  // See docs/reference/package-runners.md#customer-hosted-runners.
  test("an application's Python package is published, built under gVisor and called by a process step, and a customer-hosted runner takes a call", { timeout }, async () => {
    try {
      // The publisher builds an application's package only with Extensions__ApplicationPackages on, and the override reads it from
      // the environment that the test above turned on, so Compose recreates the publisher.
      assert.equal(env.AXIS_TEST_APPLICATION_PACKAGES, 'true')
      run(['up', '-d', 'publisher'])

      // The tenant's administrator turns application packages on. The on-premises install is not a cell, so no package run time quota
      // refuses it.
      const { jar: administratorJar } = await signInViaProxy('administrator', realmPassword)
      const switchPath = '/api/tenant/application-packages'
      const turnedOn = await api(administratorJar, 'PUT', switchPath, { on: true })
      assert.equal(turnedOn.status, 204, `the administrator turns application packages on: ${turnedOn.body}`)
      const switchRead = await api(administratorJar, 'GET', switchPath)
      assert.equal(switchRead.status, 200, switchRead.body)
      assert.deepEqual(JSON.parse(switchRead.body), { on: true })

      // Before the publish, the author sends an authoring request on the fixture, whose Studio copy has no Python package. NexKit's engine
      // starts, and the agent host runs with an anthropic binding with no key file, which points at a stand-in model served here. The
      // stand-in listens on this machine's address in the Compose network, where the containers reach it. It writes the package's files
      // into the request. The author approves the plan, the request reaches `ready` and the author accepts it.
      // See docs/reference/authoring-requests.md#the-agent-host.
      run(['up', '-d', 'engine'])
      const subnet = docker(['network', 'inspect', `${project}_default`, '-f', '{{range .IPAM.Config}}{{.Subnet}}{{end}}']).stdout.trim()
      const standInHost = hostAddressIn(subnet)
      assert.ok(standInHost, `this machine has no IPv4 address in the subnet ${subnet} of the Compose network`)
      // The package's files, which the stand-in writes into the request in this order.
      const packageFolder = join(root, 'tests/smoke/application-package-app/packages/check-digits')
      const packageFiles = readdirSync(packageFolder)
        .sort()
        .map((path) => ({ path, content: readFileSync(join(packageFolder, path), 'utf8') }))
      const standIn = await serveStandIn({ host: standInHost, packageFiles: { package: 'check-digits', files: packageFiles } })
      try {
        env.AXIS_TEST_AI_BINDING = 'standin'
        env.AXIS_TEST_STANDIN_URL = standIn.url
        await up(['agent'], async () => {
          agentPort = await freePort()
          env.AXIS_AGENT_HEALTH_PORT = String(agentPort)
        })
        const agentReady = await waitFor(() => request(agentPort, 'localhost', '/health/ready'), 200, 60)
        assert.equal(agentReady.status, 200, 'the agent host never answered /health/ready with 200')
        // The agent acts as the author through the tenant's MCP server, so its client needs the platform roles in its tokens.
        await mapPlatformRoles({ admin: await realmAdmin(), realm: 'one', clientId: 'axis-agent' })

        // The sign-in starts on a platform page, so the session keeps the platform client's token that the agent's exchange needs.
        const { jar: studioJar } = await signInViaProxy('author', realmPassword, {}, '/studio')
        const connection = await api(studioJar, 'GET', '/api/studio/ai')
        assert.equal(connection.status, 200, connection.body)
        assert.equal(JSON.parse(connection.body).connected, true, `the author's AI is not connected: ${connection.body}`)

        const failure = (read) => `${JSON.stringify(read?.steps)}\n--- the stand-in's log\n${standIn.log.join('\n')}`
        // The Studio copy holds no package until the author accepts the request.
        assert.equal(
          existsSync(join(folder, 'studio', 'application-package-app', 'packages', 'check-digits')),
          false,
          'the Studio copy holds the package before the request',
        )
        // The send calls the engine before it stores anything, and answers 503 while the engine does not answer yet.
        const requests = '/api/studio/apps/ApplicationPackageApp/authoring-requests'
        let sent
        for (let i = 0; i < 60; i++) {
          if (i > 0) await sleep(1000)
          sent = await api(studioJar, 'POST', requests, { text: 'Write the Python package check-digits over the Luhn check digit library, with its tests.' })
          if (sent.status !== 503) break
        }
        assert.equal(sent.status, 202, `the author sends the request: ${sent.body}`)
        const base = `${requests}/${JSON.parse(sent.body).id}`
        const readRequest = async () => {
          const read = await api(studioJar, 'GET', base)
          assert.equal(read.status, 200, `the author reads the request: ${read.body}`)
          return JSON.parse(read.body)
        }
        let authoring
        for (let i = 0; i < 600; i++) {
          if (i > 0) await sleep(1000)
          authoring = await readRequest()
          if (authoring.state !== 'planning') break
        }
        assert.equal(authoring.state, 'awaitingApproval', `the plan did not wait for approval: ${failure(authoring)}`)
        const approved = await api(studioJar, 'POST', `${base}/approve`)
        assert.equal(approved.status, 200, `the author approves the plan: ${approved.body}`)
        for (let i = 0; i < 900; i++) {
          if (i > 0) await sleep(1000)
          authoring = await readRequest()
          if (['ready', 'failed', 'dropped', 'noChange'].includes(authoring.state)) break
        }
        assert.equal(authoring.state, 'ready', `the request did not reach ready: ${failure(authoring)}`)
        const lastStep = (kind) => authoring.steps.findLast((step) => step.kind === kind)
        const check = lastStep('check')
        assert.equal(check?.checks?.compile?.outcome, 'passed', `the compile check did not pass: ${failure(authoring)}`)
        assert.equal(check?.checks?.scenarios?.outcome, 'passed', `the scenario check did not pass: ${failure(authoring)}`)
        const review = lastStep('review')
        // The step stores the review of docs/reference/authoring-requests.md#states in its `checks`, and its own outcome says the same.
        assert.equal(review?.outcome, 'passed', `the review step did not pass: ${failure(authoring)}`)
        assert.equal((review.checks?.review ?? review.checks)?.outcome, 'passed', `the review did not pass: ${failure(authoring)}`)
        // The package check tests the package that the request wrote, and lists each of the package's tests.
        const packages = check?.checks?.packages
        assert.equal(packages?.outcome, 'passed', `the package check did not pass: ${failure(authoring)}`)
        assert.deepEqual(
          packages.items.map(({ package: name, status }) => ({ package: name, status })),
          [{ package: 'check-digits', status: 'succeeded' }],
          `the package check did not test check-digits: ${failure(authoring)}`,
        )
        const tests = packages.items[0].tests
        assert.ok(tests.length >= 2, `the package's tests are not listed: ${JSON.stringify(tests)}`)
        for (const entry of tests) assert.equal(entry.outcome, 'passed', `the package test ${entry.name} did not pass: ${JSON.stringify(entry)}`)

        // The author accepts the request. The accept stores a publish request that the publisher runs, and the publisher moves the
        // request to accepted when the accept succeeds.
        const accepted = await api(studioJar, 'POST', `${base}/accept`)
        assert.equal(accepted.status, 202, `the author accepts the request: ${accepted.body}`)
        const acceptPath = new URL(accepted.headers.location, `https://${hosts.one}`).pathname
        let acceptRun
        for (let i = 0; i < 600; i++) {
          if (i > 0) await sleep(1000)
          const read = await api(studioJar, 'GET', acceptPath)
          assert.equal(read.status, 200, `the author reads the accept: ${read.body}`)
          acceptRun = JSON.parse(read.body)
          if (acceptRun.status === 'succeeded' || acceptRun.status === 'failed') break
        }
        assert.equal(acceptRun.status, 'succeeded', `the accept did not succeed: ${JSON.stringify(acceptRun.diagnostics)}\n${JSON.stringify(acceptRun)}`)
        let settled
        for (let i = 0; i < 60; i++) {
          if (i > 0) await sleep(1000)
          settled = await readRequest()
          if (settled.state === 'accepted') break
        }
        assert.equal(settled.state, 'accepted', `the request is not accepted: ${failure(settled)}`)
        // The accept writes the package's files into the Studio folder, as the request wrote them.
        for (const entry of packageFiles) {
          const written = readFileSync(join(folder, 'studio', 'application-package-app', 'packages', 'check-digits', entry.path), 'utf8')
          assert.equal(written, entry.content, `the Studio folder's ${entry.path} differs from the file the request wrote`)
        }
      } finally {
        await standIn.close()
      }

      // The author publishes the fixture from its Studio folder. The publisher builds the package in the sandbox and stores a release.
      const { jar: authorJar } = await signInViaProxy('author', realmPassword)
      const queued = await api(authorJar, 'POST', '/api/studio/apps/ApplicationPackageApp/publish')
      assert.equal(queued.status, 202, `the author queues the publish: ${queued.body}`)
      const requestPath = new URL(queued.headers.location, `https://${hosts.one}`).pathname
      let publish
      for (let i = 0; i < 600; i++) {
        if (i > 0) await sleep(1000)
        const read = await api(authorJar, 'GET', requestPath)
        assert.equal(read.status, 200, `the author reads the publish request: ${read.body}`)
        publish = JSON.parse(read.body)
        if (publish.status === 'succeeded' || publish.status === 'failed') break
      }
      assert.equal(publish.status, 'succeeded', `the publish did not succeed: ${JSON.stringify(publish.diagnostics)}\n${JSON.stringify(publish)}`)
      assert.match(publish.releaseId, /^[0-9a-f-]{36}$/)

      // The release holds the built files of the package.
      const stored = psql('one', `select path from axis.release_package_files where release_id = '${publish.releaseId}' order by path`)
      assert.equal(stored.status, 0, stored.stderr)
      const paths = stored.stdout.trim().split('\n')
      for (const path of ['packages/check-digits/adapter.py', 'packages/check-digits/luhn.py']) {
        assert.ok(paths.includes(path), `the release holds no ${path}: ${paths.join(', ')}`)
      }

      // The customer-hosted package digit-sums is built by nobody here: the release stores its manifest, which says `customer`, and no
      // file of it. The release pins the manifest that the customer's own copy must register with. See
      // docs/reference/package-runners.md#customer-hosted-runners.
      assert.equal(
        paths.some((path) => path.startsWith('packages/digit-sums/')),
        false,
        `the release holds a built file of the customer-hosted package: ${paths.join(', ')}`,
      )
      const pinned = psql('one', `select content from axis.release_resources where release_id = '${publish.releaseId}' and path = 'packages/digit-sums/axis-package.json'`)
      assert.equal(pinned.status, 0, pinned.stderr)
      const pinnedManifest = JSON.parse(pinned.stdout)
      assert.equal(pinnedManifest.runner, 'customer')
      const customerSource = join(root, 'tests/smoke/digit-sums-package')
      const customerManifest = JSON.parse(readFileSync(join(customerSource, 'axis-package.json'), 'utf8'))
      for (const field of ['id', 'version', 'operations']) {
        assert.deepEqual(customerManifest[field], pinnedManifest[field], `the customer's copy of digit-sums differs from the pinned manifest in ${field}`)
      }

      // The operator creates an account and starts the process whose step calls the package. The hosts serve the release after their
      // next refresh, so the create answers 404 until then.
      const { jar: operatorJar } = await signInViaProxy('operator', realmPassword)
      const appApi = '/api/apps/ApplicationPackageApp'
      const accountsPath = `${appApi}/entities/Account/records`
      const number = '7992739871'
      let created
      for (let i = 0; i < 60; i++) {
        if (i > 0) await sleep(1000)
        created = await api(operatorJar, 'POST', accountsPath, { values: { number } })
        if (created.status !== 404) break
      }
      assert.equal(created.status, 201, `the operator creates an account: ${created.body}`)
      const subjectId = JSON.parse(created.body).id
      const dump = () =>
        `${psql('one', 'select * from axis.process_instances').stdout}\n${psql('one', 'select * from axis.package_calls').stdout}`
      const started = await api(operatorJar, 'POST', `${appApi}/processes/AddCheckDigit/instances`, { subjectId }, { 'idempotency-key': randomUUID() })
      assert.equal(started.status, 201, `the operator starts AddCheckDigit: ${started.body}`)

      // The runner computes the value in the sandbox, and the record holds it.
      let account
      for (let i = 0; i < 180; i++) {
        if (i > 0) await sleep(1000)
        const read = await api(operatorJar, 'GET', `${accountsPath}/${subjectId}`)
        assert.equal(read.status, 200, `the operator reads the account: ${read.body}`)
        account = JSON.parse(read.body)
        if (account.values.checkDigit !== null && account.values.checkDigit !== undefined) break
      }
      assert.equal(account.values.checkDigit, luhnCheckDigit(number), `the account got no check digit from the package\n${dump()}`)
      assert.equal(luhnCheckDigit(number), 3, 'the Luhn example of Wikipedia')

      // The package's second operation calls a host that it does not declare. The step fails, and the error names the operation and
      // the package and not the host. See docs/reference/extension-package-limits.md#in-package-runners.
      const reachPath = `${appApi}/processes/ReachOtherHost/instances`
      const reachStart = await api(operatorJar, 'POST', reachPath, { subjectId }, { 'idempotency-key': randomUUID() })
      assert.equal(reachStart.status, 201, `the operator starts ReachOtherHost: ${reachStart.body}`)
      const reachDetail = `${reachPath}/${JSON.parse(reachStart.body).id}`
      let detail
      for (let i = 0; i < 120; i++) {
        if (i > 0) await sleep(1000)
        const read = await api(operatorJar, 'GET', reachDetail)
        assert.equal(read.status, 200, `the operator inspects ReachOtherHost: ${read.body}`)
        detail = JSON.parse(read.body)
        if (detail.state === 'failed' || detail.state === 'completed') break
      }
      assert.equal(detail.state, 'failed', `the ReachOtherHost instance did not fail\n${JSON.stringify(detail)}\n${dump()}`)
      const failures = detail.path.filter((entry) => entry.error)
      assert.equal(failures.length, 1, `the ReachOtherHost path has ${failures.length} failed steps\n${JSON.stringify(detail)}\n${dump()}`)
      assert.equal(failures[0].step, 'reach')
      assert.ok(
        failures[0].error.includes("'reach'") && failures[0].error.includes("'check-digits'"),
        `the error does not name the operation and the package: ${failures[0].error}`,
      )
      assert.ok(!failures[0].error.includes('other.example.test'), `the error names the host: ${failures[0].error}`)

      // requester does not have the operator role, so the inspection is refused.
      const { jar: requesterJar } = await signInViaProxy('requester', realmPassword)
      const refused = await api(requesterJar, 'GET', reachDetail)
      assert.equal(refused.status, 403, `requester inspected ReachOtherHost: ${refused.body}`)

      // The customer-hosted package. The operator starts AddDigitSum before any runner exists, so the call waits.
      const digitStart = await api(operatorJar, 'POST', `${appApi}/processes/AddDigitSum/instances`, { subjectId }, { 'idempotency-key': randomUUID() })
      assert.equal(digitStart.status, 201, `the operator starts AddDigitSum: ${digitStart.body}`)
      const digitDetail = `${appApi}/processes/AddDigitSum/instances/${JSON.parse(digitStart.body).id}`
      const waiting = JSON.parse((await api(operatorJar, 'GET', digitDetail)).body)
      assert.notEqual(waiting.state, 'completed', `AddDigitSum completed with no runner\n${JSON.stringify(waiting)}`)
      assert.notEqual(waiting.state, 'failed', `AddDigitSum failed with no runner\n${JSON.stringify(waiting)}`)

      // The administrator creates the runner and reads its credential. The create needs a sign-in in the last 5 minutes, and the publish
      // took longer than that, so the administrator signs in again. The operator lacks the administrator role.
      const { jar: runnerAdministratorJar } = await signInViaProxy('administrator', realmPassword)
      const runnersPath = '/api/tenant/package-runners'
      const operatorCreate = await api(operatorJar, 'POST', runnersPath, { name: 'operator runner' })
      assert.equal(operatorCreate.status, 403, `the operator created a package runner: ${operatorCreate.body}`)
      const runnerCreate = await api(runnerAdministratorJar, 'POST', runnersPath, { name: 'onprem smoke runner' })
      assert.equal(runnerCreate.status, 201, `the administrator creates a package runner: ${runnerCreate.body}`)
      const { id: runnerId, clientId, clientSecret } = JSON.parse(runnerCreate.body)
      assert.ok(clientId && clientSecret, 'the create answered no client id or secret')

      // The customer builds its own copy of the package with `build` in axis-package-host, as the customer does.
      const runnerExtensions = writable(join(built, 'customer-extensions'))
      const customerCopy = join(folder, 'sources', 'digit-sums')
      copyReadable(customerSource, customerCopy)
      const customerBuild = buildPackage({ image: `axis-package-host:${version}`, source: customerCopy, extensions: runnerExtensions, cache: trivyCache })
      assert.match(customerBuild, /Built digit-sums 1\.0\.0 in digit-sums\/1\.0\.0\//)

      // The runner runs in a container of the Python runner image with `connect`. It trusts the test authority, reaches the tenant's host
      // through the proxy and gets its token from the realm's token endpoint, which the proxy serves under the identity host. The secret
      // goes by the environment of the Docker CLI, so it is in no argument and in no failure message.
      const runnerName = `${project}-runner`
      const runnerStart = docker(
        [
          'run', '-d', '--name', runnerName, '--network', `${project}_default`,
          '--add-host', `${hosts.one}:${addressOf('proxy')}`,
          '-e', `Connect__Url=https://${hosts.one}`,
          '-e', `Connect__TokenUrl=https://${identityHost}/realms/one/protocol/openid-connect/token`,
          '-e', `Connect__ClientId=${clientId}`,
          '-e', 'Connect__ClientSecret',
          '-e', 'SSL_CERT_FILE=/run/test-ca/ca.crt',
          '-v', `${join(folder, 'certs')}:/run/test-ca:ro`,
          '-v', `${runnerExtensions}:/extensions:ro`,
          `axis-package-host-python:${version}`, 'connect',
        ],
        { env: { ...process.env, Connect__ClientSecret: clientSecret } },
      )
      assert.equal(runnerStart.status, 0, `docker run of the package runner\n${runnerStart.stdout}${runnerStart.stderr}`)
      const runnerLogs = () => {
        const logs = docker(['logs', runnerName])
        return `--- docker logs ${runnerName}\n${logs.stdout}${logs.stderr}`
      }
      let runnerPassed = false
      try {
        // The runner registers the package and takes the call, and the record holds the digit sum that the test computes itself.
        let digitAccount
        for (let i = 0; i < 180; i++) {
          if (i > 0) await sleep(1000)
          const read = await api(operatorJar, 'GET', `${accountsPath}/${subjectId}`)
          assert.equal(read.status, 200, `the operator reads the account: ${read.body}`)
          digitAccount = JSON.parse(read.body)
          if (digitAccount.values.digitSum !== null && digitAccount.values.digitSum !== undefined) break
        }
        assert.equal(digitAccount.values.digitSum, digitSum(number), `the account got no digit sum from the runner\n${dump()}\n${runnerLogs()}`)
        assert.equal(digitSum(number), 62, 'the digits of the number add up to 62')
        // The result lands on the record first, and the worker ends the instance a moment later, so the test polls for the end.
        let finished
        for (let i = 0; i < 60; i++) {
          if (i > 0) await sleep(1000)
          const read = await api(operatorJar, 'GET', digitDetail)
          assert.equal(read.status, 200, `the operator inspects AddDigitSum: ${read.body}`)
          finished = JSON.parse(read.body)
          if (finished.state === 'failed' || finished.state === 'completed') break
        }
        assert.equal(finished.state, 'completed', `the AddDigitSum instance did not complete\n${JSON.stringify(finished)}\n${dump()}\n${runnerLogs()}`)

        // The administrator's list shows the runner with the package it registered and the time of its first call.
        const listed = await api(runnerAdministratorJar, 'GET', runnersPath)
        assert.equal(listed.status, 200, `the administrator lists the package runners: ${listed.body}`)
        const listedRunner = JSON.parse(listed.body).items.find((item) => item.id === runnerId)
        assert.ok(listedRunner, `the list holds no runner ${runnerId}: ${listed.body}`)
        assert.deepEqual(listedRunner.packages, [{ id: 'digit-sums', version: '1.0.0' }])
        assert.ok(listedRunner.lastCallAt, `the runner has no last call: ${listed.body}`)
        assert.match(runnerLogs(), /Posted the result of package digit-sums 1\.0\.0/)
        runnerPassed = true
      } finally {
        if (!runnerPassed) console.log(runnerLogs())
        // The container leaves the network, so that `compose down` can remove it.
        docker(['rm', '-f', runnerName], { stdio: 'ignore' })
      }
    } catch (error) {
      keepIdentityLog()
      dumpLogs()
      throw error
    }
  })
})
