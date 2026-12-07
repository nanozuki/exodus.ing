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
 * The per-sign-in secrets a provider generates with its authorization URL. Keep them where only this browser can
 * return them, such as an HTTP-only cookie, and pass them back unchanged with the callback. `state` binds the callback
 * to this browser; `codeVerifier` is the PKCE verifier (RFC 7636) whose challenge the URL carries;
 * `nonce`, when the adapter sends it in the authorization request, is the value the provider must echo in its ID token.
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
  /** Generates fresh `checks` and returns the provider's authorization URL bound to them. */
  createAuthUrl(): Promise<{ url: URL; checks: AuthChecks }>;

  /**
   * Exchanges `response.code` for the identity it grants, proving possession of the `checks` that `createAuthUrl`
   * returned. A provider that announces RFC 9207 issuer identification rejects a missing or different `response.iss`;
   * any other provider ignores it. Check that the callback's `state` equals `checks.state` before calling. A failure
   * reaching or verifying with the provider throws EXTERNAL_API_ERROR whose message is the failure's `code`, when it has
   * one, and its message.
   */
  verifyCallback(params: { response: AuthResponse; checks: AuthChecks }): Promise<VerifiedIdentity>;
}
