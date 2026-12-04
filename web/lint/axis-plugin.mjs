// Axis's lint rules, run by oxlint through `jsPlugins`. The rules for the SPA's source are on in
// web/.oxlintrc.json, which includes no-compound-boolean-assertion for the Vitest files. The rules for the end-to-end
// tests, exact-locators, platform-texts and wait-for-state, are on in tests/e2e/.oxlintrc.json. platform-texts is also
// on for the Vitest files and src/test/ in web/.oxlintrc.json, with a baseline of the texts those tests still write out.
// no-platform-text-catalogue is on for the same files, with no baseline.
//
// They are written against ESLint's rule API only, so ESLint can run them if oxlint's JS plugins change.
// Each rule reads the syntax tree, so a comment or a string that names a forbidden call is not reported.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const isString = (node) => node?.type === 'Literal' && typeof node.value === 'string'
const isLiteralKey = (node) =>
  node?.type === 'Literal' && (typeof node.value === 'string' || typeof node.value === 'number')
const propertyName = (node) => (node?.type === 'Identifier' && !node.computed ? node.name : undefined)

// Whether the expression ends in `.prototype`, as `Foo.prototype` or `a.b.prototype`.
function endsInPrototype(node) {
  return node?.type === 'MemberExpression' && !node.computed && propertyName(node.property) === 'prototype'
}

// Whether a member chain passes through `.prototype`, as in `Foo.prototype.bar` or `Foo.prototype[name]`.
function passesThroughPrototype(node) {
  for (let current = node; current?.type === 'MemberExpression'; current = current.object) {
    if (endsInPrototype(current)) return true
  }
  return false
}

const noSrcdoc = {
  meta: {
    type: 'problem',
    messages: { srcdoc: 'An iframe srcdoc writes raw HTML. Render the value as text.' },
    schema: [],
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name?.type === 'JSXIdentifier' && (node.name.name === 'srcDoc' || node.name.name === 'srcdoc')) {
          context.report({ node, messageId: 'srcdoc' })
        }
      },
    }
  },
}

const noComputedKeyWrite = {
  meta: {
    type: 'problem',
    messages: {
      computedKey:
        'A write to a computed key is open to prototype pollution. Use setOwn from web/src/platform/ownProperty.ts or a Map.',
    },
    schema: [],
  },
  create(context) {
    return {
      AssignmentExpression(node) {
        const target = node.left
        if (target.type !== 'MemberExpression' || !target.computed || isLiteralKey(target.property)) return
        // A write into a prototype is reported by no-prototype-write.
        if (endsInPrototype(target.object)) return
        context.report({ node, messageId: 'computedKey' })
      },
    }
  },
}

const noPrototypeWrite = {
  meta: {
    type: 'problem',
    messages: {
      write: 'A write into a prototype changes every object that uses it.',
      define: 'defineProperty on a prototype changes every object that uses it.',
      proto: 'A __proto__ key in an object literal sets its prototype.',
    },
    schema: [],
  },
  create(context) {
    return {
      AssignmentExpression(node) {
        if (passesThroughPrototype(node.left)) context.report({ node, messageId: 'write' })
      },
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.computed) return
        const owner = callee.object.type === 'Identifier' ? callee.object.name : undefined
        const name = propertyName(callee.property)
        const defines =
          (owner === 'Object' && (name === 'defineProperty' || name === 'defineProperties')) ||
          (owner === 'Reflect' && name === 'defineProperty')
        if (defines && endsInPrototype(node.arguments[0])) context.report({ node, messageId: 'define' })
      },
      ObjectExpression(node) {
        for (const property of node.properties) {
          if (property.type !== 'Property' || property.computed || property.shorthand) continue
          const key = property.key
          if (
            (key.type === 'Identifier' && key.name === '__proto__') ||
            (key.type === 'Literal' && key.value === '__proto__')
          ) {
            context.report({ node: property, messageId: 'proto' })
          }
        }
      },
    }
  },
}

