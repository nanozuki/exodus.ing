import type { IdentityProvider } from '#lib/models/user.js';
import type { Config } from '#lib/server/config.js';
import { GitHubSignIn } from './github_auth';
import { GoogleSignIn } from './google_auth';
import { nameResolver } from './name_resolver';
import type { SignInProvider } from './sign_in_provider';

/**
 * Constructs a fresh sign-in provider for every identity provider, keyed by it in `signIn`, and exposes the shared DNS
 * lookup. Construction makes no network request; adapters make them only when their methods are invoked.
 */
export function createAdapterSet(config: Config) {
  const signIn: Record<IdentityProvider, SignInProvider> = {
    github: new GitHubSignIn(config),
    google: new GoogleSignIn(config),
  };
  return {
    signIn,
    name_resolver: nameResolver,
  };
}

export type AdapterSet = ReturnType<typeof createAdapterSet>;
