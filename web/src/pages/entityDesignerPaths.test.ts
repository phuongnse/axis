import { describe, expect, it } from 'vitest'
import { jsonLineOf, takenValidationName } from './entityDesignerPaths'

const entity = {
  name: 'Invoice',
  validations: [
    { name: 'positive', expression: 'total > 0', message: { textKey: 'a' } },
    { name: 'Other', expression: 'true', message: { textKey: 'b' } },
    { name: 'POSITIVE', expression: 'true', message: { textKey: 'c' } },
  ],
}

describe('takenValidationName', () => {
  it('is true at the name that an earlier validation also has, ignoring letter case', () => {
    expect(takenValidationName(entity, '/validations/2/name')).toBe(true)
  })

  it('is false at the first of the two, and at a name no earlier validation has', () => {
    expect(takenValidationName(entity, '/validations/0/name')).toBe(false)
    expect(takenValidationName(entity, '/validations/1/name')).toBe(false)
  })

  it('is false at any other path, and where there are no validations', () => {
    expect(takenValidationName(entity, '/validations/2/expression')).toBe(false)
    expect(takenValidationName(entity, '/validations/2')).toBe(false)
    expect(takenValidationName({ name: 'Invoice' }, '/validations/2/name')).toBe(false)
  })

  it('is false for two validations with no name', () => {
    expect(takenValidationName({ validations: [{}, {}] }, '/validations/1/name')).toBe(false)
  })
})

describe('jsonLineOf', () => {
  it('counts the line of a pointer in the draft laid out on two-space indents', () => {
    const lines = JSON.stringify(entity, null, 2).split('\n')

    expect(lines[jsonLineOf(entity, '/validations/1/name')! - 1]).toBe('      "name": "Other",')
    expect(jsonLineOf(entity, '/name')).toBe(2)
  })

  it('finds the line of a value that is an object', () => {
    const lines = JSON.stringify(entity, null, 2).split('\n')

    expect(lines[jsonLineOf(entity, '/validations/0/message')! - 1]).toContain('"message"')
  })
})