// `allowed` names the elements of the component that the rule lets through.
const noAntdComponent = (component, message, allowed = () => false) => ({
  meta: {
    type: 'problem',
    messages: { component: message },
    schema: [],
  },
  create(context) {
    const names = new Set()
    return {
      ImportDeclaration(node) {
        if (node.source.value !== 'antd') return
        for (const specifier of node.specifiers) {
          if (
            specifier.type === 'ImportSpecifier' &&
            (specifier.imported.name ?? specifier.imported.value) === component
          ) {
            names.add(specifier.local.name)
          }
        }
      },
      JSXOpeningElement(node) {
        if (node.name?.type === 'JSXIdentifier' && names.has(node.name.name) && !allowed(node))
          context.report({ node, messageId: 'component' })
      },
    }
  },
})

// A card with size="small" is an item in a list, such as a widget's placeholder on the page canvas. The last size or
// spread wins, as it does in React, so a size that comes from a spread, a variable or a condition is not small.
const isSmallCard = (node) => {
  const last = node.attributes.findLast(
    (attribute) => attribute.type === 'JSXSpreadAttribute' || attribute.name?.name === 'size',
  )
  if (last?.type !== 'JSXAttribute') return false
  const value = last.value
  return (
    (isString(value) && value.value === 'small') ||
    (value?.type === 'JSXExpressionContainer' && isString(value.expression) && value.expression.value === 'small')
  )
}

const noAntdButton = noAntdComponent('Button', 'Use AxisButton with a role, not the Button of antd.')
const noAntdAlert = noAntdComponent('Alert', 'Use AxisAlert with a kind, not the Alert of antd.')
const noAntdTag = noAntdComponent('Tag', 'Use StatusTag with a tone, not the Tag of antd.')
const noAntdEmpty = noAntdComponent('Empty', 'Use EmptyState, not the Empty of antd.')
// A page's parts sit a rule apart, so a page draws its panels through SectionParts, see docs/reference/shell.md#layout.
const noCardPanel = noAntdComponent(
  'Card',
  'A full-size Card draws a page panel. Draw the part through SectionPart, or give an item in a list size="small".',
  isSmallCard,
)

// A field label drawn through AxisField, see docs/reference/frontend.md#platform-field-help.
const antdInputs = new Set([
  'AutoComplete',
  'Cascader',
  'Checkbox',
  'ColorPicker',
  'DatePicker',
  'Input',
  'InputNumber',
  'Mentions',
  'Radio',
  'Rate',
  'Segmented',
  'Select',
  'Slider',
  'Switch',
  'TimePicker',
  'Transfer',
  'TreeSelect',
  'Upload',
])
const axisInputs = new Set([
  'ReferencePicker',
  'ExpressionEditor',
  'LazyExpressionEditor',
  'ExpressionField',
  'FieldInput',
  'FileInput',
])
const textElements = new Set(['span', 'div', 'p', 'strong'])
const typographyTexts = new Set(['Text', 'Title', 'Paragraph'])
const bareTexts = new Set(['Text', 'Title'])

const isLabelAttribute = (attribute) => attribute.type === 'JSXAttribute' && attribute.name?.name === 'label'
const isTextChild = (child) =>
  child.type === 'JSXText' ||
  (child.type === 'JSXExpressionContainer' &&
    child.expression.type !== 'JSXElement' &&
    child.expression.type !== 'JSXFragment')
const isSkippedChild = (child) =>
  (child.type === 'JSXText' && child.value.trim() === '') ||
  (child.type === 'JSXExpressionContainer' && child.expression.type === 'JSXEmptyExpression')

