import { render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { studioRequestsAddress } from '../platform/studioAddress'
import { installFixtureFetch } from './fixtureFetch'
import { application, fixtureScopes, routes } from './fixtures'
import { Preview } from './Preview'
import { chosenRoutes, previews, stateRoutes } from './previews'
import {
  authoringRequestId,
  blockedPartId,
  failedChecksRequestId,
  firstPartId,
  partId,
  splitRequestId,
} from './studioFixtures'

const packageFiles = [
  'packages/approval-rules/adapter.py',
  'packages/approval-rules/new.py',
  'packages/approval-rules/old.py',
]

/** The files that the changes view of the state draws, by their `data-file`, in the order they are drawn. */
function changedFiles(): (string | null)[] {
  return screen.queryAllByTestId('studio-changes-file').map((file) => file.getAttribute('data-file'))
}

/** The rows of a Result group, as the `data-gate` and `data-verdict` of each row in the order they are drawn. */
function gateVerdicts(testId: string): string[][] {
  return within(screen.getByTestId(testId))
    .queryAllByTestId('studio-ai-request-gate')
    .map((row) => [row.getAttribute('data-gate')!, row.getAttribute('data-verdict')!])
}

/** The kind of each review mark that a Result group draws, in the order it draws them, with its details open. */
function reviewMarkKinds(testId: string): (string | null)[] {
  return Array.from(screen.getByTestId(testId).querySelectorAll('[data-kind]'), (mark) =>
    mark.getAttribute('data-kind'),
  )
}

describe('the design-system Studio states that draw changed files', () => {
  const originalFetch = window.fetch

  beforeEach(() => {
    // The bundle installs the same fixture fetch, so the states are drawn as the preview draws them.
    installFixtureFetch({ ...routes, ...stateRoutes(previews), ...chosenRoutes(previews, routes) }, fixtureScopes)
  })

  afterEach(() => {
    window.fetch = originalFetch
  })

  it.each([
    ['Package file revision', packageFiles],
    ['Authoring request', packageFiles],
    ['Authoring request with failed checks', packageFiles],
    ['Authoring request with changes requested', packageFiles],
    ['Authoring request first part', packageFiles],
    ['Publish page', ['pages/request-list.json', ...packageFiles]],
  ])(
    'draws the changed files of %s, with no missing fixture',
    async (caption, files) => {
      const errors = vi.spyOn(console, 'error')
      const state = previews.studio.find((item) => item.caption === caption)!

      render(<Preview states={[state]} />)

      await waitFor(() => expect(changedFiles()).toEqual(files), { timeout: 15000 })
      const missing = errors.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))
      expect(missing).toEqual([])
    },
    30000,
  )
})

describe('the design-system Studio states that draw the Result', () => {
  const originalFetch = window.fetch

  beforeEach(() => {
    installFixtureFetch({ ...routes, ...stateRoutes(previews), ...chosenRoutes(previews, routes) }, fixtureScopes)
  })

  afterEach(() => {
    window.fetch = originalFetch
  })

  it('draws a failed check as Failed, with Compile passed and the review not run', async () => {
    const errors = vi.spyOn(console, 'error')
    const state = previews.studio.find((item) => item.caption === 'Authoring request with failed checks')!

    render(<Preview states={[state]} />)

    await waitFor(
      () =>
        expect(gateVerdicts('studio-ai-request-checks')).toEqual([
          ['compile', 'passed'],
          ['packages', 'failed'],
          ['scenarios', 'failed'],
        ]),
      { timeout: 15000 },
    )
    expect(gateVerdicts('studio-ai-request-review')).toEqual([
      ['outcome', 'notRun'],
      ['criteria', 'notRun'],
      ['checklist', 'notRun'],
    ])
    const missing = errors.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))
    expect(missing).toEqual([])
  }, 30000)

  it('draws a review that asks for changes as To fix, with its blocking finding before the suggestion', async () => {
    const errors = vi.spyOn(console, 'error')
    const state = previews.studio.find((item) => item.caption === 'Authoring request with changes requested')!

    render(<Preview states={[state]} />)

    await waitFor(
      () =>
        expect(gateVerdicts('studio-ai-request-review')).toEqual([
          ['outcome', 'toFix'],
          ['criteria', 'notMet'],
          ['checklist', 'met'],
        ]),
      { timeout: 15000 },
    )
    expect(reviewMarkKinds('studio-ai-request-review')).toEqual(['blocking', 'suggestion', 'notMet'])
    expect(gateVerdicts('studio-ai-request-checks')).toEqual([
      ['compile', 'passed'],
      ['packages', 'passed'],
      ['scenarios', 'passed'],
    ])
    const missing = errors.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))
    expect(missing).toEqual([])
  }, 30000)

  it('draws the ready request with every check and criterion passed, and one suggestion left open', async () => {
    const errors = vi.spyOn(console, 'error')
    const state = previews.studio.find((item) => item.caption === 'Authoring request')!

    render(<Preview states={[state]} />)

    await waitFor(
      () =>
        expect(gateVerdicts('studio-ai-request-checks')).toEqual([
          ['compile', 'passed'],
          ['packages', 'passed'],
          ['scenarios', 'passed'],
        ]),
      { timeout: 15000 },
    )
    expect(gateVerdicts('studio-ai-request-review')).toEqual([
      ['outcome', 'passed'],
      ['criteria', 'met'],
      ['checklist', 'met'],
    ])
    const missing = errors.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))
    expect(missing).toEqual([])
  }, 30000)
})

describe('the design-system Studio state that draws the AI requests table', () => {
  const originalFetch = window.fetch

  beforeEach(() => {
    installFixtureFetch({ ...routes, ...stateRoutes(previews), ...chosenRoutes(previews, routes) }, fixtureScopes)
  })

  afterEach(() => {
    window.fetch = originalFetch
  })

  it('draws the split request, its three parts, the ready request and the failed request as six rows, in order', async () => {
    const errors = vi.spyOn(console, 'error')
    const state = previews.studio.find((item) => item.caption === 'AI requests')!

    render(<Preview states={[state]} />)

    await waitFor(() => expect(screen.getAllByTestId('studio-ai-requests-row')).toHaveLength(6), { timeout: 15000 })
    expect(screen.getAllByTestId('studio-ai-requests-row').map((row) => row.getAttribute('data-id'))).toEqual([
      splitRequestId,
      blockedPartId,
      partId,
      firstPartId,
      authoringRequestId,
      failedChecksRequestId,
    ])
    const tags = screen.getAllByTestId('studio-ai-requests-state')
    expect(tags).toHaveLength(6)
    expect(tags.map((tag) => tag.textContent)).not.toContain('')
    const missing = errors.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))
    expect(missing).toEqual([])
  }, 30000)

  it('draws only the blocked part when the address filters on State is blocked', async () => {
    const errors = vi.spyOn(console, 'error')
    const state = previews.studio.find((item) => item.caption === 'AI requests')!
    const filtered = {
      ...state,
      entry: studioRequestsAddress(application, { all: [{ field: 'state', op: 'eq', value: 'blocked' }] }),
    }

    render(<Preview states={[filtered]} />)

    await waitFor(() => expect(screen.getAllByTestId('studio-ai-requests-row')).toHaveLength(1), { timeout: 15000 })
    expect(screen.getByTestId('studio-ai-requests-row').getAttribute('data-id')).toBe(blockedPartId)
    const missing = errors.mock.calls.filter(([message]) => String(message).startsWith('No design-system fixture'))
    expect(missing).toEqual([])
  }, 30000)
})
