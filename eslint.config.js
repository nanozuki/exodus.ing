import path from 'node:path';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

const restrictedEnvImports = {
  paths: [
    ...['process', 'node:process'].map((name) => ({
      name,
      importNames: ['env'],
      message: 'Read environment variables through #lib/server/config.js instead.',
    })),
    {
      name: '$app/env/private',
      message: 'Read environment variables through #lib/server/config.js instead.',
    },
    {
      name: '$app/env/public',
      message: 'Read environment variables through #lib/server/config.js instead.',
    },
  ],
  patterns: [
    {
      group: ['$env/*'],
      message: 'Read environment variables through #lib/server/config.js instead.',
    },
  ],
};

export default defineConfig(
  includeIgnoreFile(gitignorePath),
  js.configs.recommended,
  ts.configs.recommendedTypeChecked,
  svelte.configs.recommended,
  prettier,
  svelte.configs.prettier,
  {
    languageOptions: {
      parserOptions: { projectService: true },
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // typescript-eslint recommends disabling no-undef on TypeScript projects.
      'no-undef': 'off',
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message: 'Read environment variables through #lib/server/config.js instead of process.env.',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedEnvImports.paths,
          patterns: [
            ...restrictedEnvImports.patterns,
            {
              regex: '(^|/)config(\\.js|\\.ts)?$',
              importNames: ['createConfig'],
              message: 'Use the shared `config` singleton from #lib/server/config.js instead of createConfig.',
            },
          ],
        },
      ],
    },
  },
  {
    // Single entry point for reading environment variables.
    files: ['src/lib/server/config.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
  {
    // Unit tests construct isolated Config instances with synthetic env maps.
    files: ['src/lib/server/config.test.ts'],
    rules: {
      'no-restricted-imports': ['error', restrictedEnvImports],
    },
  },
  {
    // E2E fixtures spawn isolated `build/index.js` child processes that must inherit host environment variables
    // (such as PATH) while injecting per-test DATABASE_URL and fallback OAuth credentials.
    files: ['e2e/lib/fixtures.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
  {
    // Suite lock propagates a runtime-generated lock token (EXODUS_E2E_LOCK_TOKEN) across Playwright worker processes.
    files: ['e2e/lib/suite-lock.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
      },
    },
  },
  {
    files: ['**/index.{ts,js,mts,mjs,cts,cjs}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Program',
          message: 'Do not create index.ts/index.js files; name modules after their responsibility.',
        },
      ],
    },
  },
);
