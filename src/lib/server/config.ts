import { z } from 'zod';
import { throwError } from '#lib/errors.js';

export type DatabaseConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  channelBinding: 'disable' | 'prefer' | 'require';
};

export type Config = {
  githubClientId: string;
  githubClientSecret: string;
  googleClientId: string;
  googleClientSecret: string;
  telegramClientId: string;
  telegramClientSecret: string;
  appUrl: string;
  database: DatabaseConfig;
};

const databaseEnvSchema = z.object({
  PGHOST: z.string(),
  PGPORT: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(65535)),
  PGUSER: z.string(),
  PGPASSWORD: z.string(),
  PGDATABASE: z.string(),
  PGCHANNELBINDING: z.string().optional(),
});

const envSchema = databaseEnvSchema.extend({
  GITHUB_CLIENT_ID: z.string(),
  GITHUB_CLIENT_SECRET: z.string(),
  GOOGLE_CLIENT_ID: z.string(),
  GOOGLE_CLIENT_SECRET: z.string(),
  TELEGRAM_CLIENT_ID: z.string(),
  TELEGRAM_CLIENT_SECRET: z.string(),
  APP_URL: z.string(),
});

function toDatabaseConfig(vars: z.infer<typeof databaseEnvSchema>): DatabaseConfig {
  return {
    host: vars.PGHOST,
    port: vars.PGPORT,
    user: vars.PGUSER,
    password: vars.PGPASSWORD,
    database: vars.PGDATABASE,
    channelBinding:
      vars.PGCHANNELBINDING === 'require' || vars.PGCHANNELBINDING === 'prefer' ? vars.PGCHANNELBINDING : 'disable',
  };
}

/**
 * Reads only PostgreSQL connection variables from `env`, throwing `MISSING_CONFIG` on missing or invalid values.
 * Unrecognized or absent `PGCHANNELBINDING` defaults to `'disable'`.
 */
export function getDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const result = databaseEnvSchema.safeParse(env);
  if (!result.success) {
    return throwError('MISSING_CONFIG', { item: String(result.error.issues[0].path[0]) });
  }
  return toDatabaseConfig(result.data);
}

/**
 * Reads runtime configuration from `env` on each call.
 *
 * - Required string variables accept an empty string; `PGPORT` must be decimal digits from 1 to 65535.
 * - Throws `MISSING_CONFIG` naming the first missing or invalid variable.
 * - Unrecognized or absent `PGCHANNELBINDING` defaults to `'disable'`.
 */
export function getConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    return throwError('MISSING_CONFIG', { item: String(result.error.issues[0].path[0]) });
  }
  const vars = result.data;
  return {
    githubClientId: vars.GITHUB_CLIENT_ID,
    githubClientSecret: vars.GITHUB_CLIENT_SECRET,
    googleClientId: vars.GOOGLE_CLIENT_ID,
    googleClientSecret: vars.GOOGLE_CLIENT_SECRET,
    telegramClientId: vars.TELEGRAM_CLIENT_ID,
    telegramClientSecret: vars.TELEGRAM_CLIENT_SECRET,
    appUrl: vars.APP_URL,
    database: toDatabaseConfig(vars),
  };
}
