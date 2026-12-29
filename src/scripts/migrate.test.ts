import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { expect, it } from 'vitest';
import { config } from '#lib/server/config.js';
import { ensurePostgres, withControlLock } from './lib/postgres';

const exec = promisify(execFile);
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));

it('runs bundled build/migrate.js without node_modules, skips on rerun, and rolls back invalid SQL', async () => {
  await exec('pnpm', ['exec', 'vite', 'build', '-c', 'vite.migrate.config.ts'], {
    cwd: projectRoot,
    timeout: 60_000,
  });

  const workDir = await mkdtemp(join(tmpdir(), 'exodus-migrate-'));
  const database = `exodus-migrate-test-${process.pid}`;
  const admin = postgres(config.getDatabaseUrl({ database: 'postgres' }), { max: 1, connect_timeout: 5 });
  const target = postgres(config.getDatabaseUrl({ database }), { max: 1, connect_timeout: 5 });
  const runMigrate = () =>
    exec(process.execPath, ['build/migrate.js'], {
      cwd: workDir,
      env: { DATABASE_URL: config.getDatabaseUrl({ database }) },
      timeout: 30_000,
    });

  try {
    await mkdir(join(workDir, 'build'), { recursive: true });
    await cp(join(projectRoot, 'build/migrate.js'), join(workDir, 'build/migrate.js'));
    await cp(join(projectRoot, 'migrations'), join(workDir, 'migrations'), { recursive: true });

    const migrationDirs = (await readdir(join(workDir, 'migrations'), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    await withControlLock(ensurePostgres);
    await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE "${database}" TEMPLATE template0`);

    await runMigrate();
    const appliedFirst = await target<{ name: string }[]>`SELECT name FROM drizzle.__drizzle_migrations ORDER BY id`;
    expect(appliedFirst).toHaveLength(migrationDirs.length);
    expect((await target<{ name: string | null }[]>`SELECT to_regclass('public.user') AS name`)[0].name).toBe('"user"');

    await runMigrate();
    const appliedSecond = await target<{ name: string }[]>`SELECT name FROM drizzle.__drizzle_migrations ORDER BY id`;
    expect(appliedSecond).toEqual(appliedFirst);

    const brokenDir = join(workDir, 'migrations/99991231235959_broken');
    await mkdir(brokenDir);
    await writeFile(
      join(brokenDir, 'migration.sql'),
      'CREATE TABLE rollback_sentinel (id integer);\n--> statement-breakpoint\nINVALID SQL;\n',
    );

    await expect(runMigrate()).rejects.toMatchObject({ code: 1 });
    expect(
      (await target<{ name: string | null }[]>`SELECT to_regclass('public.rollback_sentinel') AS name`)[0].name,
    ).toBeNull();
    const appliedAfterFailure = await target<
      { name: string }[]
    >`SELECT name FROM drizzle.__drizzle_migrations ORDER BY id`;
    expect(appliedAfterFailure).toEqual(appliedFirst);
  } finally {
    await target.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => {});
    await admin.end();
    await rm(workDir, { recursive: true, force: true });
  }
});
