import type { PlaywrightTestConfig } from '@playwright/test'

// The settings that the end-to-end config and the ui config share. Each config takes its own JUnit file, so
// scripts/e2e.sh and scripts/ui.sh keep their results with the other suites.
export function sharedConfig(junitFile: string | undefined) {
  return {
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: [
      ['list'],
      ['html', { open: 'never' }],
      ['junit', { outputFile: junitFile ?? 'test-results/junit.xml' }],
    ],
    use: {
      // An action that cannot run fails fast and names its element, instead of waiting for the test timeout.
      actionTimeout: 15_000,
      trace: 'retain-on-failure',
      // The SPA turns its animations off for this preference, so no step clicks during an opening animation or a
      // fading overlay (D176). Every project inherits it.
      reducedMotion: 'reduce',
    },
  } satisfies PlaywrightTestConfig
}
