import { z } from 'zod';
import { identityProviderSchema } from './user';

/**
 * A persisted session. `id` is a non-secret lookup key and `secretHash` is `hashSessionSecret` of the secret. The
 * secret itself is never stored, so no stored field forms a working token.
 */
export type Session = {
  id: string;
  userId: string;
  secretHash: string;
  expiresAt: Date;
};

/** The flow a pre-auth session belongs to; it determines the session's payload shape. */
export enum PreAuthPurpose {
  SignUp = 'sign_up',
  AccountLink = 'account_link',
}

/**
 * Parses each purpose's payload, the source of its `PreAuthPayload` type. A `sign_up` payload holds the verified
 * identity, its `displayName` when the provider returned one, the provider's suggested `username` and `name`, and the
 * requested post-sign-in `next`, unsanitized. An
 * `account_link` payload records that the user `userId`, signed in with the auth session `authSessionId`, has just
 * re-authenticated and may link one identity at `provider`.
 */
export const preAuthPayloadSchemas = {
  [PreAuthPurpose.SignUp]: z.object({
    identity: z.object({ provider: identityProviderSchema, subject: z.string() }),
    displayName: z.string().optional(),
    hints: z.object({ username: z.string().optional(), name: z.string().optional() }),
    next: z.string().optional(),
  }),
  [PreAuthPurpose.AccountLink]: z.object({
    userId: z.string(),
    authSessionId: z.string(),
    provider: identityProviderSchema,
  }),
} satisfies { [P in PreAuthPurpose]: z.ZodType };

export type PreAuthPayload<P extends PreAuthPurpose> = z.infer<(typeof preAuthPayloadSchemas)[P]>;

/**
 * A persisted pre-auth session: short-lived, single-use state for a flow that holds a provider round trip's result
 * before acting on it, such as sign-up or linking a sign-in method. `id` is a non-secret lookup key and `secretHash` is
 * `hashSessionSecret` of the secret; the secret itself is never stored. Without a type argument it is a union
 * discriminated by `purpose`, whose `payload` has that purpose's shape.
 */
export type PreAuthSession<P extends PreAuthPurpose = PreAuthPurpose> = {
  [K in P]: { id: string; purpose: K; secretHash: string; payload: PreAuthPayload<K>; expiresAt: Date };
}[P];

const hexAlphabet = '0123456789abcdef';

/**
 * Resolves to the lowercase hexadecimal SHA-256 digest of the secret's UTF-8 bytes, the value stored as
 * `Session.secretHash` and `PreAuthSession.secretHash`. Session creation and verification both use it. It uses Web
 * Crypto, available in the server and in secure browser contexts.
 */
export async function hashSessionSecret(secret: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  // Hex encoding adapted from @oslojs/encoding (MIT, Copyright (c) 2024 pilcrowOnPaper).
  let hex = '';
  for (const byte of digest) {
    hex += hexAlphabet[byte >> 4] + hexAlphabet[byte & 0x0f];
  }
  return hex;
}
