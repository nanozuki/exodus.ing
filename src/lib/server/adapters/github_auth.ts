import * as client from 'openid-client';
import { z } from 'zod';
import { throwError } from '#lib/errors.js';
import type { Config } from '#lib/server/config.js';
import type { AuthChecks, AuthResponse, SignInProvider, VerifiedIdentity } from './sign_in_provider';

const userResponseSchema = z.object({ id: z.number(), login: z.string(), name: z.string().nullable() });

/**
 * GitHub sign-in through openid-client, configured with GitHub's OAuth endpoints rather than discovery. It redirects to
 * `/auth/github/callback` on `appUrl`'s origin and sends the client secret in the token request body. Construction
 * makes no network request.
 */
export class GitHubSignIn implements SignInProvider {
  private config: client.Configuration;
  private redirectUri: string;

  /** Throws TypeError when `config.appUrl` is not an absolute URL. */
  constructor(config: Config) {
    this.config = new client.Configuration(
      {
        issuer: 'https://github.com',
        authorization_endpoint: 'https://github.com/login/oauth/authorize',
        token_endpoint: 'https://github.com/login/oauth/access_token',
      },
      config.githubClientId,
      undefined,
      client.ClientSecretPost(config.githubClientSecret),
    );
    this.redirectUri = new URL('/auth/github/callback', config.appUrl).href;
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
   * Exchanges `response.code` with `checks.codeVerifier` and the redirect URI, then fetches the GitHub user with the
   * access token. GitHub does not announce RFC 9207 issuer identification, so `response.iss` is ignored. Returns
   * provider `github` with the account's numeric ID in decimal as the subject, its login as the username hint and, when
   * nonempty, the display name, and its profile name as the name hint when set. Any failure throws EXTERNAL_API_ERROR for the operation `GitHub 登录`: a token
   * response carrying an OAuth `error`, a network failure, any other unexpected token response, a non-2xx user
   * response, or a user body without a numeric `id`, a string `login`, and a string or null `name`.
   */
  async verifyCallback(params: { response: AuthResponse; checks: AuthChecks }): Promise<VerifiedIdentity> {
    // Rebuilt from the configured redirect URI, so the token request never depends on the request's Host.
    const callbackUrl = new URL(this.redirectUri);
    callbackUrl.searchParams.set('code', params.response.code);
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
        ...(user.login === '' ? {} : { displayName: user.login }),
        hints: user.name === null ? { username: user.login } : { username: user.login, name: user.name },
      };
    } catch (e) {
      return throwError('EXTERNAL_API_ERROR', {
        operation: 'GitHub 登录',
        message: e instanceof Error && 'code' in e ? `${e.code}: ${e.message}` : String(e),
      });
    }
  }
}
