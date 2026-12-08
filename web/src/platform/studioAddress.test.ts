import { describe, expect, it } from 'vitest'
import {
  studioFileAddress,
  studioHistoryAddress,
  studioKindAddress,
  studioPackageAddress,
  studioRequestAddress,
  studioRequestsAddress,
  studioResourceAddress,
  studioViewAddress,
  withStudioItem,
} from './studioAddress'

describe('studioResourceAddress', () => {
  it('builds the address of a resource', () => {
    expect(studioResourceAddress('PurchaseRequests', 'abc')).toBe('/studio?app=PurchaseRequests&resource=abc')
  })

  it('adds the path of a reference or a problem', () => {
    expect(studioResourceAddress('PurchaseRequests', 'abc', '/fields/0/name')).toBe(
      '/studio?app=PurchaseRequests&resource=abc&path=%2Ffields%2F0%2Fname',
    )
  })

  it('leaves out a missing or empty path', () => {
    expect(studioResourceAddress('PurchaseRequests', 'abc', null)).toBe('/studio?app=PurchaseRequests&resource=abc')
    expect(studioResourceAddress('PurchaseRequests', 'abc', '')).toBe('/studio?app=PurchaseRequests&resource=abc')
  })

  it('adds the field whose drawer is open, with or without a path', () => {
    expect(studioResourceAddress('PurchaseRequests', 'abc', null, 'code')).toBe(
      '/studio?app=PurchaseRequests&resource=abc&field=code',
    )
    expect(studioResourceAddress('PurchaseRequests', 'abc', '/fields/0/name', 'code')).toBe(
      '/studio?app=PurchaseRequests&resource=abc&path=%2Ffields%2F0%2Fname&field=code',
    )
  })

  it('leaves out a missing or empty field', () => {
    expect(studioResourceAddress('PurchaseRequests', 'abc', null, '')).toBe('/studio?app=PurchaseRequests&resource=abc')
  })

  it('encodes a name with a space', () => {
    expect(studioResourceAddress('Leave Requests', 'a&b')).toBe('/studio?app=Leave+Requests&resource=a%26b')
  })
})

describe('studioRequestAddress', () => {
  it('builds the address of an AI request', () => {
    expect(studioRequestAddress('PurchaseRequests', 'r1')).toBe('/studio?app=PurchaseRequests&view=requests&request=r1')
  })
})

describe('studioRequestsAddress', () => {
  it('builds the address of the AI requests table, with its filter as JSON when it has one', () => {
    expect(studioRequestsAddress('PurchaseRequests')).toBe('/studio?app=PurchaseRequests&view=requests')
    expect(studioRequestsAddress('PurchaseRequests', { all: [{ field: 'state', op: 'eq', value: 'ready' }] })).toBe(
      `/studio?app=PurchaseRequests&view=requests&filter=${encodeURIComponent('{"all":[{"field":"state","op":"eq","value":"ready"}]}')}`,
    )
  })
})

describe('Studio addresses', () => {
  const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>

  /** A record that sets `resource`, alone or after `app`, as the query of a Studio address does. */
  const buildsResourceAddress = /\{\s*(?:app: [^,}]+,\s*)?resource: /

  it('finds the sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50)
  })

  it('catches code that builds the address of a resource', () => {
    expect(buildsResourceAddress.test('new URLSearchParams({ app: application, resource: id })')).toBe(true)
    expect(buildsResourceAddress.test('setParams({ resource: id })')).toBe(true)
    expect(buildsResourceAddress.test("new URLSearchParams({ app: application, kind: 'entity' })")).toBe(false)
    expect(buildsResourceAddress.test('const resource: StudioResource | null')).toBe(false)
  })

  it('are built by studioResourceAddress, not by a record with resource in a query', () => {
    const builders = Object.entries(sources)
      .filter(([, text]) => buildsResourceAddress.test(text))
      .map(([file]) => file)
    expect(builders).toEqual([])
  })
})

describe('studioPackageAddress', () => {
  it('builds the address of a package workspace', () => {
    expect(studioPackageAddress('Shop', 'tools')).toBe('/studio?app=Shop&view=packages&package=tools')
  })

  it('adds the file in the package and its line', () => {
    expect(studioPackageAddress('Shop', 'tools', 'lib/x.py')).toBe(
      '/studio?app=Shop&view=packages&package=tools&file=lib%2Fx.py',
    )
    expect(studioPackageAddress('Shop', 'tools', 'lib/x.py', 3)).toBe(
      '/studio?app=Shop&view=packages&package=tools&file=lib%2Fx.py&line=3',
    )
  })
})

