import * as client from 'openid-client';
import { z } from 'zod';
import { throwError } from '#lib/errors.js';
import type { Config } from '#lib/server/config.js';
import type { AuthChecks, SignInProvider, VerifiedIdentity } from './sign_in_provider';

const tokenEndpoint = 'https://github.com/login/oauth/access_token';

const userResponseSchema = z.object({ id: z.number(), login: z.string(), name: z.string().nullable() });

// GitHub answers a rejected token request with HTTP 200 and an OAuth `error` body, which openid-client reads as a
// malformed success; openid-client also reads `error` bodies only from 4xx JSON responses without a challenge.
// Re-labelling every token response with an `error` body as a plain 400 JSON response lets openid-client raise its
// OAuth error, ResponseBodyError, which `verifyCallback` maps to BAD_REQUEST.
const gitHubFetch: client.CustomFetch = async (url, options) => {
  // openid-client types its body as a Uint8Array over any buffer, which TypeScript's BodyInit narrows away; the values
  // it actually sends are valid fetch bodies.
  const response = await fetch(url, options as RequestInit);
  if (url !== tokenEndpoint) return response;
  const text = await response.clone().text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return response;
  }
  if (typeof body !== 'object' || body === null || typeof (body as { error?: unknown }).error !== 'string') {
    return response;
  }
  return new Response(text, { status: 400, headers: { 'content-type': 'application/json' } });
};

/**
 * GitHub sign-in through openid-client, configured with GitHub's OAuth endpoints rather than discovery. It redirects to
 * `${appUrl}/auth/github/callback` and sends the client secret in the token request body. Construction makes no
 * network request.
 */
export class GitHubSignIn implements SignInProvider {
  private config: client.Configuration;
  private redirectUri: string;

  constructor(config: Config) {
    this.config = new client.Configuration(
      {
        issuer: 'https://github.com',
        authorization_endpoint: 'https://github.com/login/oauth/authorize',
        token_endpoint: tokenEndpoint,
      },
      config.githubClientId,
      undefined,
      client.ClientSecretPost(config.githubClientSecret),
    );
    this.config[client.customFetch] = gitHubFetch;
    this.redirectUri = `${config.appUrl}/auth/github/callback`;
  }

  /**
   * Generates a random `state` and PKCE code verifier, each 32 random bytes as unpadded base64url, and returns them
   * with GitHub's authorization URL carrying the client ID, the redirect URI, the `state`, and the verifier's S256
   * `code_challenge`, requesting no scopes.
   */
  async createAuthUrl(): Promise<{ url: URL; checks: AuthChecks }> {
    const checks = { state: client.randomState(), codeVerifier: client.randomPKCECodeVerifier() };
    const url = client.buildAuthorizationUrl(this.config, {
      redirect_uri: this.redirectUri,
      state: checks.state,
      code_challenge: await client.calculatePKCECodeChallenge(checks.codeVerifier),
      code_challenge_method: 'S256',
    });
    return { url, checks };
  }

  /**
   * Exchanges `code` with `checks.codeVerifier` and the redirect URI, then fetches the GitHub user with the access
   * token. Returns provider `github` with the account's numeric ID in decimal as the subject, its login as the username
   * hint, and its display name as the name hint when set. A token response carrying an OAuth `error` throws
   * BAD_REQUEST, whatever its HTTP status, since GitHub reports these with HTTP 200. Any other failure throws
   * INTERNAL_SERVER_ERROR: a network failure, any other unexpected token response, a non-2xx user response, or a user
   * body without a numeric `id`, a string `login`, and a string or null `name`.
   */
  async verifyCallback(params: { code: string; checks: AuthChecks }): Promise<VerifiedIdentity> {
    // Rebuilt from the configured redirect URI, so the token request never depends on the request's Host.
    const callbackUrl = new URL(this.redirectUri);
    callbackUrl.searchParams.set('code', params.code);
    callbackUrl.searchParams.set('state', params.checks.state);
    try {
      const tokens = await client.authorizationCodeGrant(this.config, callbackUrl, {
        pkceCodeVerifier: params.checks.codeVerifier,
        expectedState: params.checks.state,
      });
      const userResponse = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          Accept: 'application/json',
          'User-Agent': 'exodus.ing',
        },
      });
      if (!userResponse.ok) {
        throw new Error(`GitHub user request failed with status ${userResponse.status}`);
      }
      const user = userResponseSchema.parse(await userResponse.json());
      return {
        identity: { provider: 'github', subject: String(user.id) },
        hints: user.name === null ? { username: user.login } : { username: user.login, name: user.name },
      };
    } catch (e) {
      if (e instanceof client.ResponseBodyError) {
        return throwError('BAD_REQUEST', `OAuth 验证错误: ${e.error}`);
      }
      return throwError('INTERNAL_SERVER_ERROR', `OAuth 验证错误: ${e instanceof Error ? e.message : e}`);
    }
  }
}
