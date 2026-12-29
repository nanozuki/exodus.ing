import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { config } from '#lib/server/config.js';
import { ensureDatabase, resetDatabase } from './database';

describe('ensureDatabase', () => {
  it.each(['', 'all', 'template', 'dev"; DROP DATABASE postgres;', 'a'.repeat(57)])(
    'rejects the reserved, unsafe, or truncated name %j',
    async (name) => {
      await expect(ensureDatabase(name)).rejects.toThrow();
    },
  );

  it('lets independent processes ensure the same database concurrently', async () => {
    const name = `parallel-${process.pid}`;
    const exec = promisify(execFile);
    const moduleUrl = new URL('./database.ts', import.meta.url).href;
    const code = `const { ensureDatabase } = await import(${JSON.stringify(moduleUrl)}); await ensureDatabase(${JSON.stringify(name)}); console.log('ready');`;
    try {
      const results = await Promise.all([
        exec(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code]),
        exec(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code]),
      ]);
      expect(results[0].stdout).toBe('ready\n');
      expect(results[1].stdout).toBe('ready\n');
    } finally {
      await resetDatabase(name);
    }
  });
});

it('clones seeded data, keeps changes, rejects outdated versions, and resets only the named database', async () => {
  const name = `check-${process.pid}`;
  const other = `${name}-other`;
  await ensureDatabase(name);
  const client = postgres(config.getDatabaseUrl({ database: `exodus-${name}` }), { max: 1 });
  try {
    expect((await client`SELECT * FROM "user"`).length).toBeGreaterThan(0);
    await client`CREATE TABLE ensure_sentinel (id integer)`;
    await ensureDatabase(name);
    await ensureDatabase(other);
    await resetDatabase(other);
    expect((await client`SELECT to_regclass('ensure_sentinel') AS name`)[0].name).toBe('ensure_sentinel');
    expect((await client`SELECT to_regclass('_exodus_database_version') AS name`)[0].name).toBeNull();
    const versionFile = new URL('../../../.direnv/pg_database_version', import.meta.url);
    const versions = z.record(z.string(), z.string()).parse(JSON.parse(await readFile(versionFile, 'utf8')));
    expect(versions[`exodus-${name}`]).toBe(versions['exodus-template']);
    versions[`exodus-${name}`] = 'outdated';
    await writeFile(versionFile, JSON.stringify(versions));
    await expect(ensureDatabase(name)).rejects.toThrow(/pg:reset/);
    delete versions[`exodus-${name}`];
    await writeFile(versionFile, JSON.stringify(versions));
    await expect(ensureDatabase(name)).rejects.toThrow(/pg:reset/);
  } finally {
    await client.end();
    await resetDatabase(name);
    await resetDatabase(other);
  }
  await resetDatabase(name);
});