const fieldLabelThroughAxisField = {
  meta: {
    type: 'problem',
    messages: {
      formItemLabel: 'Draw a field label through AxisField, not a label on Form.Item.',
      rawLabel: 'Draw a field label through AxisField or AxisFieldGroup, not a raw <label> or <legend>.',
      textBeforeInput: 'A text before an input is a hand-drawn label. Draw the field through AxisField.',
    },
    schema: [],
  },
  create(context) {
    const formNames = new Set()
    const typographyNames = new Set()
    const inputNames = new Set()

    const isInputName = (name) => {
      if (name.type === 'JSXIdentifier') return inputNames.has(name.name) || axisInputs.has(name.name)
      return (
        name.type === 'JSXMemberExpression' && name.object.type === 'JSXIdentifier' && inputNames.has(name.object.name)
      )
    }
    const isInput = (element) => {
      const name = element.openingElement.name
      if (isInputName(name)) return true
      return (
        name.type === 'JSXIdentifier' &&
        name.name === 'Suspense' &&
        element.children.some((child) => child.type === 'JSXElement' && isInputName(child.openingElement.name))
      )
    }
    const isText = (element) => {
      const name = element.openingElement.name
      const named = name.type === 'JSXIdentifier' && (textElements.has(name.name) || bareTexts.has(name.name))
      const typography =
        name.type === 'JSXMemberExpression' &&
        name.object.type === 'JSXIdentifier' &&
        typographyNames.has(name.object.name) &&
        typographyTexts.has(name.property.name)
      return (named || typography) && element.children.length > 0 && element.children.every(isTextChild)
    }

    function checkChildren(node) {
      const children = node.children.filter((child) => !isSkippedChild(child))
      for (let index = 0; index < children.length - 1; index++) {
        const [first, second] = [children[index], children[index + 1]]
        if (first.type === 'JSXElement' && second.type === 'JSXElement' && isText(first) && isInput(second))
          context.report({ node: first, messageId: 'textBeforeInput' })
      }
    }

    return {
      ImportDeclaration(node) {
        if (node.source.value !== 'antd') return
        for (const specifier of node.specifiers) {
          if (specifier.type !== 'ImportSpecifier') continue
          const imported = specifier.imported.name ?? specifier.imported.value
          if (imported === 'Form') formNames.add(specifier.local.name)
          else if (imported === 'Typography') typographyNames.add(specifier.local.name)
          else if (antdInputs.has(imported)) inputNames.add(specifier.local.name)
        }
      },
      JSXOpeningElement(node) {
        const name = node.name
        if (name.type === 'JSXMemberExpression') {
          if (
            name.object.type === 'JSXIdentifier' &&
            formNames.has(name.object.name) &&
            name.property.name === 'Item' &&
            node.attributes.some(isLabelAttribute)
          )
            context.report({ node, messageId: 'formItemLabel' })
        } else if (name.type === 'JSXIdentifier' && (name.name === 'label' || name.name === 'legend')) {
          context.report({ node, messageId: 'rawLabel' })
        }
      },
      JSXElement: checkChildren,
      JSXFragment: checkChildren,
    }
  },
}

const locatorMethods = new Set(['getByRole', 'getByLabel', 'getByText', 'getByTitle', 'getByPlaceholder'])
const wrappers = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'])
const scopes = new Set(['BlockStatement', 'StaticBlock', 'Program'])
const maxHops = 5

// Follows a `const` variable to the value it holds, through enclosing blocks, and returns any other node as it is.
function resolve(node, hops = 0) {
  let current = node
  while (current && wrappers.has(current.type)) current = current.expression
  if (current?.type !== 'Identifier' || hops >= maxHops) return current
  for (let scope = current.parent; scope; scope = scope.parent) {
    if (!scopes.has(scope.type)) continue
    for (const statement of scope.body) {
      if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') continue
      const declarator = statement.declarations.find(
        (item) => item.id?.type === 'Identifier' && item.id.name === current.name && item.init,
      )
      if (declarator) return resolve(declarator.init, hops + 1)
    }
  }
  return current
}

// A regular expression, new RegExp(...), fieldLabel(...) or textPattern(...), which state on purpose how much they match.
function isPattern(node) {
  const value = resolve(node)
  if (value?.type === 'Literal') return Boolean(value.regex)
  if ((value?.type === 'NewExpression' || value?.type === 'CallExpression') && value.callee?.type === 'Identifier') {
    return (
      value.callee.name === 'RegExp' ||
      (value.type === 'CallExpression' && (value.callee.name === 'fieldLabel' || value.callee.name === 'textPattern'))
    )
  }
  return false
}

