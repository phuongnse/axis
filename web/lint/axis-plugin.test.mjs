// Lints fixture files with the real oxlint binary, so the tests cover the plugin's loading and the disable comments as well as its rules.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const oxlint = path.join(webRoot, 'node_modules/.bin/oxlint')
const plugin = path.join(webRoot, 'lint/axis-plugin.mjs')
const folder = mkdtempSync(path.join(tmpdir(), 'axis-plugin-'))
let count = 0

afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** Lints the source as a fixture and returns the reports as `rule:line`. */
function lint(source, { rules, config, extension = 'tsx', args = [], name }) {
  const id = count++
  const file = path.join(folder, name ?? `fixture-${id}.${extension}`)
  const configFile = path.join(folder, `config-${id}.json`)
  writeFileSync(file, source)
  writeFileSync(
    configFile,
    JSON.stringify({ ...(config ?? { jsPlugins: [plugin], rules }), categories: { correctness: 'off' } }),
  )
  const result = spawnSync(oxlint, ['-c', configFile, '--format', 'json', ...args, file], { encoding: 'utf8' })
  const diagnostics = JSON.parse(result.stdout).diagnostics
  return diagnostics.map((diagnostic) => `${diagnostic.code}:${diagnostic.labels[0].span.line}`)
}

describe('axis/no-srcdoc', () => {
  const rules = { 'axis/no-srcdoc': 'error' }

  it('reports an iframe srcdoc', () => {
    expect(lint('const a = <iframe srcDoc={html} />\n', { rules })).toEqual(['axis(no-srcdoc):1'])
  })

  it('allows an iframe src', () => {
    expect(lint('const a = <iframe src={url} />\n', { rules })).toEqual([])
  })

  it('does not report a comment or a string that names srcdoc', () => {
    expect(lint('// <iframe srcDoc={html} />\nconst a = "srcDoc"\n', { rules })).toEqual([])
  })
})

