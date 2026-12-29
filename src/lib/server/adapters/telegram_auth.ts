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
 * Telegram sign-in adapter (`https://oauth.telegram.org`).
 *
 * - Each round trip starts at `/auth/telegram` on `appUrl`'s origin; BotFather must allow both `/auth/telegram/callback` and `appUrl`'s origin with RS256.
 * - Construction makes no network requests.
 */
export class TelegramSignIn implements SignInProvider {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly handoffUrl: string;
  private codeFlow?: client.Configuration;
  private idTokenFlow?: client.Configuration;

  /** Throws TypeError when `config.appUrl` is not an absolute URL. */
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

  private codeFlowConfiguration(): client.Configuration {
    if (!this.codeFlow) {
      this.codeFlow = this.newConfiguration();
      // openid-client trusts the token endpoint's TLS by default; require a valid Telegram signature as well.
      client.enableNonRepudiationChecks(this.codeFlow);
    }
    return this.codeFlow;
  }

  // openid-client binds the response type to a configuration, so the in-app login's `id_token` response cannot share
  // the code flow's.
  private idTokenFlowConfiguration(): client.Configuration {
    if (!this.idTokenFlow) {
      this.idTokenFlow = this.newConfiguration();
      client.useIdTokenResponseType(this.idTokenFlow);
    }
    return this.idTokenFlow;
  }

  /**
   * Returns the `/auth/telegram` handoff URL carrying fresh `state`, S256 PKCE challenge, and `nonce` (no secrets).
   *
   * The handoff page continues the flow with `handoff`.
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
   * Returns the browser `authorizationUrl` and in-app `clientId` for the handoff page.
   *
   * `state` and `codeChallenge` are forwarded as given; Telegram rejects malformed values.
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
   * Exchanges `response.code` and verifies Telegram's ID token to return the verified identity.
   *
   * - Ignores `response.iss` (no RFC 9207) and `checks.nonce` (only used by in-app login).
   * - Uses `sub` as `subject`, `preferred_username` or `name` as `displayName`, and both as sign-up hints when nonempty; email and phone are unused.
   * - Throws `EXTERNAL_API_ERROR` (`Telegram 登录`) on exchange or token verification failure.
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
   * Verifies an ID token from Telegram's in-app login, returning the same identity shape as `verifyCallback`.
   *
   * - Requires `checks.nonce` (throws `BAD_REQUEST` if absent).
   * - Throws `EXTERNAL_API_ERROR` (`Telegram 登录`) on invalid tokens or key-fetch failures.
   */
  async verifyIdToken(params: { idToken: string; checks: AuthChecks }): Promise<VerifiedIdentity> {
    const { idToken, checks } = params;
    if (!checks.nonce) {
      return throwError('BAD_REQUEST', 'OAuth 验证错误: nonce is missing');
    }
    // openid-client validates an `id_token` response from the redirect URI's fragment; the page received the token
    // in JavaScript instead, so rebuild that fragment.
    const response = new URL(this.handoffUrl);
    response.hash = new URLSearchParams({ id_token: idToken }).toString();
    try {
      return identityOf(await client.implicitAuthentication(this.idTokenFlowConfiguration(), response, checks.nonce));
    } catch (error) {
      return signInFailed(error);
    }
  }
}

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
    message: error instanceof Error && 'code' in error ? `${String(error.code)}: ${error.message}` : String(error),
  });
}