// A separate cluster keeps the destructive template-reset regression test away from developers' databases.
it('resets template by deleting every exodus database, keeping unrelated ones, and allowing recreation', async () => {
  const exec = promisify(execFile);
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP address');
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));

  // Keep the control socket below macOS's Unix socket path-length limit.
  const root = await mkdtemp('/tmp/exodus-pg-test-');
  const tempDevUrl = new URL(config.getDatabaseUrl({ database: 'exodus-dev' }));
  tempDevUrl.port = String(port);
  const tempAdminUrl = new URL(config.getDatabaseUrl({ database: 'postgres' }));
  tempAdminUrl.port = String(port);
  // Test-only: point the dynamically imported copy in `root` at the isolated temporary PostgreSQL port.
  // eslint-disable-next-line no-restricted-properties
  const oldDatabaseUrl = process.env.DATABASE_URL;
  let stop: (() => Promise<void>) | undefined;
  let client: Sql | undefined;
  try {
    await mkdir(join(root, 'src/scripts'), { recursive: true });
    await cp(new URL('./', import.meta.url), join(root, 'src/scripts/lib'), { recursive: true });
    await cp(new URL('../../lib/', import.meta.url), join(root, 'src/lib'), { recursive: true });
    await cp(new URL('../../../flake.lock', import.meta.url), join(root, 'flake.lock'));
    await cp(new URL('../../../flake.workaround.nix', import.meta.url), join(root, 'flake.workaround.nix'));
    await cp(new URL('../../../drizzle.config.ts', import.meta.url), join(root, 'drizzle.config.ts'));
    const flake = await readFile(new URL('../../../flake.nix', import.meta.url), 'utf8');
    await writeFile(join(root, 'flake.nix'), flake.replace(/port = \d+;/, `port = ${port};`));
    await cp(new URL('../../../package.json', import.meta.url), join(root, 'package.json'));
    await symlink(fileURLToPath(new URL('../../../node_modules', import.meta.url)), join(root, 'node_modules'));
    await exec('git', ['init', '-q', root]);
    await exec('git', ['-C', root, 'add', 'flake.nix', 'flake.lock', 'flake.workaround.nix']);
    // eslint-disable-next-line no-restricted-properties
    process.env.DATABASE_URL = tempDevUrl.href;
    const { ensureDatabase, resetDatabase } = (await import(
      pathToFileURL(join(root, 'src/scripts/lib/database.ts')).href
    )) as typeof import('./database');
    const { stopPostgres, withControlLock } = (await import(
      pathToFileURL(join(root, 'src/scripts/lib/postgres.ts')).href
    )) as typeof import('./postgres');
    stop = () => withControlLock(stopPostgres);
    await ensureDatabase('dev');
    await ensureDatabase('e2e');
    await ensureDatabase('case-1');
    client = postgres(tempAdminUrl.href, { max: 1 });
    expect((await client`SELECT current_user`)[0].current_user).toBe('exodus');
    const push = await exec('pnpm', ['exec', 'drizzle-kit', 'push', '--force'], {
      cwd: root,
      // eslint-disable-next-line no-restricted-properties
      env: { ...process.env, DATABASE_URL: tempDevUrl.href },
      timeout: 120_000,
    });
    expect(push.stdout).toMatch(/No changes detected/);
    await ensureDatabase('dev');
    const wrongPassword = postgres(tempAdminUrl.href, { password: 'wrong-password', max: 1 });
    try {
      await expect(wrongPassword`SELECT 1`).rejects.toMatchObject({ code: '28P01' });
    } finally {
      await wrongPassword.end();
    }
    const versionFile = join(root, '.direnv/pg_database_version');
    const databaseScript = join(root, 'src/scripts/lib/database.ts');
    await writeFile(databaseScript, (await readFile(databaseScript, 'utf8')) + '\n// unrelated comment\n');
    await ensureDatabase('dev');
    for (const file of ['src/lib/server/db/database.sql', 'src/lib/testing/data.ts']) {
      const path = join(root, file);
      const original = await readFile(path);
      try {
        await writeFile(
          path,
          Buffer.concat([
            original,
            Buffer.from(file.endsWith('.sql') ? '\n-- checksum change\n' : '\n// checksum change\n'),
          ]),
        );
        await expect(ensureDatabase('dev')).rejects.toThrow(/pg:reset template/);
      } finally {
        await writeFile(path, original);
      }
    }
    await client`CREATE DATABASE "keep-me"`;
    await client`CREATE DATABASE "exodus-quote""name"`;
    await resetDatabase('template');
    await expect(readFile(versionFile)).rejects.toMatchObject({ code: 'ENOENT' });
    const databases = (await client`SELECT datname FROM pg_database`).map((row) => row.datname as string);
    expect(databases).toContain('keep-me');
    expect(databases).toContain('postgres');
    expect(databases.filter((name: string) => name.startsWith('exodus-'))).toEqual([]);
    const sqlPath = join(root, 'src/lib/server/db/database.sql');
    const originalSql = await readFile(sqlPath);
    try {
      await writeFile(sqlPath, Buffer.concat([originalSql, Buffer.from('\nINVALID SQL;\n')]));
      await expect(ensureDatabase('broken')).rejects.toThrow();
    } finally {
      await writeFile(sqlPath, originalSql);
    }
    await expect(ensureDatabase('broken')).rejects.toThrow(/no completed initialization record/);
    await resetDatabase('template');
    await ensureDatabase('dev');
    expect((await client`SELECT 1 FROM pg_database WHERE datname = 'exodus-dev'`).length).toBe(1);
    await expect(resetDatabase('all')).rejects.toThrow();
  } finally {
    await client?.end();
    try {
      await stop?.();
      await rm(root, { recursive: true, force: true });
    } finally {
      // eslint-disable-next-line no-restricted-properties
      if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      // eslint-disable-next-line no-restricted-properties
      else process.env.DATABASE_URL = oldDatabaseUrl;
    }
  }
});
