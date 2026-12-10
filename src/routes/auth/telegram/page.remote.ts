import { query } from '$app/server';
import z from 'zod';
import { signInProviders } from '#lib/server/registry.js';

const base64url = (length: string) => new RegExp(`^[A-Za-z0-9_-]{${length}}$`);

const handoffSchema = z.object({
  state: z.string().regex(base64url('1,128')),
  codeChallenge: z.string().regex(base64url('43')),
  nonce: z.string().regex(base64url('1,128')),
});

/**
 * Returns what the Telegram handoff page needs for the round trip whose `state`, `codeChallenge`, and `nonce` its URL
 * carries: `authorizationUrl` and `clientId` from `TelegramSignIn.handoff`, which come from server configuration rather
 * than the URL, so a crafted link cannot send a sign-in through another bot; and the validated `state` and `nonce`.
 * `state` and `nonce` must be 1 to 128 base64url characters and `codeChallenge` exactly 43, the length of an S256
 * challenge; other input fails SvelteKit's remote validation with 400.
 */
export const loadPageData = query(handoffSchema, async ({ state, codeChallenge, nonce }) => {
  const { authorizationUrl, clientId } = signInProviders.telegram.handoff({ state, codeChallenge });
  return { authorizationUrl: authorizationUrl.href, clientId, state, nonce };
});
