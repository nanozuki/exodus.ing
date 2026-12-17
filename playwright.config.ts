import { defineConfig } from '@playwright/test';
import { acquireSuiteLock } from './e2e/lib/suite-lock';

// playwright.config.ts acquires the E2E suite lock when evaluated, before Playwright clears test output.

acquireSuiteLock();

/**
 * Runs the e2e tests fully parallel on two workers, without retries, with a 60-second timeout and global setup. Writes
 * both list output and a static HTML report (`playwright-report/`); failed tests also keep their traces and failure
 * screenshots. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, when set, selects the Chromium binary. There is no shared web
 * server; fixtures start a deployment per test.
 */
export default defineConfig({
  globalSetup: './e2e/lib/global-setup.ts',
  reporter: [['list'], ['html', { open: 'never' }]],
  testDir: 'e2e',
  // e2e/lib holds the journeys' infrastructure; its tests run in vitest's `tooling` project.
  testIgnore: 'lib/**',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  timeout: 60_000,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
});
