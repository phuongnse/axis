import { expect, test } from '../test'
import type { Locator } from '@playwright/test'
import { useSession } from '../sessions'
import { chooseLanguage, chooseTheme, expectChosen } from '../shell'
import { text } from '../texts'

test('the home page loads', async ({ page }) => {
  await page.goto('/?signedOut')

  await expect(page).toHaveTitle('Axis')
  // Nobody is signed in, so the page is the signed-out card.
  await expect(page.getByRole('main').getByText(text('shell.home.signedOut.title'), { exact: true })).toBeVisible()
  await expect(
    page.getByRole('main').getByRole('button', { name: text('shell.home.signedOut.signIn'), exact: true }),
  ).toBeVisible()
})

test('each sign-in card has one button, in the page and not in the header', async ({ page }) => {
  await page.goto('/?signedOut')

  await expect(
    page.getByRole('main').getByRole('button', { name: text('shell.home.signedOut.signIn'), exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: text('shell.home.signedOut.signIn'), exact: true })).toHaveCount(1)
  const banner = page.getByRole('banner')
  await expect(banner.getByRole('button', { name: /^Sign in/ })).toHaveCount(0)
  await expect(banner.getByRole('button', { name: /Test user/i })).toHaveCount(0)

  await page.goto('/?signIn=failed')

  await expect(
    page.getByRole('main').getByRole('button', { name: text('shell.account.signIn'), exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: text('shell.account.signIn'), exact: true })).toHaveCount(1)
  await expect(banner.getByRole('button', { name: /^Sign in/ })).toHaveCount(0)
})

test('dark mode can be switched on and survives a reload', async ({ page }) => {
  await page.goto('/?signedOut')
  await expectChosen(page, 'shell.theme.system')

  await chooseTheme(page, 'shell.theme.dark')
  await expectChosen(page, 'shell.theme.dark')
  await page.reload()

  await expect(page.locator('[data-theme-mode="dark"]')).toBeVisible()
  await expectChosen(page, 'shell.theme.dark')
})

test('the shell renders in light and dark mode', async ({ page }) => {
  await page.goto('/?signedOut')

  for (const mode of ['light', 'dark']) {
    if (mode === 'dark') {
      await chooseTheme(page, 'shell.theme.dark')
    }
    const shell = page.locator(`[data-theme-mode="${mode}"]`)
    await expect(shell.getByRole('banner').getByRole('link', { name: text('shell.title'), exact: true })).toBeVisible()
    await expect(shell.getByRole('main').getByText(text('shell.home.signedOut.title'), { exact: true })).toBeVisible()
  }
})

// The colours were recorded before the theme moved to the Axis token file and are unchanged. The selected sidebar
// entry is drawn in primaryText.
const shellColours = {
  light: {
    header: 'rgb(255, 255, 255)',
    page: 'rgb(245, 245, 245)',
    title: 'rgba(0, 0, 0, 0.88)',
    selectedItem: 'rgb(91, 63, 217)',
  },
  dark: {
    header: 'rgb(20, 20, 20)',
    page: 'rgb(0, 0, 0)',
    title: 'rgba(255, 255, 255, 0.85)',
    selectedItem: 'rgb(163, 142, 231)',
  },
}

// The page function runs in the browser, so the CSS property goes in as its argument.
const style = (target: Locator, property: string) =>
  target.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

test('the shell keeps its colours in light and dark mode', async ({ page }) => {
  await page.goto('/?signedOut')

  for (const mode of ['light', 'dark'] as const) {
    if (mode === 'dark') {
      await chooseTheme(page, 'shell.theme.dark')
    }
    const shell = page.locator(`[data-theme-mode="${mode}"]`)
    const banner = shell.getByRole('banner')
    await expect(banner.getByText(text('shell.title'), { exact: true })).toBeVisible()

    const expected = shellColours[mode]
    expect(await style(banner, 'background-color')).toBe(expected.header)
    expect(await shell.getByRole('main').evaluate((main) => getComputedStyle(main.parentElement!).backgroundColor)).toBe(
      expected.page,
    )
    expect(await style(banner.getByText(text('shell.title'), { exact: true }), 'color')).toBe(expected.title)
  }
})

test('the shell fills the window on canvas in light and dark mode', async ({ page }) => {
  for (const mode of ['light', 'dark'] as const) {
    await page.goto('/?signedOut')
    await chooseTheme(page, mode === 'dark' ? 'shell.theme.dark' : 'shell.theme.light')
    await page.goto('/?signedOut')
    await expect(page.locator(`[data-theme-mode="${mode}"]`).getByRole('banner')).toBeVisible()

    const body = page.locator('body')
    expect(await style(body, 'margin')).toBe('0px')
    expect(await style(body, 'background-color')).toBe(shellColours[mode].page)
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true)

    await page
      .getByRole('banner')
      .getByRole('button', { name: text('shell.preferences.label'), exact: true })
      .click()
    const menu = page.getByRole('menu', { name: text('shell.preferences.label'), exact: true })
    await expect(menu).toBeVisible()
    // Ant Design's own inset, with no spacing-xs padding of Axis's round it, see
    // docs/reference/shell.md#app-switcher-and-preferences.
    expect(await style(menu, 'padding')).toBe('4px')
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }
})

