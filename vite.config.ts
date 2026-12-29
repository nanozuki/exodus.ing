import adapter from '@sveltejs/adapter-node';
import { playwright } from '@vitest/browser-playwright';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import Icons from 'unplugin-icons/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      compilerOptions: {
        // Force runes, expect dependencies. Can be removed in Svelte 6.
        runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true),
        experimental: { async: true },
      },
      adapter: adapter(),
      experimental: { remoteFunctions: true },
    }),
    Icons({ compiler: 'svelte', autoInstall: true }),
  ],
  build: { sourcemap: true },
  test: {
    expect: { requireAssertions: true },

    projects: [
      {
        extends: './vite.config.ts',

        test: {
          name: 'browser',

          browser: {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: 'chromium', headless: true }],
          },

          include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
          exclude: ['src/lib/server/**'],
        },
      },

      {
        extends: './vite.config.ts',

        // Timeouts cover local PostgreSQL database provisioning for repository tests.
        test: {
          name: 'app',
          testTimeout: 30_000,
          hookTimeout: 120_000,
          environment: 'node',
          include: ['src/**/*.{test,spec}.{js,ts}'],
          exclude: ['src/**/*.svelte.{test,spec}.{js,ts}', 'src/scripts/**'],
        },
      },

      {
        extends: './vite.config.ts',

        // The checkout tooling's tests drive real processes: PostgreSQL clusters, pnpm commands, and Playwright. They
        // share the checkout's PostgreSQL and E2E lock, so files run one at a time, with room for a cold Nix start.
        test: {
          name: 'tooling',
          testTimeout: 300_000,
          hookTimeout: 120_000,
          environment: 'node',
          fileParallelism: false,
          include: ['src/scripts/**/*.{test,spec}.{js,ts}', 'e2e/lib/**/*.{test,spec}.{js,ts}'],
        },
      },
    ],
  },
});
