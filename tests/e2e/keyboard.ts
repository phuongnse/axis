import { expect, type Locator, type Page } from '@playwright/test'

/** Presses Tab, or Shift+Tab with `back`, until the control has focus, as a keyboard user reaches it. */
export async function tabTo(page: Page, control: Locator, back = false) {
  for (let presses = 0; presses < 40; presses++) {
    if (await control.evaluate((element) => element === document.activeElement)) {
      return
    }
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
  }
  await expect(control).toBeFocused()
}
