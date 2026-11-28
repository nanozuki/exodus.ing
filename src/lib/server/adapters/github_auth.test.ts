import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubSignIn } from './github_auth';
import type { Config } from '#lib/server/config.js';

const config = { githubClientId: 'id', githubClientSecret: 'secret', appUrl: 'https://app.test' } as Config;
const checks = { state: 'state', codeVerifier: 'v'.repeat(43) };
const tokenUrl = 'https://github.com/login/oauth/access_token';
const userUrl = 'https://api.github.com/user';
const user = { id: 123, login: 'provider-name', name: 'Provider Name', email: null };

afterEach(() => {
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// Stubs global fetch to answer GitHub's token and user endpoints, recording each request.
function stubGitHub(responses: { token?: () => Response | Promise<Response>; user?: () => Response }) {
  const requests: Request[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    if (request.url === tokenUrl) {
      return (responses.token ?? (() => json({ access_token: 'token', token_type: 'bearer', scope: '' })))();
    }
    if (request.url === userUrl) {
      return (responses.user ?? (() => json(user)))();
    }
    throw new Error(`unexpected request to ${request.url}`);
  });
  vi.stubGlobal('fetch', fetch);
  return requests;
}

const badRequest = { status: 400, body: { detail: { tag: 'BAD_REQUEST' } } };
const internalError = { status: 500, body: { detail: { tag: 'INTERNAL_SERVER_ERROR' } } };

describe('GitHubSignIn.createAuthUrl', () => {
  it("returns GitHub's authorization URL bound to the state and the verifier's S256 challenge, without scopes", async () => {
    const { url, checks } = await new GitHubSignIn(config).createAuthUrl();
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'id',
      redirect_uri: 'https://app.test/auth/github/callback',
      response_type: 'code',
      state: checks.state,
      code_challenge: createHash('sha256').update(checks.codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
  });

  it('generates fresh 32-byte base64url checks for each sign-in', async () => {
    const provider = new GitHubSignIn(config);
    const first = (await provider.createAuthUrl()).checks;
    const second = (await provider.createAuthUrl()).checks;
    for (const value of [first.state, first.codeVerifier]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(second.state).not.toBe(first.state);
    expect(second.codeVerifier).not.toBe(first.codeVerifier);
  });
});

describe('GitHubSignIn.verifyCallback', () => {
  it('exchanges the code with the verifier, redirect URI, and client secret in the token request body', async () => {
    const requests = stubGitHub({});
    await new GitHubSignIn(config).verifyCallback({ code: 'code', checks });
    const token = requests.find((request) => request.url === tokenUrl)!;
    expect(token.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(await token.text()))).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code',
      code_verifier: checks.codeVerifier,
      redirect_uri: 'https://app.test/auth/github/callback',
      client_id: 'id',
      client_secret: 'secret',
    });
  });

  it('returns the GitHub user fetched with the access token as a verified identity with hints', async () => {
    const requests = stubGitHub({});
    expect(await new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).toEqual({
      identity: { provider: 'github', subject: '123' },
      hints: { username: 'provider-name', name: 'Provider Name' },
    });
    const userRequest = requests.find((request) => request.url === userUrl)!;
    expect(userRequest.headers.get('authorization')).toBe('Bearer token');
  });

  it('leaves the name hint out for a profile without a name', async () => {
    stubGitHub({ user: () => json({ id: 7, login: 'octo', name: null }) });
    expect((await new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).hints).toEqual({
      username: 'octo',
    });
  });

  it.each([
    ['HTTP 200', () => json({ error: 'bad_verification_code', error_description: 'expired' })],
    ['HTTP 400', () => json({ error: 'invalid_grant' }, 400)],
    ['HTTP 500', () => json({ error: 'server_error' }, 500)],
    [
      'HTTP 401 with a challenge',
      () =>
        new Response(JSON.stringify({ error: 'invalid_client' }), {
          status: 401,
          headers: { 'content-type': 'application/json', 'www-authenticate': 'Basic realm="GitHub"' },
        }),
    ],
    ['HTTP 200 as plain text', () => new Response(JSON.stringify({ error: 'bad_verification_code' }))],
  ])('throws BAD_REQUEST for a token response of %s carrying an OAuth error', async (_name, token) => {
    stubGitHub({ token });
    await expect(new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).rejects.toMatchObject(badRequest);
  });

  it('throws INTERNAL_SERVER_ERROR when the token request fails on the network', async () => {
    stubGitHub({ token: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).rejects.toMatchObject(
      internalError,
    );
  });

  it.each([
    ['a 200 body without an access token', () => json({ token_type: 'bearer' })],
    ['a 500 without an OAuth error', () => new Response('unavailable', { status: 500 })],
  ])('throws INTERNAL_SERVER_ERROR for %s from the token endpoint', async (_name, token) => {
    stubGitHub({ token });
    await expect(new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).rejects.toMatchObject(
      internalError,
    );
  });

  it('throws INTERNAL_SERVER_ERROR for a non-2xx user response', async () => {
    stubGitHub({ user: () => json(user, 401) });
    await expect(new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).rejects.toMatchObject(
      internalError,
    );
  });

  it.each([
    { login: 'octo', name: null },
    { id: '7', login: 'octo', name: null },
    { id: 7, name: null },
    { id: 7, login: 'octo' },
  ])('throws INTERNAL_SERVER_ERROR for the user body %j', async (body) => {
    stubGitHub({ user: () => json(body) });
    await expect(new GitHubSignIn(config).verifyCallback({ code: 'code', checks })).rejects.toMatchObject(
      internalError,
    );
  });
});
