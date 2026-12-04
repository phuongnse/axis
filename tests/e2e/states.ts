import { expect, type Locator } from '@playwright/test'

/**
 * Waits until one of `states` shows and returns its key. An earlier key wins when several show at once, so the order of
 * the keys is the order of the states. See docs/testing.md#rules-for-tests, Waits.
 */
export async function waitForOneOf<K extends string>(
  states: Record<K, Locator>,
  { timeout }: { timeout?: number } = {},
): Promise<K> {
  const keys = Object.keys(states) as K[]
  let shown: K | undefined
  await expect
    .poll(
      async () => {
        const visible = await Promise.all(keys.map((key) => states[key].isVisible()))
        shown = keys[visible.indexOf(true)]
        return shown
      },
      { message: `one of ${keys.join(', ')} shows`, timeout },
    )
    .toBeDefined()
  return shown!
}
