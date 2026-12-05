import type { PlaywrightTestConfig } from '@playwright/test'

// The settings that the end-to-end config and the ui config share. Each config takes its own JUnit file, so
// scripts/e2e.sh and scripts/ui.sh keep their results with the other suites.
//
// On CI, and so in NexKit's checks, a failed browser test runs once more, and a pass on that run passes the check.
// The JUnit file keeps the failed try as a flaky record, which scripts/test-report.mjs lists (D176). Locally each
// test runs once, so a flaky test shows up where the developer runs it.
export function sharedConfig(junitFile: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  return {
    fullyParallel: true,
    forbidOnly: !!env.CI,
    retries: env.CI ? 1 : 0,
    reporter: [
      ['list'],
      ['html', { open: 'never' }],
      ['junit', { outputFile: junitFile ?? 'test-results/junit.xml', includeRetries: true }],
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
