import * as client from 'openid-client';
import { throwError } from '#lib/errors.js';
import type { Config } from '#lib/server/config.js';
import type { AuthChecks, AuthResponse, SignInProvider, VerifiedIdentity } from './sign_in_provider';

const issuer = new URL('https://accounts.google.com');

/**
 * Google sign-in through OpenID Connect, configured by discovery at `https://accounts.google.com`. It redirects to
 * `/auth/google/callback` on `appUrl`'s origin and sends the client secret in the token request body. Construction
 * makes no network request: the first method call fetches the discovery document and reuses it for later calls; a
 * failed fetch is not cached, so the next call retries.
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
          message: e instanceof Error && 'code' in e ? `${e.code}: ${e.message}` : String(e),
        });
      });
    return this.discovered;
  }

  /**
   * Generates a random `state`, PKCE code verifier, and `nonce`, each 32 random bytes as unpadded base64url, and
   * returns them with Google's authorization URL carrying the client ID, the redirect URI, the `openid profile` scopes,
   * the `state`, the `nonce`, and the verifier's S256 `code_challenge`. A failed discovery throws EXTERNAL_API_ERROR for
   * the operation `Google OIDC 发现`.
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
   * Checks `response.iss` against Google's issuer, which Google's discovery announces under RFC 9207, then exchanges
   * `response.code` with `checks.codeVerifier` and the redirect URI, and validates the ID token in the token response:
   * its signature against Google's published keys, `iss`, `aud` equal to the client ID, `exp`, and `nonce` equal to
   * `checks.nonce`. Returns provider `google` with the token's `sub` as the subject, and its nonempty `name` as the
   * display name and both the username and name hints when set; email is neither requested nor used. Checks without a `nonce` throw BAD_REQUEST. A
   * failed discovery throws EXTERNAL_API_ERROR for the operation `Google OIDC 发现`. Any other failure throws
   * EXTERNAL_API_ERROR for the operation `Google 登录`: a missing or different `response.iss`, rejected before the token
   * request, a token response carrying an OAuth `error`, a missing ID token, an ID token failing any check, a network
   * failure, or any other unexpected response.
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
        message: e instanceof Error && 'code' in e ? `${e.code}: ${e.message}` : String(e),
      });
    }
  }
}
