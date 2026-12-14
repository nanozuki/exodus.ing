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
 * Zod schemas for each `PreAuthPurpose` payload (the source of `PreAuthPayload`).
 *
 * - `sign_up`: holds the verified identity, optional provider `displayName`, suggested `username`/`name`, and unsanitized `next` path.
 * - `account_link`: records that `userId` (on `authSessionId`) recently re-authenticated to link one `provider` identity.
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
 * Persisted short-lived, single-use state holding a provider round trip's result (e.g. sign-up or account linking).
 *
 * `id` is a non-secret lookup key and `secretHash` is `hashSessionSecret` of the secret; the secret itself is never stored.
 */
export type PreAuthSession<P extends PreAuthPurpose = PreAuthPurpose> = {
  [K in P]: { id: string; purpose: K; secretHash: string; payload: PreAuthPayload<K>; expiresAt: Date };
}[P];

const hexAlphabet = '0123456789abcdef';

/**
 * Returns the lowercase hex SHA-256 digest of `secret` stored as `Session.secretHash` and `PreAuthSession.secretHash`.
 *
 * Requires Web Crypto (available on the server and in secure browser contexts).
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
