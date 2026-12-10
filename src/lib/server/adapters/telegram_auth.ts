// telegram_auth.ts implements Telegram sign-in: the browser redirect and server-side code exchange, and the
// verification of the ID token that Telegram's in-app login hands to the handoff page.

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
 * Telegram sign-in through `https://oauth.telegram.org`. Each round trip starts at this app's handoff page,
 * `/auth/telegram` on `appUrl`'s origin, which sends an ordinary browser on to Telegram's authorization page and runs
 * Telegram's in-app login inside Telegram's in-app browser. A BotFather Login Widget with the default RS256 signing
 * algorithm must allow both the callback at `/auth/telegram/callback` and `appUrl`'s origin itself, by which Telegram
 * identifies the in-app login. Construction makes no network requests.
 */
export class TelegramSignIn implements SignInProvider {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly handoffUrl: string;
  private codeFlow?: client.Configuration;
  private idTokenFlow?: client.Configuration;

  /**
   * Uses the Telegram credentials from BotFather and the configured public application URL. Throws TypeError when
   * `config.appUrl` is not an absolute URL.
   */
  constructor(config: Config) {
    this.clientId = config.telegramClientId;
    this.clientSecret = config.telegramClientSecret;
    this.redirectUri = new URL('/auth/telegram/callback', config.appUrl).href;
    this.handoffUrl = new URL('/auth/telegram', config.appUrl).href;
  }

