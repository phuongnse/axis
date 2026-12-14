import { render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFixtureFetch } from './fixtureFetch'
import { fixtureScopes, routes } from './fixtures'
import { Preview } from './Preview'
import { chosenRoutes, previews, stateRoutes } from './previews'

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