const keyIs = (property, name) =>
  property.type === 'Property' &&
  !property.computed &&
  (property.key?.name === name || (property.key?.type === 'Literal' && property.key.value === name))

// The last property of an object literal with the key, so that an earlier duplicate does not count.
const lastProperty = (object, name) => object.properties.findLast((property) => keyIs(property, name))

const exactIsTrue = (options) => {
  const object = resolve(options)
  if (object?.type !== 'ObjectExpression') return false
  const property = lastProperty(object, 'exact')
  const after = property ? object.properties.slice(object.properties.indexOf(property) + 1) : []
  return (
    property !== undefined &&
    !after.some((item) => item.type === 'SpreadElement') &&
    property.value.type === 'Literal' &&
    property.value.value === true
  )
}

const isDialogName = (node) =>
  (node?.type === 'Literal' && node.value === 'dialog') ||
  (node?.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis[0]?.value.cooked === 'dialog')

// A Playwright locator that takes a string name or text matches it exactly, see docs/testing.md#rules-for-tests.
const exactLocators = {
  meta: {
    type: 'problem',
    messages: {
      looseName:
        'A string name without exact: true can match the wrong element. Add exact: true or use a regular expression.',
      hiddenOptions: 'The rule cannot see the options of this locator. Write them as an object literal or a const.',
      dialog: 'Reach a dialog through waitForDialog or confirmDialog in tests/e2e/dialogs.ts.',
    },
    schema: [{ type: 'object', properties: { allowDialogLookup: { type: 'boolean' } }, additionalProperties: false }],
  },
  create(context) {
    const allowDialogLookup = context.options[0]?.allowDialogLookup === true
    return {
      CallExpression(node) {
        const callee = node.callee
        const method =
          callee.type === 'Identifier'
            ? callee.name
            : callee.type === 'MemberExpression' && !callee.computed
              ? propertyName(callee.property)
              : undefined
        if (!method || !locatorMethods.has(method)) return
        const [first, second] = node.arguments
        // A chained call reports on the method, so the line is the one that names it.
        const target = callee.type === 'MemberExpression' ? callee.property : callee

        if (method !== 'getByRole') {
          if (first && !isPattern(first) && !exactIsTrue(second))
            context.report({ node: target, messageId: 'looseName' })
          return
        }

        if (!allowDialogLookup && isDialogName(resolve(first))) context.report({ node: target, messageId: 'dialog' })
        if (!second) return
        const options = resolve(second)
        if (options?.type !== 'ObjectExpression') {
          context.report({ node: target, messageId: 'hiddenOptions' })
          return
        }
        const name = lastProperty(options, 'name')
        const spreadAfterName = options.properties
          .slice(name ? options.properties.indexOf(name) + 1 : 0)
          .some((item) => item.type === 'SpreadElement')
        if (spreadAfterName) context.report({ node: target, messageId: 'hiddenOptions' })
        else if (name && !isPattern(name.value) && !exactIsTrue(options))
          context.report({ node: target, messageId: 'looseName' })
      },
    }
  },
}

const booleanMatchers = new Set(['toBe', 'toEqual', 'toStrictEqual'])
const truthMatchers = new Set(['toBeTruthy', 'toBeFalsy'])
const matcherModifiers = new Set(['not', 'resolves', 'rejects'])
const conditionMethods = new Set(['some', 'every', 'includes', 'has'])

// The call of `expect(...)` or `expect.soft(...)` that a matcher chain such as `expect(x).not.` starts from.
function expectCall(node) {
  let current = node
  while (
    current?.type === 'MemberExpression' &&
    !current.computed &&
    matcherModifiers.has(propertyName(current.property))
  ) {
    current = current.object
  }
  if (current?.type !== 'CallExpression') return undefined
  const callee = current.callee
  const isExpect =
    (callee.type === 'Identifier' && callee.name === 'expect') ||
    (callee.type === 'MemberExpression' &&
      !callee.computed &&
      callee.object.type === 'Identifier' &&
      callee.object.name === 'expect' &&
      propertyName(callee.property) === 'soft')
  return isExpect ? current : undefined
}

