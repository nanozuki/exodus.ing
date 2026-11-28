import type { Config } from '#lib/server/config.js';
import { GitHubSignIn } from './github_auth';
import { nameResolver } from './name_resolver';
import type { SignInProvider } from './sign_in_provider';

/**
 * Constructs a fresh GitHub sign-in provider and exposes the shared DNS lookup. Construction makes no network request;
 * adapters make them only when their methods are invoked.
 */
export function createAdapterSet(config: Config) {
  const github: SignInProvider = new GitHubSignIn(config);
  return {
    github,
    name_resolver: nameResolver,
  };
}

export type AdapterSet = ReturnType<typeof createAdapterSet>;
