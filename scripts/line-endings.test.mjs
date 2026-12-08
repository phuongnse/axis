import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Line endings are LF on every host because .gitattributes sets `* text=auto eol=lf`, see docs/development.md#hosts.
// The test reads the repository's state with git, so it needs no network and no clock.
const root = fileURLToPath(new URL('..', import.meta.url))

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })

// Each line of `git ls-files --eol` is `i/<index> w/<worktree> attr/<attributes>`, a tab, then the path.
const trackedFiles = git('ls-files', '--eol')
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [columns, path] = line.split('\t')
    return { index: columns.split(/\s+/)[0].slice('i/'.length), path }
  })

describe('line endings', () => {
  test('.gitattributes sets LF for text files', () => {
    assert.equal(
      git('check-attr', 'text', 'eol', '--', 'web/src/platform/uuid.ts'),
      'web/src/platform/uuid.ts: text: auto\nweb/src/platform/uuid.ts: eol: lf\n',
    )
  })

  test('no tracked file is stored with CRLF or mixed endings', () => {
    const offending = trackedFiles.filter(({ index }) => index === 'crlf' || index === 'mixed').map(({ path }) => path)
    assert.deepEqual(offending, [])
  })

  test('the binary fixtures stay binary', () => {
    const fixtures = trackedFiles.filter(({ path }) => /^(samples|tests)\//.test(path) && /\.(tgz|gz)$/.test(path))
    assert.ok(fixtures.length > 0, 'no .tgz or .gz fixture is tracked under samples/ or tests/')
    const notBinary = fixtures.filter(({ index }) => index !== '-text').map(({ path }) => path)
    assert.deepEqual(notBinary, [])
  })
})
