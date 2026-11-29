import * as client from 'openid-client';
import { throwError } from '#lib/errors.js';
import type { Config } from '#lib/server/config.js';
import type { AuthChecks, SignInProvider, VerifiedIdentity } from './sign_in_provider';

const issuer = new URL('https://accounts.google.com');

// Whether an openid-client error means the ID token in Google's token response is missing or failed validation, as
// opposed to a network, configuration, or malformed-response failure. The claim comparison, timestamp, and key selection codes concern only
// the ID token: a wrong `iss`, `aud`, or `nonce`, an expired `exp`, or an unknown signing key. OAUTH_INVALID_RESPONSE
// also covers malformed key sets and token bodies, so it counts only when the oauth4webapi error openid-client wraps as
// its `cause` concerns the JWT, such as a bad signature or a missing claim, or the `id_token` property.
// google_auth.test.ts pins these causes, so a library upgrade that rewords them fails there.
function isInvalidIdTokenError(e: unknown): boolean {
  if (!(e instanceof Error) || !('code' in e)) return false;
  switch (e.code) {
    case 'OAUTH_JWT_CLAIM_COMPARISON_FAILED':
    case 'OAUTH_JWT_TIMESTAMP_CHECK_FAILED':
    case 'OAUTH_KEY_SELECTION_FAILED':
      return true;
    case 'OAUTH_INVALID_RESPONSE': {
      const detail = e.cause instanceof Error ? e.cause.message : '';
      return detail.includes('JWT') || detail.includes('"id_token"');
    }
    default:
      return false;
  }
}

/**
 * Google sign-in through OpenID Connect, configured by discovery at `https://accounts.google.com`. It redirects to
 * `${appUrl}/auth/google/callback` and sends the client secret in the token request body. Construction makes no network
 * request: the first method call fetches the discovery document and reuses it for later calls; a failed fetch is not
 * cached, so the next call retries.
 */
export class GoogleSignIn implements SignInProvider {
  private clientId: string;
  private clientSecret: string;
  private redirectUri: string;
  private discovered: Promise<client.Configuration> | undefined;

  constructor(config: Config) {
    this.clientId = config.googleClientId;
    this.clientSecret = config.googleClientSecret;
    this.redirectUri = `${config.appUrl}/auth/google/callback`;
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
        return throwError('INTERNAL_SERVER_ERROR', `OIDC 发现错误: ${e instanceof Error ? e.message : e}`);
      });
    return this.discovered;
  }

  /**
   * Generates a random `state`, PKCE code verifier, and `nonce`, each 32 random bytes as unpadded base64url, and returns
   * them with Google's authorization URL carrying the client ID, the redirect URI, the `openid profile` scopes, the
   * `state`, the `nonce`, and the verifier's S256 `code_challenge`. A failed discovery throws INTERNAL_SERVER_ERROR.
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
   * Exchanges `code` with `checks.codeVerifier` and the redirect URI, and validates the ID token in the token response:
   * its signature against Google's published keys, `iss`, `aud` equal to the client ID, `exp`, and `nonce` equal to
   * `checks.nonce`. Returns provider `google` with the token's `sub` as the subject, its `name` as the name hint when
   * set, and no username hint; email is neither requested nor used. Checks without a `nonce`, a token response carrying
   * an OAuth `error`, a missing ID token, or an ID token failing any check throws BAD_REQUEST. Any other failure, such
   * as a network failure or a failed discovery, throws INTERNAL_SERVER_ERROR.
   */
  async verifyCallback(params: { code: string; checks: AuthChecks }): Promise<VerifiedIdentity> {
    const { checks } = params;
    if (!checks.nonce) {
      return throwError('BAD_REQUEST', 'OAuth 验证错误: nonce is missing');
    }
    const config = await this.configuration();
    // Rebuilt from the configured redirect URI, so the token request never depends on the request's Host. Only `code`
    // and `state` carry over: Google's discovery does not advertise `authorization_response_iss_parameter_supported`,
    // so openid-client expects no `iss` parameter here; if it ever does, every Google sign-in fails until `iss` is
    // passed through.
    const callbackUrl = new URL(this.redirectUri);
    callbackUrl.searchParams.set('code', params.code);
    callbackUrl.searchParams.set('state', checks.state);
    try {
      const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: checks.codeVerifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims()!;
      const name = typeof claims.name === 'string' && claims.name.length > 0 ? claims.name : undefined;
      return {
        identity: { provider: 'google', subject: claims.sub },
        hints: name === undefined ? {} : { name },
      };
    } catch (e) {
      if (e instanceof client.ResponseBodyError) {
        return throwError('BAD_REQUEST', `OAuth 验证错误: ${e.error}`);
      }
      if (isInvalidIdTokenError(e)) {
        return throwError('BAD_REQUEST', `OAuth 验证错误: ${(e as Error).message}`);
      }
      return throwError('INTERNAL_SERVER_ERROR', `OAuth 验证错误: ${e instanceof Error ? e.message : e}`);
    }
  }
}
