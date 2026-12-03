import { defineConfig, devices } from '@playwright/test'
import { sharedConfig } from './playwright.shared.ts'

// The specs that need no server: the design system's previews, its contrast and dev server, and the select helper's
// own test. scripts/ui.sh runs them in the `ui` check, which starts no server and signs nobody in.
export default defineConfig({
  ...sharedConfig(process.env.AXIS_UI_JUNIT),
  testDir: './ui',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