  private newConfiguration(): client.Configuration {
    // Telegram documents Base64 of the raw ID and secret. ClientSecretBasic percent-encodes characters such as `-`.
    const credentials = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    return new client.Configuration(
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
  }

  // The authorization code flow, for the browser redirect and the code exchange.
  private codeFlowConfiguration(): client.Configuration {
    if (!this.codeFlow) {
      this.codeFlow = this.newConfiguration();
      // openid-client trusts the token endpoint's TLS by default; require a valid Telegram signature as well.
      client.enableNonRepudiationChecks(this.codeFlow);
    }
    return this.codeFlow;
  }

  // The `id_token` response type, which the in-app login uses. openid-client binds the response type to a
  // configuration, so it cannot share the code flow's.
  private idTokenFlowConfiguration(): client.Configuration {
    if (!this.idTokenFlow) {
      this.idTokenFlow = this.newConfiguration();
      client.useIdTokenResponseType(this.idTokenFlow);
    }
    return this.idTokenFlow;
  }

  /**
   * Generates a random `state`, PKCE code verifier, and `nonce`, each 32 random bytes as unpadded base64url, and
   * returns them with the URL of the handoff page, `/auth/telegram` on `appUrl`'s origin, whose search parameters
   * `state`, `code_challenge`, and `nonce` carry the `state`, the verifier's S256 challenge, and the `nonce`; the URL
   * carries no secret. The page continues with `handoff`.
   */
  async createAuthUrl(): Promise<{ url: URL; checks: AuthChecks }> {
    const checks = {
      state: client.randomState(),
      codeVerifier: client.randomPKCECodeVerifier(),
      nonce: client.randomNonce(),
    };
    const url = new URL(this.handoffUrl);
    url.searchParams.set('state', checks.state);
    url.searchParams.set('code_challenge', await client.calculatePKCECodeChallenge(checks.codeVerifier));
    url.searchParams.set('nonce', checks.nonce);
    return { url, checks };
  }

  /**
   * Returns what the handoff page needs to continue the round trip whose `state` and S256 `codeChallenge` its URL
   * carries: `authorizationUrl`, Telegram's browser authorization URL for `openid profile` with this client's ID and
   * callback, `state`, and the challenge, for an ordinary browser; and `clientId`, for Telegram's in-app login. No nonce
   * is sent in the browser flow. The values are used as given: Telegram rejects a malformed one.
   */
  handoff(params: { state: string; codeChallenge: string }): { authorizationUrl: URL; clientId: string } {
    const authorizationUrl = client.buildAuthorizationUrl(this.codeFlowConfiguration(), {
      redirect_uri: this.redirectUri,
      scope: 'openid profile',
      state: params.state,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    });
    return { authorizationUrl, clientId: this.clientId };
  }

  /**
   * Exchanges the authorization code using HTTP Basic client authentication and the stored PKCE verifier. Telegram
   * does not announce RFC 9207, so this ignores `response.iss`. Requires an unexpired ID token issued by Telegram for
   * this client, with an RS256 signature verified against Telegram's published keys. Returns provider `telegram`
   * and the token's `sub` as the subject. Nonempty `preferred_username` and `name` claims supply the respective
   * sign-up hints, and the display name is `preferred_username`, or `name` without one; neither email nor phone is
   * requested or used. `checks.nonce`, which only the in-app login sends, is not checked. An exchange failure or
   * invalid token throws EXTERNAL_API_ERROR for the operation `Telegram 登录`.
   */
  async verifyCallback(params: { response: AuthResponse; checks: AuthChecks }): Promise<VerifiedIdentity> {
    const { response, checks } = params;
    // Rebuilt from the configured redirect URI, so the token request never depends on the request's Host.
    const callback = new URL(this.redirectUri);
    callback.searchParams.set('code', response.code);
    callback.searchParams.set('state', checks.state);
    try {
      const tokens = await client.authorizationCodeGrant(
        this.codeFlowConfiguration(),
        callback,
        { expectedState: checks.state, pkceCodeVerifier: checks.codeVerifier, idTokenExpected: true },
        // Telegram documents client_id in the request body even when authenticating with HTTP Basic.
        { client_id: this.clientId },
      );
      return identityOf(tokens.claims());
    } catch (error) {
      return signInFailed(error);
    }
  }

  /**
   * Verifies an ID token from Telegram's in-app login: requires an RS256 signature verified against Telegram's
   * published keys, issuer `https://oauth.telegram.org`, audience this client, an unexpired `exp`, and a `nonce` claim
   * equal to `checks.nonce`. Returns what `verifyCallback` returns for the same claims, so the subject is the token's
   * `sub` either way. `checks.state` and `checks.codeVerifier` are not used. Checks without a `nonce` throw
   * BAD_REQUEST; an invalid token or a failure fetching the keys throws EXTERNAL_API_ERROR for the operation
   * `Telegram 登录`.
   */
  async verifyIdToken(params: { idToken: string; checks: AuthChecks }): Promise<VerifiedIdentity> {
    const { idToken, checks } = params;
    if (!checks.nonce) {
      return throwError('BAD_REQUEST', 'OAuth 验证错误: nonce is missing');
    }
    // openid-client validates an `id_token` response from the redirect URI's fragment; the page received the token
    // in JavaScript instead, so rebuild that fragment. It checks the signature, `iss`, `aud`, `exp`, and `nonce`.
    const response = new URL(this.handoffUrl);
    response.hash = new URLSearchParams({ id_token: idToken }).toString();
    try {
      return identityOf(await client.implicitAuthentication(this.idTokenFlowConfiguration(), response, checks.nonce));
    } catch (error) {
      return signInFailed(error);
    }
  }
}

// Maps validated ID token claims to the identity both flows return.
function identityOf(claims: unknown): VerifiedIdentity {
  const { sub, preferred_username: username, name } = claimsSchema.parse(claims);
  const displayName = username ?? name;
  return {
    identity: { provider: 'telegram', subject: sub },
    ...(displayName === undefined ? {} : { displayName }),
    hints: { ...(username === undefined ? {} : { username }), ...(name === undefined ? {} : { name }) },
  };
}

function signInFailed(error: unknown): never {
  return throwError('EXTERNAL_API_ERROR', {
    operation: 'Telegram 登录',
    message: error instanceof Error && 'code' in error ? `${error.code}: ${error.message}` : String(error),
  });
}
