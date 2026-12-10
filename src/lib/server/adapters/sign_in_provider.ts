// sign_in_provider.ts defines what every external sign-in provider adapter offers, so entry points can run any
// provider's redirect-and-callback round trip the same way.

import { z } from 'zod';
import type { IdentityProvider } from '#lib/models/user.js';

/**
 * Parses `AuthChecks` that an entry point stored outside the program, such as in a cookie; every present value is
 * nonempty.
 */
export const authChecksSchema = z.object({
  state: z.string().min(1),
  codeVerifier: z.string().min(1),
  nonce: z.string().min(1).optional(),
});

/**
 * The per-sign-in values a provider generates with the URL `createAuthUrl` returns. Keep them where only this browser
 * can return them, such as an HTTP-only cookie, and pass them back unchanged with the callback. `state` binds the
 * callback to this browser; `codeVerifier` is the PKCE verifier (RFC 7636), the one secret, whose challenge the URL
 * carries; `nonce`, when the adapter sends it to the provider, is the value the provider must echo in its ID token.
 */
export type AuthChecks = z.infer<typeof authChecksSchema>;

/**
 * What the provider's callback returns for `verifyCallback`: the authorization `code`, and `iss` when the callback
 * carries one (RFC 9207). Copy both from the callback's query unchanged; the callback's `state` is compared with
 * `AuthChecks.state` before this is built.
 */
export type AuthResponse = { code: string; iss?: string };

/**
 * An identity the provider has verified, in the shape `signInWithIdentity` takes: `subject` is the provider's stable
 * user ID as text; `displayName` is the nonempty name the user knows this account by at the provider, absent when the
 * provider returns none; and `hints` are profile values the provider suggests for sign-up, each absent when it has
 * none. Every value comes from profile data the adapter's authorization scopes already return.
 */
export type VerifiedIdentity = {
  identity: { provider: IdentityProvider; subject: string };
  displayName?: string;
  hints: { username?: string; name?: string };
};

/** An external sign-in provider. Its methods are independent of requests and cookies. */
export interface SignInProvider {
  /**
   * Generates fresh `checks` and returns the URL to send the browser to to start authorization, bound to them: the
   * provider's authorization page, or a page of this app that continues to the provider. Either way the round trip
   * ends at this provider's callback with `checks.state`.
   */
  createAuthUrl(): Promise<{ url: URL; checks: AuthChecks }>;

  /**
   * Exchanges `response.code` for the identity it grants, proving possession of the `checks` that `createAuthUrl`
   * returned. A provider that announces RFC 9207 issuer identification rejects a missing or different `response.iss`;
   * any other provider ignores it. Check that the callback's `state` equals `checks.state` before calling. A failure
   * reaching or verifying with the provider throws EXTERNAL_API_ERROR whose message is the failure's `code`, when it has
   * one, and its message.
   */
  verifyCallback(params: { response: AuthResponse; checks: AuthChecks }): Promise<VerifiedIdentity>;

  /**
   * Present only on a provider whose round trip can also end with an ID token that the provider hands to this app's
   * page instead of an authorization code, which the page then posts to the callback. Verifies `idToken` against the
   * `checks` that `createAuthUrl` returned and returns the identity it grants, in the same shape and with the same
   * subject as `verifyCallback`. Check that the posted `state` equals `checks.state` before calling. A token that fails
   * verification throws EXTERNAL_API_ERROR whose message is the failure's `code`, when it has one, and its message.
   */
  verifyIdToken?(params: { idToken: string; checks: AuthChecks }): Promise<VerifiedIdentity>;
}
