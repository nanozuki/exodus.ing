import { test as base, expect, type Page, type BrowserContext } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import { config } from '#lib/server/config.js';
import { ensureDatabase, resetDatabase } from '../../src/scripts/lib/database';
import { testDataset } from '#lib/testing/data.js';
import { databaseSuffix } from './names';

type TestDatabase = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: <T extends Record<string, any> = Record<string, any>>(
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: T[] }>;
};
type Scenario = { prepare: (db: TestDatabase) => Promise<void> };
type PendingSignUp = { subject: string; displayName?: string; username?: string; name?: string; next?: string };
type Fixtures = {
  scenario: Scenario;
  db: TestDatabase;
  sessions: Map<string, string>;
  app: string;
  actor: (username: string) => Promise<Page>;
  pendingSignUp: (signUp: PendingSignUp) => Promise<Page>;
};

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No application port was assigned');
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return address.port;
}

/**
 * Playwright `test` extended with per-test isolated database, application server,
 * and session fixtures.
 *
 * - Each test clones a fresh database keyed by its title and runs `scenario.prepare`
 *   on it; passed tests drop the database, while failed tests preserve it and attach
 *   its name and the application log.
 * - Custom browser contexts must pass `extraHTTPHeaders` so the server recognizes
 *   the local HTTP origin.
 * - `actor(username)` opens a separate authenticated context for a `testDataset`
 *   user; `pendingSignUp` opens one with a pending GitHub sign-up.
 */
export const test = base.extend<Fixtures>({
  scenario: [{ prepare: async () => {} }, { option: true }],
  db: async ({ scenario }, use, info) => {
    const suffix = databaseSuffix(info.title);
    const database = `exodus-${suffix}`;
    info.annotations.push({ type: 'database', description: database });
    const sql = postgres(config.getDatabaseUrl({ database }), { max: 1, connect_timeout: 5 });
    const db: TestDatabase = {
      async query<T extends Record<string, unknown> = Record<string, unknown>>(text: string, values?: unknown[]) {
        const rows = await sql.unsafe(text, values as postgres.ParameterOrJSON<never>[]);
        return { rows: [...rows] as unknown as T[] };
      },
    };
    try {
      await resetDatabase(suffix);
      await ensureDatabase(suffix);
      await scenario.prepare(db);
      await use(db);
    } finally {
      await sql.end();
      if (info.status === 'passed') {
        await resetDatabase(suffix);
      } else {
        console.error(`Preserved E2E database: ${database}`);
        await info.attach('database', { body: database, contentType: 'text/plain' });
      }
    }
  },
  sessions: async ({ db }, use) => {
    const sessions = new Map<string, string>();
    for (const user of testDataset.users) {
      // Mirror the application's `<id>.<secret>` token and stored SHA-256 secret hash.
      const id = randomBytes(24).toString('hex');
      const secret = randomBytes(32).toString('base64url');
      await db.query('INSERT INTO session (id, user_id, secret_hash, expires_at) VALUES ($1, $2, $3, $4)', [
        id,
        user.id,
        createHash('sha256').update(secret).digest('hex'),
        new Date(Date.now() + 86_400_000),
      ]);
      sessions.set(user.username, `${id}.${secret}`);
    }
    await use(sessions);
  },
  app: async ({ db, sessions }, use, info) => {
    void db;
    void sessions;
    const port = await availablePort();
    const origin = `http://localhost:${port}`;
    const app = spawn(process.execPath, ['build/index.js'], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        SHUTDOWN_TIMEOUT: '1',
        PROTOCOL_HEADER: 'x-forwarded-proto',
        APP_URL: origin,
        DATABASE_URL: config.getDatabaseUrl({ database: `exodus-${databaseSuffix(info.title)}` }),
        GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID ?? 'e2e-client',
        GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET ?? 'e2e-secret',
        GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? 'e2e-google-client',
        GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ?? 'e2e-google-secret',
        TELEGRAM_CLIENT_ID: process.env.TELEGRAM_CLIENT_ID ?? 'e2e-telegram-client',
        TELEGRAM_CLIENT_SECRET: process.env.TELEGRAM_CLIENT_SECRET ?? 'e2e-telegram-secret',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    let startupError: Error | undefined;
    app.on('error', (error) => {
      startupError = error;
    });
    app.stdout.on('data', (data: Buffer) => {
      logs += data.toString();
    });
    app.stderr.on('data', (data: Buffer) => {
      logs += data.toString();
    });
    const exited = new Promise<void>((resolve) => app.once('close', () => resolve()));
    try {
      const deadline = Date.now() + 20_000;
      for (;;) {
        if (startupError) throw startupError;
        if (app.exitCode !== null || app.signalCode !== null)
          throw new Error(`Application exited during startup:\n${logs}`);
        try {
          const response = await fetch(origin, {
            headers: { 'x-forwarded-proto': 'http' },
            signal: AbortSignal.timeout(1000),
          });
          if (response.ok) break;
        } catch {
          // The deployment server may not have bound its socket yet.
        }
        if (Date.now() >= deadline) throw new Error(`Application readiness timed out:\n${logs}`);
        await delay(100);
      }
      await use(origin);
    } finally {
      app.kill('SIGTERM');
      const killTimer = setTimeout(() => app.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(killTimer);
      if (info.status !== 'passed') await info.attach('application.log', { body: logs, contentType: 'text/plain' });
    }
  },
  baseURL: async ({ app }, use) => {
    await use(app);
  },
  extraHTTPHeaders: { 'x-forwarded-proto': 'http' },
  actor: async ({ browser, app, sessions }, use) => {
    const contexts: BrowserContext[] = [];
    try {
      await use(async (username) => {
        const session = sessions.get(username);
        if (!session) throw new Error(`No prepared session for ${username}`);
        const context = await browser.newContext({ baseURL: app, extraHTTPHeaders: { 'x-forwarded-proto': 'http' } });
        contexts.push(context);
        await context.addCookies([{ name: 'auth_session', value: session, url: app, httpOnly: true, sameSite: 'Lax' }]);
        return context.newPage();
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  },
  pendingSignUp: async ({ browser, app, db }, use) => {
    const contexts: BrowserContext[] = [];
    try {
      await use(async ({ subject, displayName, username, name, next }) => {
        // Mirror the application's `<id>.<secret>` token and its `sign_up` payload.
        const id = randomBytes(24).toString('hex');
        const secret = randomBytes(32).toString('base64url');
        const payload = { identity: { provider: 'github', subject }, displayName, hints: { username, name }, next };
        await db.query(
          'INSERT INTO pre_auth_session (id, secret_hash, purpose, payload, expires_at) VALUES ($1, $2, $3, $4, $5)',
          [id, createHash('sha256').update(secret).digest('hex'), 'sign_up', payload, new Date(Date.now() + 600_000)],
        );
        const context = await browser.newContext({ baseURL: app, extraHTTPHeaders: { 'x-forwarded-proto': 'http' } });
        contexts.push(context);
        await context.addCookies([
          { name: 'pre_auth_session', value: `${id}.${secret}`, url: app, httpOnly: true, sameSite: 'Lax' },
        ]);
        return context.newPage();
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  },
});

export { expect };
