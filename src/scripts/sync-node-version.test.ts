import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./sync-node-version.ts', import.meta.url));

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function run(contents: string, mode: string) {
  const directory = mkdtempSync(join(tmpdir(), 'sync-node-version-'));
  directories.push(directory);
  const dockerfile = join(directory, 'Dockerfile');
  writeFileSync(dockerfile, contents);
  const result = spawnSync(process.execPath, [script, mode], { cwd: directory, encoding: 'utf8' });

  return { ...result, contents: readFileSync(dockerfile, 'utf8') };
}

it('check rejects a stale image without modifying the Dockerfile', () => {
  const contents = 'FROM mirror.gcr.io/library/node:0.0.0-slim AS base\nRUN node --version\n';
  const result = run(contents, '--check');

  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    `Dockerfile must use FROM mirror.gcr.io/library/node:${process.versions.node}-slim AS base.`,
  );
  expect(result.contents).toBe(contents);
});

it('write synchronizes the image and preserves the rest of the Dockerfile', () => {
  const result = run('FROM mirror.gcr.io/library/node:0.0.0-slim AS base\r\nRUN node --version\r\n', '--write');

  expect(result.status, result.stderr).toBe(0);
  expect(result.contents).toBe(
    `FROM mirror.gcr.io/library/node:${process.versions.node}-slim AS base\r\nRUN node --version\r\n`,
  );
});

it('check accepts the current runtime version', () => {
  const contents = `FROM mirror.gcr.io/library/node:${process.versions.node}-slim AS base\n`;
  const result = run(contents, '--check');

  expect(result.status, result.stderr).toBe(0);
  expect(result.contents).toBe(contents);
});

it('write is idempotent', () => {
  const contents = `FROM mirror.gcr.io/library/node:${process.versions.node}-slim AS base\n`;
  const result = run(contents, '--write');

  expect(result.status, result.stderr).toBe(0);
  expect(result.contents).toBe(contents);
});

it.each([
  'FROM mirror.gcr.io/library/node:24-slim AS base\n',
  'FROM mirror.gcr.io/library/node:0.0.0-slim AS base\nFROM mirror.gcr.io/library/node:1.0.0-slim AS base\n',
])('write rejects the ambiguous or unsupported base image %j', (contents) => {
  const result = run(contents, '--write');

  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/exactly one/);
  expect(result.contents).toBe(contents);
});

it('an invalid mode fails without changing the Dockerfile', () => {
  const contents = 'FROM mirror.gcr.io/library/node:0.0.0-slim AS base\n';
  const result = run(contents, '--invalid');

  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/Usage:/);
  expect(result.contents).toBe(contents);
});