// Whether the value is `a && b`, `a || b` or a call to `.some(`, `.every(`, `.includes(` or `.has(`, through casts and `!`.
function isCompoundCondition(node) {
  let current = node
  while (current && (wrappers.has(current.type) || (current.type === 'UnaryExpression' && current.operator === '!'))) {
    current = current.type === 'UnaryExpression' ? current.argument : current.expression
  }
  if (current?.type === 'ChainExpression') current = current.expression
  if (current?.type === 'LogicalExpression') return current.operator === '&&' || current.operator === '||'
  return (
    current?.type === 'CallExpression' &&
    current.callee.type === 'MemberExpression' &&
    !current.callee.computed &&
    conditionMethods.has(propertyName(current.callee.property))
  )
}

// A boolean matcher over a compound condition fails with only "expected true", see docs/testing.md#rules-for-tests.
const noCompoundBooleanAssertion = {
  meta: {
    type: 'problem',
    messages: {
      compound:
        'expect(<compound condition>).toBe(true|false) fails with only "expected true". Assert on the values, such as toContain or toEqual over a filter.',
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.computed) return
        const matcher = propertyName(callee.property)
        const [argument] = node.arguments
        const isBoolean =
          booleanMatchers.has(matcher) && argument?.type === 'Literal' && typeof argument.value === 'boolean'
        if (!isBoolean && !truthMatchers.has(matcher)) return
        const subject = expectCall(callee.object)?.arguments[0]
        if (isCompoundCondition(subject)) context.report({ node, messageId: 'compound' })
      },
    }
  },
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

// The platform texts of the SPA, read once from en.json: each value with its first key, and the set of keys.
const platformEnglish = JSON.parse(readFileSync(path.join(repoRoot, 'src/Axis.Presentation/Texts/en.json'), 'utf8'))
const platformTexts = new Map()
for (const [key, value] of Object.entries(platformEnglish)) {
  if (typeof value === 'string' && !platformTexts.has(value)) platformTexts.set(value, key)
}
const platformKeys = new Set(Object.keys(platformEnglish))

const baselines = new Map()
// The texts that each file may still write out, by the file's path from the baseline's folder.
function readBaseline(file) {
  if (!baselines.has(file)) baselines.set(file, JSON.parse(readFileSync(file, 'utf8')))
  return baselines.get(file)
}

// The string a literal or a template with no value holds.
const stringValue = (node) =>
  isString(node)
    ? node.value
    : node?.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis[0]?.value.cooked
      : undefined

const textLocators = new Set(['getByText', 'getByLabel', 'getByTitle', 'getByPlaceholder', 'fieldLabel'])
// A Testing Library query such as screen.getByLabelText or within(x).findAllByRole, with its kind as the third group.
const testingLibraryQuery = /^(get|query|find)(All)?By(Role|Text|LabelText|Title|PlaceholderText|DisplayValue|AltText)$/
const textAssertions = new Set(['toHaveText', 'toContainText', 'toHaveAccessibleName', 'toHaveTextContent'])
const dialogHelpers = new Set(['waitForDialog', 'confirmDialog'])

