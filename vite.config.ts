import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import Icons from 'unplugin-icons/vite';
import { defineConfig } from 'vitest/config';

/**
 * Builds with Tailwind, SvelteKit (Vite preprocessing, the Node adapter, experimental remote functions, and async
 * components), and auto-installed Svelte icons, emitting sourcemaps. Every test must make an assertion. The `browser`
 * project runs `*.svelte.{test,spec}` files in headless Chromium, excluding `src/lib/server`; the `app` project runs
 * the other `src` test and spec files, excluding `src/scripts`, in Node, including repository integration and use-case
 * unit tests, with timeouts that cover local database provisioning. The `tooling` project runs tests in `src/scripts`
 * and `e2e/lib` serially in Node, with timeouts that cover real processes and cold Nix starts. `vitest-setup-client.ts`
 * is not registered as a setup file.
 */
export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      compilerOptions: { experimental: { async: true } },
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
