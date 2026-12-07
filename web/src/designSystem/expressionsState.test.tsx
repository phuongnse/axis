import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installFixtureFetch } from './fixtureFetch'
import { fixtureScopes, routes } from './fixtures'
import { Preview } from './Preview'
import { entityFieldsReady } from '../test/entityFields'
import { text } from '../test/texts'
import { chosenRoutes, previews, stateRoutes } from './previews'

describe('the design-system Entity with expressions state', () => {
  const originalFetch = window.fetch

  beforeEach(() => {
    // The bundle installs the same fixture fetch, so the state is drawn as the preview draws it.
    installFixtureFetch({ ...routes, ...stateRoutes(previews), ...chosenRoutes(previews, routes) }, fixtureScopes)
  })

  afterEach(() => {
    window.fetch = originalFetch
  })

  it('reads the computed field and the validation in words, each box with Expand inside it', async () => {
    const state = previews.studio.find((item) => item.caption === 'Entity with expressions')!

    render(<Preview states={[state]} />)

    // Each reading sits under its own expression box, and Expand is inside that box.
    const expectExpand = (reading: HTMLElement) => {
      const box = reading.parentElement!.querySelector<HTMLElement>('.cm-editor')!
      expect(within(box).getByRole('button', { name: text('shell.studio.expression.expand') })).toBeInTheDocument()
    }

    // The computed field's expression is in its field drawer and the validation's in its side panel, both closed at
    // first. Only one shows at a time, so each is opened in its turn.
    await screen.findByRole('link', { name: 'amountWithTax' }, { timeout: 15000 })
    await entityFieldsReady()
    await userEvent.click(screen.getByRole('link', { name: 'amountWithTax' }))
    const computed = await screen.findByTestId('studio-expression-reading', undefined, { timeout: 15000 })
    await waitFor(() => expect(computed).toHaveTextContent('In words: Amount × 1.1'), { timeout: 15000 })
    expectExpand(computed)

    await userEvent.click(
      screen.getAllByRole('link').find((link) => link.getAttribute('href')?.includes('validation='))!,
    )
    await waitFor(
      () =>
        expect(screen.getByTestId('studio-expression-reading')).toHaveTextContent(
          'In words: Amount is greater than 0 and Title has a value',
        ),
      { timeout: 15000 },
    )
    expectExpand(screen.getByTestId('studio-expression-reading'))
  }, 30000)
})