// A platform text is taken by its key through text() or textPattern(), see docs/testing.md#rules-for-tests.
const platformTextsRule = {
  meta: {
    type: 'problem',
    messages: {
      platformText:
        '"{{text}}" is a platform text ({{key}}). Use text() or textPattern() from tests/e2e/texts.ts or web/src/test/texts.ts.',
      staleBaseline:
        '"{{text}}" is listed for this file in the platform texts baseline but no longer used. Remove it from the baseline.',
    },
    schema: [{ type: 'object', properties: { baseline: { type: 'string' } }, additionalProperties: false }],
  },
  create(context) {
    const option = context.options[0]?.baseline
    const baselineFile = option === undefined ? undefined : path.resolve(repoRoot, option)
    const key = baselineFile
      ? path.relative(path.dirname(baselineFile), path.resolve(context.filename)).split(path.sep).join('/')
      : undefined
    const entries = baselineFile ? readBaseline(baselineFile) : {}
    const listed = new Set(key !== undefined && Object.hasOwn(entries, key) ? entries[key] : [])
    const used = new Set()

    function check(node) {
      const value = stringValue(resolve(node))
      if (value === undefined || !platformTexts.has(value)) return
      used.add(value)
      if (!listed.has(value))
        context.report({ node, messageId: 'platformText', data: { text: value, key: platformTexts.get(value) } })
    }

    return {
      CallExpression(node) {
        const callee = node.callee
        const method =
          callee.type === 'Identifier'
            ? callee.name
            : callee.type === 'MemberExpression' && !callee.computed
              ? propertyName(callee.property)
              : undefined
        if (!method) return
        const [first, second] = node.arguments
        const query = testingLibraryQuery.exec(method)
        if (method === 'getByRole' || query?.[3] === 'Role') {
          const options = resolve(second)
          if (options?.type !== 'ObjectExpression') return
          const name = lastProperty(options, 'name')
          if (name) check(name.value)
        } else if (textLocators.has(method) || query) {
          if (first) check(first)
        } else if (textAssertions.has(method)) {
          const expected = resolve(first)
          if (expected?.type === 'ArrayExpression') {
            for (const element of expected.elements) if (element) check(element)
          } else if (first) check(first)
        } else if (dialogHelpers.has(method)) {
          if (second) check(second)
        }
      },
      'Program:exit'(node) {
        for (const value of listed) {
          if (!used.has(value)) context.report({ node, messageId: 'staleBaseline', data: { text: value } })
        }
      },
    }
  },
}

// A Vitest test or shared helper maps no platform text key to a written-out text, see docs/testing.md#rules-for-tests.
// A key held in a variable is the way to write a deliberate override, so only a literal key is checked. The rule has
// no baseline.
const noPlatformTextCatalogue = {
  meta: {
    type: 'problem',
    messages: {
      catalogue:
        '"{{key}}" is a platform text key. Render with platformCatalog, or take the text by text() from web/src/test/texts.ts.',
    },
    schema: [],
  },
  create(context) {
    return {
      Property(node) {
        if (!isString(node.key) || !platformKeys.has(node.key.value)) return
        if (stringValue(node.value) === undefined) return
        context.report({ node, messageId: 'catalogue', data: { key: node.key.value } })
      },
    }
  },
}

// A test waits for a state, never for a time, see docs/testing.md#rules-for-tests. A sleep is a `setTimeout` inside the
// executor of a `new Promise(...)`, or a call of `setTimeout` from `node:timers/promises`. A timer that a component under
// test starts is not a sleep.
const timerGlobals = new Set(['window', 'globalThis', 'self'])
const isSetTimeoutCallee = (callee) =>
  (callee.type === 'Identifier' && callee.name === 'setTimeout') ||
  (callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    timerGlobals.has(callee.object.name) &&
    propertyName(callee.property) === 'setTimeout')

function insidePromiseExecutor(node) {
  for (let current = node.parent; current; current = current.parent) {
    const parent = current.parent
    if (
      (current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') &&
      parent?.type === 'NewExpression' &&
      parent.callee.type === 'Identifier' &&
      parent.callee.name === 'Promise' &&
      parent.arguments[0] === current
    )
      return true
  }
  return false
}

const noSleep = {
  meta: {
    type: 'problem',
    messages: {
      sleep:
        'A test waits for a state, never for a time. Use expectNothingHappened from web/src/test/nothingHappened.ts, or waitFor the state.',
    },
    schema: [],
  },
  create(context) {
    const promisesTimers = new Set()
    return {
      ImportDeclaration(node) {
        if (node.source.value !== 'node:timers/promises' && node.source.value !== 'timers/promises') return
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier' && specifier.imported.name === 'setTimeout')
            promisesTimers.add(specifier.local.name)
        }
      },
      CallExpression(node) {
        const callee = node.callee
        if (callee.type === 'Identifier' && promisesTimers.has(callee.name)) {
          context.report({ node, messageId: 'sleep' })
          return
        }
        if (isSetTimeoutCallee(callee) && insidePromiseExecutor(node)) context.report({ node, messageId: 'sleep' })
      },
    }
  },
}

