import { defineParams } from '@sveltejs/kit/params';
import type { IdentityProvider } from '#lib/models/user.js';

// SvelteKit loads this file with Node itself during the build, and Node cannot resolve the extensionless relative
// imports inside the models, so only a type import, which Node erases, may reach them. The record's type makes the
// compiler reject a provider missing from it or one that does not exist.
const identityProviders: Record<IdentityProvider, true> = { github: true, google: true, telegram: true };

/** Route parameter matchers. `[provider=identity_provider]` matches only a supported `IdentityProvider`. */
export const params = defineParams({
  identity_provider: (param): IdentityProvider | undefined =>
    Object.hasOwn(identityProviders, param) ? (param as IdentityProvider) : undefined,
});