describe('axis/no-computed-key-write', () => {
  const rules = { 'axis/no-computed-key-write': 'error' }

  it('reports a write to a computed key, with any assignment operator', () => {
    const source = 'obj[key] = 1\nobj[key] ??= 1\nobj[key] ||= 1\nobj[a.b] += 1\n'
    expect(lint(source, { rules, extension: 'ts' })).toEqual([
      'axis(no-computed-key-write):1',
      'axis(no-computed-key-write):2',
      'axis(no-computed-key-write):3',
      'axis(no-computed-key-write):4',
    ])
  })

  it('allows a literal key, an object literal, a spread, a destructuring and a read', () => {
    const source =
      "obj['a'] = 1\nobj[0] = 1\nconst b = { [key]: 1, ...c }\nconst { [key]: d } = e\nconst f = obj[key]\n"
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('does not report a write into a prototype, which no-prototype-write reports', () => {
    expect(lint('Foo.prototype[name] = 1\n', { rules, extension: 'ts' })).toEqual([])
  })

  it('does not report a comment that names a computed write', () => {
    expect(lint('// obj[key] = value\nconst a = "obj[key] = value"\n', { rules, extension: 'ts' })).toEqual([])
  })
})

describe('axis/no-prototype-write', () => {
  const rules = { 'axis/no-prototype-write': 'error' }

  it('reports a write into a prototype, a defineProperty on one and a __proto__ key', () => {
    const source = [
      'Foo.prototype.bar = 1',
      'Foo.prototype[name] = 1',
      "Object.defineProperty(Foo.prototype, 'bar', {})",
      "Reflect.defineProperty(a.b.prototype, 'bar', {})",
      'const a = { __proto__: null }',
      "const b = { '__proto__': null }",
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([
      'axis(no-prototype-write):1',
      'axis(no-prototype-write):2',
      'axis(no-prototype-write):3',
      'axis(no-prototype-write):4',
      'axis(no-prototype-write):5',
      'axis(no-prototype-write):6',
    ])
  })

  it('allows a read of a prototype, a defineProperty on an instance and a computed key', () => {
    const source = "const a = Foo.prototype.bar\nObject.defineProperty(foo, 'bar', {})\nconst b = { [key]: 1 }\n"
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('does not report a comment that names a prototype write', () => {
    expect(lint('// Foo.prototype.bar = 1 and { __proto__: null }\n', { rules, extension: 'ts' })).toEqual([])
  })
})

describe('axis/no-antd-tag', () => {
  const rules = { 'axis/no-antd-tag': 'error' }

  it('reports each Tag imported from antd, also under another name', () => {
    const source = [
      "import { Tag, Tag as Chip } from 'antd'",
      'const a = <Tag>a</Tag>',
      'const b = (',
      '  <Chip',
      '    color="blue"',
      '  />',
      ')',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual(['axis(no-antd-tag):2', 'axis(no-antd-tag):4'])
  })

  it('allows StatusTag, TagList and a Tag from elsewhere', () => {
    const source = [
      "import { Tag } from './elsewhere'",
      "import { Space } from 'antd'",
      'const a = <Tag>a</Tag>',
      'const b = <StatusTag tone="neutral">b</StatusTag>',
      'const c = <TagList />',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([])
  })

  it('does not report a comment that names a Tag', () => {
    const source = "import { Tag } from 'antd'\n// <Tag>a</Tag>\nconst a = '<Tag>'\n"
    expect(lint(source, { rules })).toEqual([])
  })
})

describe('axis/no-antd-button', () => {
  const rules = { 'axis/no-antd-button': 'error' }

  it('reports each Button imported from antd, also under another name', () => {
    const source = [
      "import { Button, Button as Plain } from 'antd'",
      'const a = <Button>a</Button>',
      'const b = (',
      '  <Plain',
      '    type="link"',
      '  />',
      ')',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual(['axis(no-antd-button):2', 'axis(no-antd-button):4'])
  })

  it('allows AxisButton, ButtonGroup and a Button from elsewhere', () => {
    const source = [
      "import { Button } from './elsewhere'",
      "import { Space } from 'antd'",
      'const a = <Button>a</Button>',
      'const b = <AxisButton role="primary">b</AxisButton>',
      'const c = <ButtonGroup />',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([])
  })

  it('does not report a comment that names a Button', () => {
    const source = "import { Button } from 'antd'\n// <Button>a</Button>\nconst a = '<Button>'\n"
    expect(lint(source, { rules })).toEqual([])
  })
})

describe('axis/no-antd-alert', () => {
  const rules = { 'axis/no-antd-alert': 'error' }

  it('reports each Alert imported from antd, also under another name', () => {
    const source = [
      "import { Alert, Alert as Note } from 'antd'",
      'const a = <Alert title="a" />',
      'const b = (',
      '  <Note',
      '    type="info"',
      '  />',
      ')',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual(['axis(no-antd-alert):2', 'axis(no-antd-alert):4'])
  })

  it('allows AxisAlert, Space and an Alert from elsewhere', () => {
    const source = [
      "import { Alert } from './elsewhere'",
      "import { Space } from 'antd'",
      'const a = <Alert title="a" />',
      'const b = <AxisAlert kind="info" message="b" />',
      'const c = <Space />',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([])
  })

  it('does not report a comment that names an Alert', () => {
    const source = "import { Alert } from 'antd'\n// <Alert title=\"a\" />\nconst a = '<Alert>'\n"
    expect(lint(source, { rules })).toEqual([])
  })
})

describe('axis/no-antd-empty', () => {
  const rules = { 'axis/no-antd-empty': 'error' }

  it('reports each Empty imported from antd, also under another name', () => {
    const source = [
      "import { Empty, Empty as Nothing } from 'antd'",
      'const a = <Empty />',
      'const b = (',
      '  <Nothing',
      '    image={Empty.PRESENTED_IMAGE_SIMPLE}',
      '  />',
      ')',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual(['axis(no-antd-empty):2', 'axis(no-antd-empty):4'])
  })

  it('allows EmptyState, the member of an Empty, and an Empty from elsewhere', () => {
    const source = [
      "import { Empty } from './elsewhere'",
      "import { Space } from 'antd'",
      'const a = <Empty />',
      'const b = <EmptyState text="a" />',
      'const c = <Space />',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([])
  })

  it('does not report a comment that names an Empty', () => {
    const source = "import { Empty } from 'antd'\n// <Empty />\nconst a = '<Empty>'\n"
    expect(lint(source, { rules })).toEqual([])
  })
})

describe('axis/no-card-panel', () => {
  const rules = { 'axis/no-card-panel': 'error' }

  it('reports each full-size Card imported from antd, also under another name', () => {
    const source = [
      "import { Card, Card as Panel } from 'antd'",
      'const a = <Card title="a" />',
      'const b = <Card size="default" />',
      'const c = <Panel />',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual(['axis(no-card-panel):2', 'axis(no-card-panel):3', 'axis(no-card-panel):4'])
  })

  it('reports a size that is not the literal small, or that a spread may override', () => {
    const source = [
      "import { Card } from 'antd'",
      'const a = <Card size={size} />',
      'const b = <Card {...props} />',
      'const c = <Card size="small" {...props} />',
      "const d = <Card size={on ? 'small' : 'default'} />",
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([
      'axis(no-card-panel):2',
      'axis(no-card-panel):3',
      'axis(no-card-panel):4',
      'axis(no-card-panel):5',
    ])
  })

  it('allows a small card, written as a string or in braces, on a later line, or after a spread', () => {
    const source = [
      "import { Card } from 'antd'",
      'const a = <Card size="small" title="a" />',
      "const b = <Card size={'small'} />",
      'const c = (',
      '  <Card',
      '    title="c"',
      '    size="small"',
      '  />',
      ')',
      'const d = <Card {...props} size="small" />',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([])
  })

  it('allows Card.Meta and Card.Grid, which are parts inside a card', () => {
    const source = 'import { Card } from \'antd\'\nconst a = <Card.Meta title="a" />\nconst b = <Card.Grid />\n'
    expect(lint(source, { rules })).toEqual([])
  })

  it('allows a Card from another source', () => {
    const source = 'import { Card } from \'./elsewhere\'\nconst a = <Card title="a" />\n'
    expect(lint(source, { rules })).toEqual([])
  })

  it('does not report a comment or a string that names a Card', () => {
    const source = "import { Card } from 'antd'\n// <Card title=\"a\" />\nconst a = '<Card>'\n"
    expect(lint(source, { rules })).toEqual([])
  })
})

describe('axis/field-label-through-axis-field', () => {
  const rules = { 'axis/field-label-through-axis-field': 'error' }
  const rule = 'axis(field-label-through-axis-field)'

  it('reports a label on Form.Item, a raw label and a legend', () => {
    const source = [
      "import { Form } from 'antd'",
      'const a = <Form.Item label="Name" name="name" />',
      'const b = <label>Name</label>',
      'const c = <legend>Name</legend>',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([`${rule}:2`, `${rule}:3`, `${rule}:4`])
  })

  it('reports a text straight before an input, or before a Suspense that wraps one', () => {
    const source = [
      "import { Input, Typography } from 'antd'",
      'const a = (',
      '  <>',
      "    <Typography.Text>{t('x')}</Typography.Text>",
      '    <Input />',
      '    <span>Name</span>',
      '    <Suspense fallback={null}>',
      '      <LazyExpressionEditor />',
      '    </Suspense>',
      '    <span>Filter</span>',
      '    <ExpressionField />',
      '  </>',
      ')',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([`${rule}:4`, `${rule}:6`, `${rule}:10`])
  })

  it('allows AxisField, a Form.Item with no label, a Button before a Select and a Checkbox with its own text', () => {
    const source = [
      "import { Button, Checkbox, Form, Input, Select, Tag, Typography } from 'antd'",
      'const a = <AxisField label="a" help="b"><Input /></AxisField>',
      'const b = <Form.Item name="a"><Input /></Form.Item>',
      'const c = (<><Button>Remove</Button><Select /></>)',
      'const d = (<><Checkbox>a</Checkbox><Checkbox>b</Checkbox></>)',
      'const e = (<><Typography.Text>a</Typography.Text><Tag>b</Tag></>)',
      '',
    ].join('\n')
    expect(lint(source, { rules })).toEqual([])
  })
})

describe('axis/no-compound-boolean-assertion', () => {
  const rules = { 'axis/no-compound-boolean-assertion': 'error' }
  const report = 'axis(no-compound-boolean-assertion)'

  it('reports a boolean matcher over && and ||', () => {
    const source = 'expect(a && b).toBe(true)\nexpect(a || b).toBe(false)\n'
    expect(lint(source, { rules, extension: 'ts' })).toEqual([`${report}:1`, `${report}:2`])
  })

  it('reports a boolean matcher over some, every, includes and has', () => {
    const source = [
      'expect(list.some(f)).toBe(true)',
      'expect(list.every(f)).toBe(true)',
      'expect(list.includes(x)).toBe(false)',
      'expect(set.has(x)).toBe(true)',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([
      `${report}:1`,
      `${report}:2`,
      `${report}:3`,
      `${report}:4`,
    ])
  })

  it('reports the other matchers that a swap would use, and .not', () => {
    const source = [
      'expect(set.has(x)).not.toBe(false)',
      'expect(set.has(x)).toEqual(true)',
      'expect(set.has(x)).toStrictEqual(false)',
      'expect(set.has(x)).toBeTruthy()',
      'expect(set.has(x)).toBeFalsy()',
      'expect.soft(set.has(x)).toBe(true)',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([
      `${report}:1`,
      `${report}:2`,
      `${report}:3`,
      `${report}:4`,
      `${report}:5`,
      `${report}:6`,
    ])
  })

  it('reports a condition inside a cast, a negation or a waitFor', () => {
    const source = [
      'expect(!set.has(x)).toBe(true)',
      'expect((a && b) as boolean).toBe(true)',
      'await waitFor(() => expect(calls.some(f)).toBe(true))',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([`${report}:1`, `${report}:2`, `${report}:3`])
  })

  it('reports a call that spans lines on the line of the matcher call', () => {
    const source = 'expect(\n  list.some((item) => item.id === 1),\n)\n  .toBe(true)\n'
    expect(lint(source, { rules, extension: 'ts' })).toHaveLength(1)
  })

  it('allows a matcher that prints values and a plain function result', () => {
    const source = [
      'expect(list).toContain(x)',
      'expect(list).not.toContain(x)',
      'expect(list.filter(f)).toEqual([])',
      'expect(isValid(x)).toBe(true)',
      'expect(set.has(x)).toBe(value)',
      'expect(a && b).toBe(value)',
      'expect(list.some(f)).toBeDefined()',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('does not report a comment or a string that names the pattern', () => {
    const source = '// expect(list.some(f)).toBe(true)\nconst a = "expect(a && b).toBe(true)"\n'
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })
})

describe('axis/exact-locators', () => {
  const rules = { 'axis/exact-locators': 'error' }
  const reported = (source, options = rules) => lint(source, { rules: options, extension: 'ts' })
  const rule = 'axis(exact-locators)'

  it('reports a string name without exact: true, also with exact: false or a flag', () => {
    const source = [
      "page.getByRole('button', { name: 'Save' })",
      "page.getByRole('button', { name: 'Save', exact: false })",
      "page.getByRole('button', { name: 'Save', exact: flag })",
      "page.getByRole('button', { name: 'Save', exact: true, ...more })",
      'page.getByRole("button", { name })',
      'page.getByRole("row", { name: `Row ${id}` })',
      '',
    ].join('\n')
    expect(reported(source)).toEqual([1, 2, 3, 4, 5, 6].map((line) => `${rule}:${line}`))
  })

  it('reports a string text without exact: true for getByLabel, getByText and getByTitle', () => {
    const source = [
      "page.getByText('x')",
      'page.getByLabel(label)',
      "page.getByLabel('x', { exact: false })",
      "page.getByTitle('x')",
      'page.getByText(`Row ${f(a, b)}`)',
      "page.getByPlaceholder('x')",
      "page.getByPlaceholder('x', { exact: false })",
      '',
    ].join('\n')
    expect(reported(source)).toEqual([1, 2, 3, 4, 5, 6, 7].map((line) => `${rule}:${line}`))
  })

  it('reports a multi-line call on the line of the call', () => {
    const source = ['await page', "  .getByRole('button', {", "    name: 'Save',", '  })', ''].join('\n')
    expect(reported(source)).toEqual([`${rule}:2`])
  })

  it('reports options and names it cannot see', () => {
    const source = [
      "function a(options) { page.getByRole('button', options) }",
      "const o = { name: 'Save' }\npage.getByRole('button', o)",
      "const name = 'Save'\npage.getByRole('button', { name })",
      "const t = 'x'\npage.getByText(t, { exact: true, ...more })",
      "page.getByRole('button', { ...more })",
      '',
    ].join('\n')
    expect(reported(source)).toEqual([`${rule}:1`, `${rule}:3`, `${rule}:5`, `${rule}:7`, `${rule}:8`])
  })

  it('allows exact: true, patterns, and getByRole with no name', () => {
    const source = [
      "page.getByRole('button', { name: 'Save', exact: true })",
      'page.getByRole("button", { name: /Save/i })',
      "page.getByRole('row', { name: new RegExp(title, 'i') })",
      'page.getByLabel(fieldLabel(label))',
      "page.getByRole('row')",
      "page.getByRole('button', { name: textPattern('k') })",
      "page.getByPlaceholder('x', { exact: true })",
      'page.getByPlaceholder(textPattern(k))',
      "page.getByRole('row', { exact: true })",
      "page.getByTitle('x', { exact: true })",
      "page.getByText('x', { 'exact': true })",
      'page.getByText(/Save/i)',
      'getByText(new RegExp(title))',
      'page.getByRole("row", { name: `Row ${id}`, exact: true })',
      '',
    ].join('\n')
    expect(reported(source)).toEqual([])
  })

  it('follows a const to a pattern or to options with exact: true', () => {
    const source = [
      "const r = /don't/\npage.getByRole('button', { name: r })",
      "const o = { name: 'Save', exact: true }\npage.getByRole('button', o)",
      "const p = new RegExp(title, 'i')\npage.getByText(p)",
      'function a() {\n  const label = fieldLabel(x)\n  page.getByLabel(label)\n}',
      '',
    ].join('\n')
    expect(reported(source)).toEqual([])
  })

  it('does not report a call named in a comment or a string, or another method', () => {
    const source = [
      "// page.getByRole('button', { name: 'z' })",
      'const s = "page.getByText(\'x\')"',
      "const t = `getByLabel('w')`",
      "page.getByRoleX('x')",
      '',
    ].join('\n')
    expect(reported(source)).toEqual([])
  })

  it('reports a dialog lookup with any quotes, and not a button named dialog', () => {
    const source = [
      "page.getByRole('dialog')",
      'page.getByRole("dialog")',
      'page.getByRole(`dialog`)',
      "page.getByRole('dialog', { name: 'X', exact: true })",
      "page.getByRole('button', { name: 'dialog', exact: true })",
      '',
    ].join('\n')
    expect(reported(source)).toEqual([1, 2, 3, 4].map((line) => `${rule}:${line}`))
  })

  it('allows a dialog lookup with allowDialogLookup', () => {
    const source = "page.getByRole('dialog')\npage.getByRole('dialog', { name: 'X', exact: true })\n"
    expect(reported(source, { 'axis/exact-locators': ['error', { allowDialogLookup: true }] })).toEqual([])
  })

  it('reports a dialog lookup under tests/e2e/specs only, with the config of tests/e2e', () => {
    const source = "export const a = (page) => page.getByRole('dialog', { name: 'X', exact: true })\n"
    const copy = path.join(folder, 'e2e')
    mkdirSync(path.join(copy, 'specs'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    // The copy sits outside tests/e2e, so the plugin is named by its path.
    writeFileSync(configFile, JSON.stringify(readConfig(path.join(webRoot, '../tests/e2e/.oxlintrc.json'))))
    writeFileSync(path.join(copy, 'specs/a.spec.ts'), source)
    writeFileSync(path.join(copy, 'helper.ts'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('specs/a.spec.ts')).toEqual([rule])
    expect(run('helper.ts')).toEqual([])
  })
})

describe('axis/platform-texts', () => {
  const english = JSON.parse(readFileSync(path.join(webRoot, '../src/Axis.Presentation/Texts/en.json'), 'utf8'))
  // Real platform texts, so that rewording one does not break the test.
  const home = english['shell.nav.home']
  const rule = 'axis(platform-texts)'
  const file = 'a.spec.ts'
  const reported = (source) => lint(source, { rules: { 'axis/platform-texts': 'error' }, extension: 'ts', name: file })

  it('reports a platform text as a getByRole name and in toHaveText', () => {
    const source = [
      `page.getByRole('button', { name: '${home}', exact: true })`,
      `await expect(locator).toHaveText('${home}')`,
      '',
    ].join('\n')
    expect(reported(source)).toEqual([`${rule}:1`, `${rule}:2`])
  })

  it('reports a platform text in each checked position', () => {
    const source = [
      `page.getByText('${home}', { exact: true })`,
      `page.getByLabel('${home}', { exact: true })`,
      `page.getByTitle('${home}', { exact: true })`,
      `page.getByPlaceholder('${home}', { exact: true })`,
      `page.getByLabel(fieldLabel('${home}'))`,
      `await expect(locator).toContainText(['x', '${home}'])`,
      `await expect(locator).toHaveAccessibleName(\`${home}\`)`,
      `await waitForDialog(page, '${home}')`,
      `await confirmDialog(page, '${home}')`,
      `const name = '${home}'\npage.getByRole('button', { name, exact: true })`,
      '',
    ].join('\n')
    expect(reported(source)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 11].map((line) => `${rule}:${line}`))
  })

  it('accepts text(), textPattern() and a text that is not a platform text', () => {
    const source = [
      "page.getByRole('button', { name: text('shell.nav.home'), exact: true })",
      "page.getByRole('button', { name: textPattern('shell.nav.home') })",
      "await expect(locator).toHaveText(text('shell.nav.home'))",
      "await waitForDialog(page, text('shell.nav.home'))",
      "page.getByText('A text that no screen of the platform shows', { exact: true })",
      `await waitForDialog(page)`,
      `await expect(locator).toHaveText(/${home}/)`,
      `await expect(page).toHaveTitle('${home}')`,
      '',
    ].join('\n')
    expect(reported(source)).toEqual([])
  })

  it('treats the text of a template with a value as built from parts', () => {
    expect(reported(`page.getByText(\`${home} \${x}\`, { exact: true })\n`)).toEqual([])
  })

  it('refuses every platform text with the plain error setting', () => {
    const source = `page.getByText('${home}', { exact: true })\n`
    expect(reported(source)).toEqual([`${rule}:1`])
  })

  it('refuses a platform text in a spec and in a helper, with the config of tests/e2e', () => {
    const source = `export const a = (page) => page.getByText('${home}', { exact: true })\n`
    const copy = path.join(folder, 'e2e-texts')
    mkdirSync(path.join(copy, 'specs'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    // The copy sits outside tests/e2e, so the plugin is named by its path.
    writeFileSync(configFile, JSON.stringify(readConfig(path.join(webRoot, '../tests/e2e/.oxlintrc.json'))))
    writeFileSync(path.join(copy, 'specs/a.spec.ts'), source)
    writeFileSync(path.join(copy, 'helper.ts'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('specs/a.spec.ts')).toEqual([rule])
    expect(run('helper.ts')).toEqual([rule])
  })

  describe('in a Vitest test', () => {
    const testFile = 'a.test.tsx'
    const reportedInTest = (source) =>
      lint(source, { rules: { 'axis/platform-texts': 'error' }, extension: 'tsx', name: testFile })

    it('refuses a platform text in a Testing Library query, a Role name and toHaveTextContent', () => {
      const source = [
        `screen.getByLabelText('${home}')`,
        `within(x).findAllByRole('button', { name: '${home}' })`,
        `expect(el).toHaveTextContent('${home}')`,
        '',
      ].join('\n')
      expect(reportedInTest(source)).toEqual([`${rule}:1`, `${rule}:2`, `${rule}:3`])
    })

    it('refuses a platform text in each query kind', () => {
      const source = [
        `screen.queryByText('${home}')`,
        `screen.getAllByTitle('${home}')`,
        `screen.findByPlaceholderText('${home}')`,
        `screen.getByDisplayValue('${home}')`,
        `screen.queryAllByAltText('${home}')`,
        `screen.getByRole('button', { name: '${home}' })`,
        '',
      ].join('\n')
      expect(reportedInTest(source)).toEqual([1, 2, 3, 4, 5, 6].map((line) => `${rule}:${line}`))
    })

    it('accepts text(), textPattern() and a Role name that is not a platform text', () => {
      const source = [
        "screen.getByRole('button', { name: text('shell.nav.home') })",
        "screen.getByText(textPattern('shell.nav.home'))",
        "expect(el).toHaveTextContent(text('shell.nav.home'))",
        "screen.getByLabelText('A label that no screen of the platform shows')",
        '',
      ].join('\n')
      expect(reportedInTest(source)).toEqual([])
    })

    it('reports a platform text in a shared helper under src/test/', () => {
      mkdirSync(path.join(folder, 'src/test'), { recursive: true })
      const rules = { 'axis/platform-texts': 'error' }
      const source = `screen.getByLabelText('${home}')\n`
      expect(lint(source, { rules, extension: 'tsx', name: 'src/test/helper.tsx' })).toEqual([`${rule}:1`])
    })
  })
})

describe('axis/no-platform-text-catalogue', () => {
  const rules = { 'axis/no-platform-text-catalogue': 'error' }
  const rule = 'axis(no-platform-text-catalogue)'

  it('refuses a platform text key mapped to a written-out text, quoted or bracketed', () => {
    const source = "const a = { 'shell.nav.home': 'Home' }\nconst b = { ['shell.nav.home']: `Home` }\n"
    expect(lint(source, { rules, extension: 'tsx', name: 'a.test.tsx' })).toEqual([`${rule}:1`, `${rule}:2`])
  })

  it('accepts an application key, a text() value, a variable key and a template with an expression', () => {
    const source = [
      "const a = { 'note.title': 'Title' }",
      "const b = { 'shell.nav.home': text('shell.nav.home') }",
      "const key: TextKey = 'shell.nav.home'",
      "const c = { [key]: 'Night' }",
      "const d = { 'shell.nav.home': `${x}` }",
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'tsx', name: 'b.test.tsx' })).toEqual([])
  })
})

describe('axis/no-sleep', () => {
  const rules = { 'axis/no-sleep': 'error' }

  it('reports a sleep built on a promise and setTimeout', () => {
    const source = [
      'await new Promise((resolve) => setTimeout(resolve, 50))',
      "new Promise((r) => setTimeout(() => r('pending'), 0))",
      'function pause(ms) {',
      '  return new Promise((r) => window.setTimeout(r, ms))',
      '}',
      'await act(() => new Promise(function (r) { globalThis.setTimeout(r, 0) }))',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([
      'axis(no-sleep):1',
      'axis(no-sleep):2',
      'axis(no-sleep):4',
      'axis(no-sleep):6',
    ])
  })

  it('reports a sleep from node:timers/promises under any local name', () => {
    const source = "import { setTimeout as sleep } from 'node:timers/promises'\nawait sleep(10)\n"
    expect(lint(source, { rules, extension: 'ts' })).toEqual(['axis(no-sleep):2'])
  })

  it('allows a timer that a component starts', () => {
    const source = 'useEffect(() => {\n  setTimeout(() => setWidth(1), 400)\n}, [])\n'
    expect(lint(source, { rules })).toEqual([])
  })

  it('allows fake timers, a comment and a string that name setTimeout', () => {
    const source =
      "// await new Promise((r) => setTimeout(r, 5))\nconst a = 'setTimeout'\nawait vi.advanceTimersByTimeAsync(400)\n"
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })
})

describe('axis/wait-for-state', () => {
  const rules = { 'axis/wait-for-state': 'error' }

  it('reports a fixed wait on a page or a frame, optional or not', () => {
    const source = [
      'await page.waitForTimeout(100)',
      'await frame.waitForTimeout(5)',
      'await page?.waitForTimeout(1)',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([
      'axis(wait-for-state):1',
      'axis(wait-for-state):2',
      'axis(wait-for-state):3',
    ])
  })

  it('reports a fixed wait written with a string key', () => {
    expect(lint("await page['waitForTimeout'](100)\n", { rules, extension: 'ts' })).toEqual(['axis(wait-for-state):1'])
  })

  it('allows a wait for an event, a response or a retrying assertion', () => {
    const source = [
      "await page.waitForEvent('download')",
      'await page.waitForResponse(() => true)',
      'await expect(x).toBeVisible()',
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('does not report a comment or a string that names waitForTimeout', () => {
    const source = "// await page.waitForTimeout(100)\nconst a = 'waitForTimeout'\n"
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('reports a fixed wait in a spec and in a helper, with the config of tests/e2e', () => {
    const source = 'export const pause = (page) => page.waitForTimeout(100)\n'
    const copy = path.join(folder, 'e2e-wait')
    mkdirSync(path.join(copy, 'specs'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    // The copy sits outside tests/e2e, so the plugin is named by its path.
    writeFileSync(configFile, JSON.stringify(readConfig(path.join(webRoot, '../tests/e2e/.oxlintrc.json'))))
    writeFileSync(path.join(copy, 'specs/a.spec.ts'), source)
    writeFileSync(path.join(copy, 'helper.ts'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('specs/a.spec.ts')).toEqual(['axis(wait-for-state)'])
    expect(run('helper.ts')).toEqual(['axis(wait-for-state)'])
  })

  it('reports a branch on a read in an if, a ternary, a loop and a do-while', () => {
    const source = [
      'if (await x.isVisible()) {}',
      'const a = (await x.count()) > 0 ? 1 : 2',
      'while (!(await x.isHidden())) {}',
      'for (let i = 0; (await next.count()) > 0; i++) {}',
      'do {} while (await x.isVisible())',
      "test('t', async () => { if (await x.isVisible()) {} })",
      "if (await x['isHidden']()) {}",
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((line) => `axis(wait-for-state):${line}`),
    )
  })

  it('allows a retrying assertion, a read inside toPass or expect.poll, and a read that is not a branch', () => {
    const source = [
      'await expect(x).toBeVisible()',
      'await expect(x).toHaveCount(0)',
      'await expect(async () => {',
      '  if (await x.isVisible()) await x.click()',
      '}).toPass()',
      'await expect.poll(async () => ((await x.count()) > 0 ? 1 : 0)).toBe(1)',
      'const n = await x.count()',
      "if (state === 'vietnamese') {}",
      '',
    ].join('\n')
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('does not report a comment or a string that names a branch on a read', () => {
    const source = "// if (await x.isVisible()) {}\nconst s = 'if (await x.count() > 0) {}'\n"
    expect(lint(source, { rules, extension: 'ts' })).toEqual([])
  })

  it('reports a branch on a read in a spec and in a helper, with the config of tests/e2e', () => {
    const source = 'export const pick = async (x) => ((await x.isVisible()) ? 1 : 2)\n'
    const copy = path.join(folder, 'e2e-read')
    mkdirSync(path.join(copy, 'specs'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    // The copy sits outside tests/e2e, so the plugin is named by its path.
    writeFileSync(configFile, JSON.stringify(readConfig(path.join(webRoot, '../tests/e2e/.oxlintrc.json'))))
    writeFileSync(path.join(copy, 'specs/a.spec.ts'), source)
    writeFileSync(path.join(copy, 'helper.ts'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('specs/a.spec.ts')).toEqual(['axis(wait-for-state)'])
    expect(run('helper.ts')).toEqual(['axis(wait-for-state)'])
  })
})

describe('the rules of web/.oxlintrc.json', () => {
  const realConfig = readConfig(path.join(webRoot, '.oxlintrc.json'))

  it('reports a write to innerHTML and not a comment that names it', () => {
    const source = 'const el = document.body\nel.innerHTML = value\n// el.innerHTML = value\nconst a = "innerHTML"\n'
    expect(lint(source, { config: realConfig, extension: 'ts' })).toEqual(['eslint(no-restricted-properties):2'])
  })

  it('reports a restricted property reached through a variable key', () => {
    expect(
      lint('const el = document.body\nel["inner" + "HTML"] = value\n', { config: realConfig, extension: 'ts' }),
    ).toEqual(['axis(no-computed-key-write):2'])
  })

  it('refuses an Alert outside AxisAlert.tsx and allows it inside', () => {
    const copy = path.join(folder, 'real-config')
    mkdirSync(path.join(copy, 'src/platform'), { recursive: true })
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const source = 'import { Alert } from \'antd\'\nexport function Page() {\n  return <Alert title="x" />\n}\n'
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/platform/AxisAlert.tsx'), source)
    writeFileSync(path.join(copy, 'src/pages/Other.tsx'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('src/platform/AxisAlert.tsx')).toEqual([])
    expect(run('src/pages/Other.tsx')).toEqual(['axis(no-antd-alert)'])
  })

  it('refuses an Empty outside EmptyState.tsx and allows it inside', () => {
    const copy = path.join(folder, 'real-config-empty')
    mkdirSync(path.join(copy, 'src/platform'), { recursive: true })
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const source = "import { Empty } from 'antd'\nexport function Page() {\n  return <Empty />\n}\n"
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/platform/EmptyState.tsx'), source)
    writeFileSync(path.join(copy, 'src/pages/Other.tsx'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('src/platform/EmptyState.tsx')).toEqual([])
    expect(run('src/pages/Other.tsx')).toEqual(['axis(no-antd-empty)'])
  })

  it('refuses a hand-drawn field label outside the sign-in pages and allows it inside', () => {
    const copy = path.join(folder, 'real-config-labels')
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    mkdirSync(path.join(copy, 'src/identitySignIn'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const source = [
      "import { Input } from 'antd'",
      'export function Editor() {',
      '  return (',
      '    <>',
      '      <span>Name</span>',
      '      <Input />',
      '    </>',
      '  )',
      '}',
      '',
    ].join('\n')
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/pages/Editor.tsx'), source)
    writeFileSync(path.join(copy, 'src/identitySignIn/SignIn.tsx'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('src/pages/Editor.tsx')).toEqual(['axis(field-label-through-axis-field)'])
    expect(run('src/identitySignIn/SignIn.tsx')).toEqual([])
  })

  it('refuses a full-size card in a page or a console monitor and allows it in a page test or elsewhere', () => {
    const copy = path.join(folder, 'real-config-cards')
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    mkdirSync(path.join(copy, 'src/platform'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const source = 'import { Card } from \'antd\'\nexport function Panel() {\n  return <Card title="x" />\n}\n'
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/pages/Panel.tsx'), source)
    writeFileSync(path.join(copy, 'src/pages/Panel.test.tsx'), source)
    writeFileSync(path.join(copy, 'src/platform/ConsoleMonitor.tsx'), source)
    writeFileSync(path.join(copy, 'src/platform/Chart.tsx'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('src/pages/Panel.tsx')).toEqual(['axis(no-card-panel)'])
    expect(run('src/pages/Panel.test.tsx')).toEqual([])
    expect(run('src/platform/ConsoleMonitor.tsx')).toEqual(['axis(no-card-panel)'])
    expect(run('src/platform/Chart.tsx')).toEqual([])
  })

  it('refuses a compound boolean assertion in a test file', () => {
    const source = 'expect(list.some(f)).toBe(true)\n'
    expect(lint(source, { config: realConfig, extension: 'test.tsx' })).toEqual([
      'axis(no-compound-boolean-assertion):1',
    ])
  })

  it('refuses a sleep in a test file and allows it in a shared test helper', () => {
    const copy = path.join(folder, 'real-config-sleep')
    mkdirSync(path.join(copy, 'src/test'), { recursive: true })
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const source = 'export const pause = () => new Promise((resolve) => setTimeout(resolve, 5))\n'
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/pages/Page.test.tsx'), source)
    writeFileSync(path.join(copy, 'src/pages/helper.test.ts'), source)
    writeFileSync(path.join(copy, 'src/test/setup.ts'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      ).diagnostics.map((diagnostic) => diagnostic.code)
    expect(run('src/pages/Page.test.tsx')).toEqual(['axis(no-sleep)'])
    expect(run('src/pages/helper.test.ts')).toEqual(['axis(no-sleep)'])
    expect(run('src/test/setup.ts')).toEqual([])
  })

  it('refuses a platform text catalogue in a test file or a shared helper and allows it in production code', () => {
    const copy = path.join(folder, 'real-config-catalogue')
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    mkdirSync(path.join(copy, 'src/test'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const source = "const t = { 'shell.nav.home': 'Home' }\n"
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/pages/Page.test.tsx'), source)
    writeFileSync(path.join(copy, 'src/test/helper.ts'), source)
    writeFileSync(path.join(copy, 'src/pages/Page.tsx'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      )
        .diagnostics.filter((diagnostic) => diagnostic.code === 'axis(no-platform-text-catalogue)')
        .map((diagnostic) => diagnostic.code)
    expect(run('src/pages/Page.test.tsx')).toEqual(['axis(no-platform-text-catalogue)'])
    expect(run('src/test/helper.ts')).toEqual(['axis(no-platform-text-catalogue)'])
    expect(run('src/pages/Page.tsx')).toEqual([])
  })

  it('refuses a written-out platform text in a test file or a shared helper and allows it in production code', () => {
    const copy = path.join(folder, 'real-config-platform-texts')
    mkdirSync(path.join(copy, 'src/pages'), { recursive: true })
    mkdirSync(path.join(copy, 'src/test'), { recursive: true })
    const configFile = path.join(copy, '.oxlintrc.json')
    const home = JSON.parse(readFileSync(path.join(webRoot, '../src/Axis.Presentation/Texts/en.json'), 'utf8'))[
      'shell.nav.home'
    ]
    const source = `screen.getByText('${home}')\n`
    writeFileSync(configFile, JSON.stringify(realConfig))
    writeFileSync(path.join(copy, 'src/pages/Page.test.tsx'), source)
    writeFileSync(path.join(copy, 'src/test/helper.ts'), source)
    writeFileSync(path.join(copy, 'src/pages/Page.tsx'), source)
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: copy, encoding: 'utf8' }).stdout,
      )
        .diagnostics.filter((diagnostic) => diagnostic.code === 'axis(platform-texts)')
        .map((diagnostic) => diagnostic.code)
    expect(run('src/pages/Page.test.tsx')).toEqual(['axis(platform-texts)'])
    expect(run('src/test/helper.ts')).toEqual(['axis(platform-texts)'])
    expect(run('src/pages/Page.tsx')).toEqual([])
  })

  it('refuses a Descriptions imported from antd, since a list of facts is a TermList', () => {
    const source = "import { Descriptions } from 'antd'\nconst a = 1\n"
    expect(lint(source, { config: realConfig, extension: 'ts' })).toEqual(['eslint(no-restricted-imports):1'])
  })

  it('reports Object.assign, DOMParser and a Table imported from antd', () => {
    const source = "import { Table } from 'antd'\nObject.assign({}, a)\nnew DOMParser()\n"
    expect(lint(source, { config: realConfig, extension: 'ts' }).sort()).toEqual([
      'eslint(no-restricted-globals):3',
      'eslint(no-restricted-imports):1',
      'eslint(no-restricted-properties):2',
    ])
  })
})

describe('disable comments', () => {
  const config = { jsPlugins: [plugin], rules: { 'axis/no-antd-button': 'error' } }
  const args = ['--report-unused-disable-directives']

  it('lets a disable comment with a reason allow its line', () => {
    const source =
      "import { Button } from 'antd'\n// oxlint-disable-next-line axis/no-antd-button -- Predates AxisButton.\nconst a = <Button>a</Button>\n"
    expect(lint(source, { config, args })).toEqual([])
  })

  it('fails a disable comment that its line no longer needs', () => {
    const source =
      '// oxlint-disable-next-line axis/no-antd-button -- Predates AxisButton.\nconst a = <AxisButton>a</AxisButton>\n'
    const reported = lint(source, { config, args })
    expect(reported).toHaveLength(1)
    expect(reported[0]).toMatch(/:1$/)
  })
})

describe('overrides', () => {
  const config = {
    jsPlugins: [plugin],
    rules: { 'axis/no-prototype-write': 'error' },
    overrides: [{ files: ['allowed/**'], rules: { 'axis/no-prototype-write': 'off' } }],
  }

  it('turns off one rule for one file', () => {
    const source = 'Foo.prototype.bar = 1\n'
    const configFile = path.join(folder, 'overrides.json')
    writeFileSync(path.join(folder, 'other.ts'), source)
    writeFileSync(configFile, JSON.stringify(config))
    const run = (file) =>
      JSON.parse(
        spawnSync(oxlint, ['-c', configFile, '--format', 'json', file], { cwd: folder, encoding: 'utf8' }).stdout,
      ).diagnostics
    expect(run('other.ts')).toHaveLength(1)
    mkdirSync(path.join(folder, 'allowed'))
    writeFileSync(path.join(folder, 'allowed/file.ts'), source)
    expect(run('allowed/file.ts')).toHaveLength(0)
  })
})

/** Reads a JSON file that has whole-line // comments, as oxlint does. */
function readConfig(file) {
  const lines = readFileSync(file, 'utf8').split('\n')
  const config = JSON.parse(lines.filter((line) => !line.trim().startsWith('//')).join('\n'))
  // The fixtures live outside web/, so the plugin is named by its path.
  return { ...config, jsPlugins: [plugin] }
}