// The name a member call calls, as in `page.waitForTimeout` or `page['waitForTimeout']`, or undefined for any other key.
const calledName = (callee) =>
  callee.computed ? (isString(callee.property) ? callee.property.value : undefined) : propertyName(callee.property)

const readMethods = new Set(['isVisible', 'isHidden', 'count'])
const branchTypes = new Set([
  'IfStatement',
  'ConditionalExpression',
  'WhileStatement',
  'DoWhileStatement',
  'ForStatement',
])
const functionTypes = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])

// Whether the read sits in the test of a branch or a loop, and not in a function that the test starts.
function inBranchTest(node) {
  for (
    let child = node, current = node.parent;
    current && !functionTypes.has(current.type);
    child = current, current = current.parent
  ) {
    if (branchTypes.has(current.type) && current.test === child) return true
  }
  return false
}

const isExpect = (node) => node?.type === 'Identifier' && node.name === 'expect'

// Whether `fn` is the callback of `expect(fn).toPass(...)` or of `expect.poll(fn)`, which retry until they pass.
function isRetryingCallback(fn) {
  const call = fn.parent
  if (call?.type !== 'CallExpression' || call.arguments[0] !== fn) return false
  const callee = call.callee
  if (callee.type === 'MemberExpression' && isExpect(callee.object) && propertyName(callee.property) === 'poll')
    return true
  const member = call.parent
  return (
    isExpect(callee) &&
    member?.type === 'MemberExpression' &&
    member.object === call &&
    propertyName(member.property) === 'toPass' &&
    member.parent?.type === 'CallExpression' &&
    member.parent.callee === member
  )
}

// Whether any function around the read is a retrying callback, so a read in a callback nested in one is accepted too.
function insideRetryingBlock(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (functionTypes.has(current.type) && isRetryingCallback(current)) return true
  }
  return false
}

// A Playwright test waits for a state, never for a time, see docs/testing.md#rules-for-tests. A call of
// `waitForTimeout` on a page or a frame is a fixed wait, whichever object it is called on. A string key counts
// too, as in `page['waitForTimeout']`, so that the spelling does not hide it.
//
// A read that decides the next step is refused too: `isVisible()`, `isHidden()` or `count()` written in the test of an
// `if`, a ternary or a loop. A read inside the callback of `expect(fn).toPass(...)` or `expect.poll(fn)` is accepted,
// because that block retries. The rule reads only the test itself: a read in a function written inside the test, or a
// read kept in a variable first, is not reported.
const waitForState = {
  meta: {
    type: 'problem',
    messages: {
      fixedWait:
        'A test waits for a state, never for a time. Wait for the response, event or element that shows the step has run.',
      readBranch:
        'A single read cannot decide what a test does next. Wait for the state with a retrying assertion, toPass or waitForOneOf from tests/e2e/states.ts.',
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression') return
        const name = calledName(callee)
        if (name === 'waitForTimeout') {
          context.report({ node, messageId: 'fixedWait' })
        } else if (readMethods.has(name) && inBranchTest(node) && !insideRetryingBlock(node)) {
          context.report({ node, messageId: 'readBranch' })
        }
      },
    }
  },
}

export default {
  meta: { name: 'axis' },
  rules: {
    'no-srcdoc': noSrcdoc,
    'no-computed-key-write': noComputedKeyWrite,
    'no-prototype-write': noPrototypeWrite,
    'no-antd-button': noAntdButton,
    'no-antd-alert': noAntdAlert,
    'no-antd-tag': noAntdTag,
    'no-antd-empty': noAntdEmpty,
    'no-card-panel': noCardPanel,
    'field-label-through-axis-field': fieldLabelThroughAxisField,
    'exact-locators': exactLocators,
    'no-compound-boolean-assertion': noCompoundBooleanAssertion,
    'platform-texts': platformTextsRule,
    'no-platform-text-catalogue': noPlatformTextCatalogue,
    'no-sleep': noSleep,
    'wait-for-state': waitForState,
  },
}
