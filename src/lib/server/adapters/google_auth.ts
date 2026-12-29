import * as client from 'openid-client';
import { throwError } from '#lib/errors.js';
import type { Config } from '#lib/server/config.js';
import type { AuthChecks, AuthResponse, SignInProvider, VerifiedIdentity } from './sign_in_provider';

const issuer = new URL('https://accounts.google.com');

/**
 * Google OpenID Connect sign-in adapter.
 *
 * - Redirects to `/auth/google/callback` on `appUrl`'s origin.
 * - Construction makes no network request; the first method call fetches and caches OIDC discovery, retrying on later calls if discovery fails.
 */
export class GoogleSignIn implements SignInProvider {
  private clientId: string;
  private clientSecret: string;
  private redirectUri: string;
  private discovered: Promise<client.Configuration> | undefined;

  /** Throws TypeError when `config.appUrl` is not an absolute URL. */
  constructor(config: Config) {
    this.clientId = config.googleClientId;
    this.clientSecret = config.googleClientSecret;
    this.redirectUri = new URL('/auth/google/callback', config.appUrl).href;
  }

  private configuration(): Promise<client.Configuration> {
    this.discovered ??= client
      .discovery(issuer, this.clientId, undefined, client.ClientSecretPost(this.clientSecret), {
        // openid-client otherwise trusts TLS for an ID token from the token endpoint and skips its signature, which
        // OpenID Connect Core 3.1.3.7 permits; verifying against Google's keys keeps forged tokens out regardless.
        execute: [client.enableNonRepudiationChecks],
      })
      .catch((e: unknown) => {
        this.discovered = undefined;
        return throwError('EXTERNAL_API_ERROR', {
          operation: 'Google OIDC 发现',
          message: e instanceof Error && 'code' in e ? `${String(e.code)}: ${e.message}` : String(e),
        });
      });
    return this.discovered;
  }

  /**
   * Builds Google's authorization URL (`openid profile`) with fresh `state`, PKCE, and `nonce` checks.
   *
   * Throws `EXTERNAL_API_ERROR` (`Google OIDC 发现`) if discovery fails.
   */
  async createAuthUrl(): Promise<{ url: URL; checks: AuthChecks }> {
    const config = await this.configuration();
    const checks = {
      state: client.randomState(),
      codeVerifier: client.randomPKCECodeVerifier(),
      nonce: client.randomNonce(),
    };
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.redirectUri,
      scope: 'openid profile',
      state: checks.state,
      nonce: checks.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(checks.codeVerifier),
      code_challenge_method: 'S256',
    });
    return { url, checks };
  }

  /**
   * Exchanges `response.code` and verifies Google's ID token to return the verified identity.
   *
   * - Requires `checks.nonce` (throws `BAD_REQUEST` if absent) and enforces RFC 9207 `response.iss`.
   * - Uses `sub` as `subject`, and nonempty `name` as `displayName` and both sign-up hints; email is neither requested nor used.
   * - Throws `EXTERNAL_API_ERROR` (`Google OIDC 发现`) on discovery failure, or `EXTERNAL_API_ERROR` (`Google 登录`) on any callback, exchange, or token verification failure.
   */
  async verifyCallback(params: { response: AuthResponse; checks: AuthChecks }): Promise<VerifiedIdentity> {
    const { checks } = params;
    if (!checks.nonce) {
      return throwError('BAD_REQUEST', 'OAuth 验证错误: nonce is missing');
    }
    const config = await this.configuration();
    // Rebuilt from the configured redirect URI, so the token request never depends on the request's Host. `iss` is
    // copied as received: openid-client compares it with the discovered issuer, which is the RFC 9207 check.
    const callbackUrl = new URL(this.redirectUri);
    callbackUrl.searchParams.set('code', params.response.code);
    callbackUrl.searchParams.set('state', checks.state);
    if (params.response.iss !== undefined) {
      callbackUrl.searchParams.set('iss', params.response.iss);
    }
    try {
      const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: checks.codeVerifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims()!;
      const name = typeof claims.name === 'string' && claims.name.length > 0 ? claims.name : undefined;
      if (name === undefined) return { identity: { provider: 'google', subject: claims.sub }, hints: {} };
      return {
        identity: { provider: 'google', subject: claims.sub },
        displayName: name,
        hints: { username: name, name },
      };
    } catch (e) {
      return throwError('EXTERNAL_API_ERROR', {
        operation: 'Google 登录',
        message: e instanceof Error && 'code' in e ? `${String(e.code)}: ${e.message}` : String(e),
      });
    }
  }
}
