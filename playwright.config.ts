import { defineConfig } from '@playwright/test';
import { config } from '#lib/server/config.js';
import { acquireSuiteLock } from './e2e/lib/suite-lock';

// playwright.config.ts acquires the E2E suite lock when evaluated, before Playwright clears test output.

acquireSuiteLock();

/**
 * Configures the E2E suite for parallel execution without retries.
 *
 * - Runs on two workers with a 60-second timeout and global setup; fixtures start a deployment per test.
 * - Writes list output and a static HTML report (`playwright-report/`) with traces recorded for every test; failed
 *   tests also keep failure screenshots.
 * - Uses `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, when set, to select the Chromium binary.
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
    trace: 'on',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: config.playwrightChromiumExecutablePath,
    },
  },
});
