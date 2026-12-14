import { query } from '$app/server';
import z from 'zod';
import { signInProviders } from '#lib/server/registry.js';

const base64url = (length: string) => new RegExp(`^[A-Za-z0-9_-]{${length}}$`);

const handoffSchema = z.object({
  state: z.string().regex(base64url('1,128')),
  // The length of an S256 challenge.
  codeChallenge: z.string().regex(base64url('43')),
  nonce: z.string().regex(base64url('1,128')),
});

/**
 * Returns the Telegram handoff parameters for a round trip.
 *
 * `authorizationUrl` and `clientId` come from server configuration rather than
 * the URL, so a crafted link cannot redirect sign-in through another bot.
 */
export const loadPageData = query(handoffSchema, async ({ state, codeChallenge, nonce }) => {
  const { authorizationUrl, clientId } = signInProviders.telegram.handoff({ state, codeChallenge });
  return { authorizationUrl: authorizationUrl.href, clientId, state, nonce };
});