test('the sidebar draws the current entry in the selected colour in light and dark mode', async ({ page }) => {
  await useSession(page, 'requester')
  await page.goto('/e2e/notes')

  for (const mode of ['light', 'dark'] as const) {
    if (mode === 'dark') {
      await chooseTheme(page, 'shell.theme.dark')
    }
    const selectedItem = page
      .locator(`[data-theme-mode="${mode}"]`)
      .getByRole('navigation', { name: text('shell.navigation.menu'), exact: true })
      .getByRole('menuitem', { name: 'Notes', exact: true })
    await expect(selectedItem).toBeVisible()

    expect(await style(selectedItem, 'color')).toBe(shellColours[mode].selectedItem)
  }
})

test('switching the locale changes the texts and survives a reload', async ({ page }) => {
  await page.goto('/?signedOut')
  await expect(page.getByRole('main').getByText(text('shell.home.signedOut.title'), { exact: true })).toBeVisible()

  await chooseLanguage(page, 'shell.locale.vi')

  await expect(page.getByRole('main').getByText('Bạn đã đăng xuất', { exact: true })).toBeVisible()
  await expect(page.getByRole('contentinfo')).not.toContainText('Trạng thái máy chủ')
  await page.reload()
  await expect(page.getByRole('main').getByText('Bạn đã đăng xuất', { exact: true })).toBeVisible()
  await expect(page.getByRole('contentinfo')).not.toContainText('Trạng thái máy chủ')
  await expectChosen(page, 'shell.locale.vi', 'Ngôn ngữ và giao diện')
})

test('the home page opens a site in its own shell, in light and dark mode', async ({ page }) => {
  // The site opens on its notes page, which reads records, and the record API needs a session.
  await useSession(page, 'requester')
  await page.goto('/')

  await page.getByRole('link', { name: 'E2E notes', exact: true }).click()

  await expect(page).toHaveURL(/\/e2e\/notes$/)
  await expect(page.getByRole('main').getByRole('heading', { name: 'Notes', exact: true })).toBeVisible()
  for (const mode of ['light', 'dark']) {
    if (mode === 'dark') {
      await chooseTheme(page, 'shell.theme.dark')
    }
    const shell = page.locator(`[data-theme-mode="${mode}"]`)
    await expect(shell.getByRole('menuitem', { name: 'Notes', exact: true })).toBeVisible()
    await expect(shell.getByRole('menuitem', { name: 'Categories', exact: true })).toBeVisible()
  }
})

test('Users is in the app switcher and among the tools on the home page of an administrator only', async ({ page }) => {
  await useSession(page, 'administrator')
  await page.goto('/')

  const main = page.getByRole('main')
  const tile = main.getByRole('link', { name: /^Users/ })
  await expect(tile).toHaveAttribute('href', '/users')
  await expect(tile).toContainText(text('shell.home.users.description'))
  await page
    .getByRole('banner')
    .getByRole('button', { name: text('shell.appSwitcher.label'), exact: true })
    .click()
  await expect(page.getByRole('menuitem', { name: text('shell.appSwitcher.users'), exact: true })).toBeVisible()

  await useSession(page, 'author')
  await page.goto('/')

  await expect(main.getByRole('heading', { name: text('shell.home.applications.title'), exact: true })).toBeVisible()
  await expect(main.getByRole('link', { name: /^Users/ })).toHaveCount(0)
  await page
    .getByRole('banner')
    .getByRole('button', { name: text('shell.appSwitcher.label'), exact: true })
    .click()
  await expect(page.getByRole('menuitem', { name: text('shell.appSwitcher.studio'), exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: text('shell.appSwitcher.users'), exact: true })).toHaveCount(0)
})

test('an unknown site is not found inside the platform shell', async ({ page }) => {
  // The site endpoints need a session, or the page would show the sign-in prompt.
  await useSession(page, 'requester')
  const response = await page.goto('/no-such-site')

  expect(response?.status()).toBe(200)
  await expect(page.getByTestId('not-found')).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: text('shell.title'), exact: true })).toBeVisible()
})

