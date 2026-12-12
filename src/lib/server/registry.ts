import type { IdentityProvider } from '#lib/models/user.js';
import { GitHubSignIn } from '#lib/server/adapters/github_auth.js';
import { GoogleSignIn } from '#lib/server/adapters/google_auth.js';
import type { SignInProvider } from '#lib/server/adapters/sign_in_provider.js';
import { TelegramSignIn } from '#lib/server/adapters/telegram_auth.js';
import { getDatabase } from '#lib/server/db/index.js';
import type { AppDatabase } from '#lib/server/db/schema.js';
import { getConfig } from './config';

/**
 * Reads configuration and initializes `db` and `signInProviders`. Await it before using either binding. Calling it
 * again replaces both without closing the previous database pool.
 */
export async function buildServices(): Promise<void> {
  const config = getConfig();
  db = await getDatabase(config);
  signInProviders = {
    github: new GitHubSignIn(config),
    google: new GoogleSignIn(config),
    telegram: new TelegramSignIn(config),
  };
}

/** Set by `buildServices`. Request entry points pass it explicitly to repository operations and use cases. */
export let db: AppDatabase;

/**
 * The configured sign-in adapter for each identity provider, assigned by `buildServices`. `telegram` is typed as its
 * adapter so the Telegram handoff page can reach `TelegramSignIn.handoff`.
 */
export let signInProviders: Record<IdentityProvider, SignInProvider> & { telegram: TelegramSignIn };
