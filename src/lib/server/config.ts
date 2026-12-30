import { z } from 'zod';
import { throwError } from '#lib/errors.js';

export type DatabaseUrlOptions = {
  database?: string;
  direct?: boolean;
};

export interface Config {
  readonly githubClientId: string;
  readonly githubClientSecret: string;
  readonly googleClientId: string;
  readonly googleClientSecret: string;
  readonly telegramClientId: string;
  readonly telegramClientSecret: string;
  readonly appUrl: string;
  readonly playwrightChromiumExecutablePath: string | undefined;
  /**
   * Builds a PostgreSQL connection URL from `DATABASE_URL`.
   *
   * - `database`: replaces the database name in the URL path.
   * - `direct`: strips `-pooler` from the hostname for Neon direct connections.
   * - Throws `MISSING_CONFIG` (`DATABASE_URL`) when absent or not a `postgres://` or `postgresql://` URL.
   */
  getDatabaseUrl(options?: DatabaseUrlOptions): string;
}

const databaseUrlSchema = z.string().transform((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Invalid URL' });
    return z.NEVER;
  }
  if ((url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') || !url.hostname) {
    ctx.addIssue({ code: 'custom', message: 'Expected a postgres:// or postgresql:// URL with a hostname' });
    return z.NEVER;
  }
  return url;
});

function lazy<T>(item: string, schema: z.ZodType<T>, env: Record<string, string | undefined>): () => T {
  let cached: { value: T } | undefined;
  return () => {
    if (cached) return cached.value;
    const result = schema.safeParse(env[item]);
    if (!result.success) {
      return throwError('MISSING_CONFIG', { item });
    }
    cached = { value: result.data };
    return cached.value;
  };
}

/**
 * Creates a lazily parsed, per-key cached `Config` backed by `env`.
 *
 * - Each variable is validated on first access and cached for the lifetime of the returned instance; validation failures
 *   are not cached and throw `MISSING_CONFIG` naming the variable.
 * - Required string variables accept an empty string; `APP_URL` must be a valid URL and `DATABASE_URL` must be a
 *   `postgres://` or `postgresql://` URL.
 */
export function createConfig(env: Record<string, string | undefined>): Config {
  const githubClientId = lazy('GITHUB_CLIENT_ID', z.string(), env);
  const githubClientSecret = lazy('GITHUB_CLIENT_SECRET', z.string(), env);
  const googleClientId = lazy('GOOGLE_CLIENT_ID', z.string(), env);
  const googleClientSecret = lazy('GOOGLE_CLIENT_SECRET', z.string(), env);
  const telegramClientId = lazy('TELEGRAM_CLIENT_ID', z.string(), env);
  const telegramClientSecret = lazy('TELEGRAM_CLIENT_SECRET', z.string(), env);
  const appUrl = lazy('APP_URL', z.url(), env);
  const playwrightChromiumExecutablePath = lazy('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH', z.string().optional(), env);
  const databaseUrl = lazy('DATABASE_URL', databaseUrlSchema, env);

  return {
    get githubClientId() {
      return githubClientId();
    },
    get githubClientSecret() {
      return githubClientSecret();
    },
    get googleClientId() {
      return googleClientId();
    },
    get googleClientSecret() {
      return googleClientSecret();
    },
    get telegramClientId() {
      return telegramClientId();
    },
    get telegramClientSecret() {
      return telegramClientSecret();
    },
    get appUrl() {
      return appUrl();
    },
    get playwrightChromiumExecutablePath() {
      return playwrightChromiumExecutablePath();
    },
    getDatabaseUrl(options?: DatabaseUrlOptions): string {
      const url = new URL(databaseUrl().href);
      if (options?.direct) {
        url.hostname = url.hostname.replace('-pooler', '');
      }
      if (options?.database !== undefined) {
        url.pathname = `/${encodeURIComponent(options.database)}`;
      }
      return url.href;
    },
  };
}

/** Process-wide runtime configuration backed by `process.env`. */
export const config: Config = createConfig(process.env);