test('an unknown page is not found inside the site shell', async ({ page }) => {
  await useSession(page, 'requester')
  const response = await page.goto('/e2e/no-such-page')

  expect(response?.status()).toBe(200)
  await expect(page.getByTestId('not-found')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Notes', exact: true })).toBeVisible()
})

test('a site collapses its sidebar to icons and keeps it collapsed on the next page', async ({ page }) => {
  await useSession(page, 'requester')
  await page.goto('/e2e/notes')
  const sidebar = page.locator('#shell-sidebar')
  await expect(sidebar).toBeVisible()
  expect((await sidebar.boundingBox())?.width).toBe(224)

  await page.getByRole('button', { name: text('shell.navigation.collapse'), exact: true }).click()

  await expect(page.getByRole('button', { name: text('shell.navigation.expand'), exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64)
  await page.getByRole('menuitem', { name: 'Categories', exact: true }).click()
  await expect(page).toHaveURL(/\/e2e\/categories$/)
  await expect(page.getByRole('button', { name: text('shell.navigation.expand'), exact: true })).toBeVisible()
  expect((await sidebar.boundingBox())?.width).toBe(64)
})

test('the page scrolls in the browser while the header and the sidebar navigation stay under it', async ({ page }) => {
  await page.setViewportSize({ width: 992, height: 300 })
  await useSession(page, 'requester')
  await page.goto('/e2e/notes')
  await expect(page.getByRole('menuitem', { name: 'Notes', exact: true })).toBeVisible()

  // The list loads after the menu, so keep scrolling until the page is taller than the viewport.
  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      return page.evaluate(() => window.scrollY)
    })
    .toBeGreaterThan(0)
  expect((await page.getByRole('banner').boundingBox())?.y).toBe(0)
  expect((await page.locator('#shell-sidebar nav').boundingBox())?.y).toBe(48)
})

test('the sidebar navigation stops at its end, so a wheel there does not scroll the page', async ({ page }) => {
  // A short window makes the navigation hold more entries than it shows, so it has an end to reach.
  await page.setViewportSize({ width: 992, height: 160 })
  await useSession(page, 'requester')
  await page.goto('/e2e/notes')
  await expect(page.getByRole('menuitem', { name: 'Notes', exact: true })).toBeVisible()

  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      return page.evaluate(() => window.scrollY)
    })
    .toBeGreaterThan(0)
  await page.evaluate(() => window.scrollTo(0, 0))

  const nav = page.locator('#shell-sidebar nav')
  expect(await nav.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await nav.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect
    .poll(() => nav.evaluate((element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1))
    .toBe(true)

  // A passive listener counts the wheel events that reach the page. It does not change how the browser scrolls.
  await page.evaluate(() => {
    const target = window as Window & { wheels?: number }
    target.addEventListener(
      'wheel',
      () => {
        target.wheels = (target.wheels ?? 0) + 1
      },
      { passive: true },
    )
  })
  await nav.hover()
  await page.mouse.wheel(0, 400)
  await expect.poll(() => page.evaluate(() => (window as Window & { wheels?: number }).wheels)).toBe(1)
  // A scroll that a wheel causes shows in the next frames, so wait for two frames before the page is read.
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  const atEnd = await nav.evaluate((element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1)
  expect(atEnd).toBe(true)
})

test('the platform site has no sidebar and no collapse button', async ({ page }) => {
  await page.goto('/?signedOut')

  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.locator('#shell-sidebar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /navigation$/ })).toHaveCount(0)
})

test('the footer shows the version only to a signed-in person', async ({ page }) => {
  const year = new Date().getFullYear()
  await page.goto('/?signedOut')
  const footer = page.getByRole('contentinfo')
  await expect(footer).toContainText(`© ${year} Axis`)
  await expect(footer).not.toContainText('Server status')
  await expect(footer.getByText(/^v\S+$/)).toHaveCount(0)

  await useSession(page, 'requester')
  await page.goto('/')

  await expect(footer).toContainText(`© ${year} Axis`)
  await expect(footer.getByText(/^v\S+$/)).toHaveCount(1)
})

test('the footer ends with the Legal landmark that holds a Licences link', async ({ page }) => {
  await page.goto('/?signedOut')

  const footer = page.getByRole('contentinfo')
  await expect(footer).toContainText(`© ${new Date().getFullYear()} Axis`)
  const legal = footer.getByRole('navigation', { name: text('shell.legal.label'), exact: true })
  await expect(legal.getByRole('link', { name: text('shell.legal.licences'), exact: true })).toHaveAttribute(
    'href',
    '/licences',
  )
})

test('the readiness endpoint reports healthy', async ({ request }) => {
  const response = await request.get('/health/ready')

  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ status: 'Healthy' })
})

test('the texts of an unknown locale are not found', async ({ request }) => {
  const response = await request.get('/api/texts/xx')

  expect(response.status()).toBe(404)
  expect(response.headers()['content-type']).toContain('application/problem+json')
})
