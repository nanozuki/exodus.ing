// telegram_auth.ts implements the browser redirect and server-side code exchange for Telegram sign-in.

import * as client from 'openid-client';
import { z } from 'zod';
import { throwError } from '#lib/errors.js';
import type { Config } from '#lib/server/config.js';
import type { AuthChecks, AuthResponse, SignInProvider, VerifiedIdentity } from './sign_in_provider';

const issuer = 'https://oauth.telegram.org';
const claimsSchema = z.object({
  sub: z.string().min(1),
  preferred_username: z.string().min(1).optional().catch(undefined),
  name: z.string().min(1).optional().catch(undefined),
});

/**
 * Telegram sign-in through `https://oauth.telegram.org`. A BotFather Login Widget with the default RS256 signing
 * algorithm must allow the callback at `/auth/telegram/callback` on `appUrl`'s origin. Construction makes no network
 * requests.
 */
export class TelegramSignIn implements SignInProvider {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private oidc?: client.Configuration;

  /**
   * Uses the Telegram credentials from BotFather and the configured public application URL. Throws TypeError when
   * `config.appUrl` is not an absolute URL.
   */
  constructor(config: Config) {
    this.clientId = config.telegramClientId;
    this.clientSecret = config.telegramClientSecret;
    this.redirectUri = new URL('/auth/telegram/callback', config.appUrl).href;
  }

  private configuration(): client.Configuration {
    if (!this.oidc) {
      // Telegram documents Base64 of the raw ID and secret. ClientSecretBasic percent-encodes characters such as `-`.
      const credentials = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
      const config = new client.Configuration(
        {
          issuer,
          authorization_endpoint: `${issuer}/auth`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/.well-known/jwks.json`,
        },
        this.clientId,
        { id_token_signed_response_alg: 'RS256' },
        (_server, _client, _body, headers) => headers.set('authorization', `Basic ${credentials}`),
      );
      // openid-client trusts the token endpoint's TLS by default; require a valid Telegram signature as well.
      client.enableNonRepudiationChecks(config);
      this.oidc = config;
    }
    return this.oidc;
  }

  /**
   * Returns Telegram's browser authorization URL for `openid profile`, with a fresh random state and S256 PKCE
   * challenge. No nonce is sent in this flow. Telegram's authorization page controls whether to offer an app handoff.
   */
  async createAuthUrl(): Promise<{ url: URL; checks: AuthChecks }> {
    const checks = { state: client.randomState(), codeVerifier: client.randomPKCECodeVerifier() };
    const url = client.buildAuthorizationUrl(this.configuration(), {
      redirect_uri: this.redirectUri,
      scope: 'openid profile',
      state: checks.state,
      code_challenge: await client.calculatePKCECodeChallenge(checks.codeVerifier),
      code_challenge_method: 'S256',
    });
    return { url, checks };
  }

  /**
   * Exchanges the authorization code using HTTP Basic client authentication and the stored PKCE verifier. Telegram
   * does not announce RFC 9207, so this ignores `response.iss`. Requires an unexpired ID token issued by Telegram for
   * this client, with an RS256 signature verified against Telegram's published keys. Returns provider `telegram`
   * and the token's `sub` as the subject. Nonempty `preferred_username` and `name` claims supply the respective
   * sign-up hints, and the display name is `preferred_username`, or `name` without one; neither email nor phone is
   * requested or used. An exchange failure or invalid token throws
   * EXTERNAL_API_ERROR for the operation `Telegram 登录`.
   */
  async verifyCallback(params: { response: AuthResponse; checks: AuthChecks }): Promise<VerifiedIdentity> {
    const { response, checks } = params;
    // Rebuilt from the configured redirect URI, so the token request never depends on the request's Host.
    const callback = new URL(this.redirectUri);
    callback.searchParams.set('code', response.code);
    callback.searchParams.set('state', checks.state);
    try {
      const tokens = await client.authorizationCodeGrant(
        this.configuration(),
        callback,
        { expectedState: checks.state, pkceCodeVerifier: checks.codeVerifier, idTokenExpected: true },
        // Telegram documents client_id in the request body even when authenticating with HTTP Basic.
        { client_id: this.clientId },
      );
      const { sub, preferred_username: username, name } = claimsSchema.parse(tokens.claims());
      const displayName = username ?? name;
      return {
        identity: { provider: 'telegram', subject: sub },
        ...(displayName === undefined ? {} : { displayName }),
        hints: { ...(username === undefined ? {} : { username }), ...(name === undefined ? {} : { name }) },
      };
    } catch (error) {
      return throwError('EXTERNAL_API_ERROR', {
        operation: 'Telegram 登录',
        message: error instanceof Error && 'code' in error ? `${error.code}: ${error.message}` : String(error),
      });
    }
  }
}
