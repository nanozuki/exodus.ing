// postgres.ts controls this checkout's PostgreSQL cluster in .direnv/pg, independently of the caller's working
// directory.

import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import { z } from 'zod';
import { config } from '#lib/server/config.js';

const exec = promisify(execFile);
const processStatusSchema = z.array(z.object({ name: z.string(), is_running: z.boolean(), exit_code: z.number() }));

const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const stateDir = new URL('../../../.direnv/', import.meta.url);
const lockDir = new URL('pg-control.lock/', stateDir);

/**
 * Runs `fn` while holding `.direnv/pg-control.lock`, releasing it when `fn` settles.
 *
 * - Not reentrant; times out after 120 seconds if another holder does not release the lock.
 * - Stale locks are not removed automatically and require manual cleanup.
 */
export async function withControlLock<T>(fn: () => Promise<T>): Promise<T> {
  await mkdir(stateDir, { recursive: true });
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      await mkdir(lockDir);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (Date.now() >= deadline)
        throw new Error('Timed out waiting for .direnv/pg-control.lock; check other callers or remove a stale lock.', {
          cause: error,
        });
      await delay(100);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lockDir, { recursive: true });
  }
}

async function processCompose(...args: string[]): Promise<string> {
  const { stdout } = await exec('nix', ['run', '.#pg', '--', ...args], {
    cwd: projectRoot,
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Returns process states for this checkout's PostgreSQL manager, or `null` when the manager is not running.
 *
 * Other command or connection failures reject; bounded at 120 seconds.
 */
export async function postgresStatus(): Promise<{ name: string; is_running: boolean; exit_code: number }[] | null> {
  try {
    return processStatusSchema.parse(JSON.parse(await processCompose('process', 'list', '-o', 'json')));
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? '';
    if (/dial unix.*(?:no such file|connection refused)/is.test(stderr)) return null;
    throw error;
  }
}

/**
 * Starts this checkout's PostgreSQL if needed and waits up to 30 seconds until it accepts SQL.
 *
 * - Caller must hold the control lock (`withControlLock`).
 * - Throws if a managed process exited nonzero, startup times out, or the connected server's data directory is not `.direnv/pg`.
 */
export async function ensurePostgres(): Promise<void> {
  const status = await postgresStatus();
  if (status === null) {
    await processCompose('up', '-D', '--log-file', '.direnv/pg-process-compose.log');
  } else if (!status.find((entry) => entry.name === 'pg')?.is_running) {
    if (status.some((entry) => entry.exit_code !== 0)) {
      throw new Error('PostgreSQL process failed; inspect .direnv/pg-process-compose.log.');
    }
    await processCompose('process', 'start', 'pg');
  }
  const deadline = Date.now() + 30_000;
  for (;;) {
    const client = postgres(config.getDatabaseUrl({ database: 'postgres' }), { max: 1, connect_timeout: 1 });
    try {
      const [row] = await client<{ data_directory: string }[]>`SHOW data_directory`;
      if ((await realpath(row.data_directory)) !== (await realpath(new URL('pg/', stateDir)))) {
        throw new Error('The configured connection belongs to another PostgreSQL cluster.');
      }
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!['ECONNREFUSED', '57P03', 'ECONNRESET', 'CONNECT_TIMEOUT'].includes(code ?? '') || Date.now() >= deadline) {
        throw new Error('PostgreSQL is unavailable; inspect .direnv/pg-process-compose.log.', { cause: error });
      }
    } finally {
      await client.end();
    }
    await delay(200);
  }
}

/**
 * Stops this checkout's PostgreSQL and waits up to 30 seconds for the postmaster to exit, keeping data intact.
 *
 * - Caller must hold the control lock (`withControlLock`).
 * - Throws if the PID file is invalid or the process does not exit before the timeout.
 */
export async function stopPostgres(): Promise<void> {
  if (await postgresStatus()) await processCompose('down');
  const deadline = Date.now() + 30_000;
  for (;;) {
    let pid: number;
    try {
      pid = Number((await readFile(new URL('pg/postmaster.pid', stateDir), 'utf8')).split('\n')[0]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('Invalid PostgreSQL PID file; refusing to remove data.');
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
      throw error;
    }
    if (Date.now() >= deadline) throw new Error('PostgreSQL is still running; refusing to remove data.');
    await delay(100);
  }
}