describe('studioFileAddress', () => {
  it("builds the address of a package's file at its line", () => {
    expect(studioFileAddress('Shop', 'packages/tools/lib/x.py', 3)).toBe(
      '/studio?app=Shop&view=packages&package=tools&file=lib%2Fx.py&line=3',
    )
  })

  it("builds the address of a package's file without a line", () => {
    expect(studioFileAddress('Shop', 'packages/tools/lib/x.py')).toBe(
      '/studio?app=Shop&view=packages&package=tools&file=lib%2Fx.py',
    )
  })

  it('returns no address for a file outside packages', () => {
    expect(studioFileAddress('Shop', 'entities/a.json', 3)).toBeUndefined()
    expect(studioFileAddress('Shop', 'packages/tools', 3)).toBeUndefined()
  })
})

describe('studioViewAddress', () => {
  it('builds the address of a view of an application', () => {
    expect(studioViewAddress('Shop', 'releases')).toBe('/studio?app=Shop&view=releases')
    expect(studioViewAddress('Shop', 'publish')).toBe('/studio?app=Shop&view=publish')
  })
})

describe('studioKindAddress', () => {
  it("builds the address of a kind's list", () => {
    expect(studioKindAddress('Shop', 'entity')).toBe('/studio?app=Shop&kind=entity')
  })
})

describe('studioHistoryAddress', () => {
  it('builds the address of the History view', () => {
    expect(studioHistoryAddress('Shop')).toBe('/studio?app=Shop&view=history')
  })

  it("builds the address of one revision's page", () => {
    expect(studioHistoryAddress('Shop', 'r1')).toBe('/studio?app=Shop&view=history&revision=r1')
  })
})

describe('withStudioItem', () => {
  it('adds the field to the address', () => {
    expect(withStudioItem(new URLSearchParams({ app: 'Shop' }), { part: 'field', name: 'code' }).toString()).toBe(
      'app=Shop&field=code',
    )
  })

  it('keeps the other parameters, such as the path and the search of the fields', () => {
    const params = new URLSearchParams({
      app: 'Shop',
      resource: 'abc',
      path: '/fields/0/name',
      'fields.search': 'co',
      'fields.filter': 'entity',
    })
    expect(withStudioItem(params, { part: 'field', name: 'code' }).toString()).toBe(
      'app=Shop&resource=abc&path=%2Ffields%2F0%2Fname&fields.search=co&fields.filter=entity&field=code',
    )
  })

  it('replaces the field the address holds', () => {
    expect(
      withStudioItem(new URLSearchParams({ app: 'Shop', field: 'old' }), { part: 'field', name: 'code' }).toString(),
    ).toBe('app=Shop&field=code')
  })

  it('removes the field for no name, and leaves the other parameters', () => {
    expect(withStudioItem(new URLSearchParams({ app: 'Shop', field: 'code' }), null).toString()).toBe('app=Shop')
  })

  it('does not change the parameters it is given', () => {
    const params = new URLSearchParams({ app: 'Shop' })
    withStudioItem(params, { part: 'field', name: 'code' })
    expect(params.toString()).toBe('app=Shop')
  })

  it('opens a validation and drops the field, so the address names one open item', () => {
    expect(
      withStudioItem(new URLSearchParams({ app: 'Shop', field: 'code' }), {
        part: 'validation',
        name: 'positive',
      }).toString(),
    ).toBe('app=Shop&validation=positive')
  })

  it('opens a field and drops the validation and the index', () => {
    expect(
      withStudioItem(new URLSearchParams({ app: 'Shop', validation: 'positive', index: 'byCode' }), {
        part: 'field',
        name: 'code',
      }).toString(),
    ).toBe('app=Shop&field=code')
  })

  it('opens a new item with no name by writing no parameter, and still drops the others', () => {
    expect(
      withStudioItem(new URLSearchParams({ app: 'Shop', field: 'code' }), {
        part: 'validation',
        name: null,
      }).toString(),
    ).toBe('app=Shop')
  })

  it('opens an item of a list of objects by its pointer and drops the field', () => {
    expect(
      withStudioItem(new URLSearchParams({ app: 'Shop', field: 'code' }), {
        part: 'item',
        name: '/modules/0',
      }).toString(),
    ).toBe('app=Shop&item=%2Fmodules%2F0')
  })

  it('opens a field and drops the item of a list of objects', () => {
    expect(
      withStudioItem(new URLSearchParams({ app: 'Shop', item: '/modules/0' }), {
        part: 'field',
        name: 'code',
      }).toString(),
    ).toBe('app=Shop&field=code')
  })
})
