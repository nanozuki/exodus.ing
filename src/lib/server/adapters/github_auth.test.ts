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

// An EXTERNAL_API_ERROR for GitHub sign-in whose message names `cause`, such as an OAuth error or a status.
function externalError(cause: string) {
  return {
    status: 502,
    body: {
      detail: {
        tag: 'EXTERNAL_API_ERROR',
        value: { operation: 'GitHub 登录', message: expect.stringContaining(cause) },
      },
    },
  };
}

describe('GitHubSignIn', () => {
  it('throws TypeError when appUrl is not an absolute URL', () => {
    expect(() => new GitHubSignIn({ ...config, appUrl: '' })).toThrow(TypeError);
  });

  it("redirects to /auth/github/callback on appUrl's origin when appUrl ends with a slash", async () => {
    const { url } = await new GitHubSignIn({ ...config, appUrl: 'https://app.test/' }).createAuthUrl();
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/auth/github/callback');
  });
});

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
    await new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks });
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

  it('returns the GitHub user fetched with the access token as a verified identity named by its login, with hints', async () => {
    const requests = stubGitHub({});
    expect(await new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks })).toEqual({
      identity: { provider: 'github', subject: '123' },
      displayName: 'provider-name',
      hints: { username: 'provider-name', name: 'Provider Name' },
    });
    const userRequest = requests.find((request) => request.url === userUrl)!;
    expect(userRequest.headers.get('authorization')).toBe('Bearer token');
  });

  it('ignores the callback iss, which GitHub does not announce', async () => {
    stubGitHub({});
    const verified = await new GitHubSignIn(config).verifyCallback({
      response: { code: 'code', iss: 'https://evil.example' },
      checks,
    });
    expect(verified.identity).toEqual({ provider: 'github', subject: '123' });
  });

  it('leaves the display name out for an empty login', async () => {
    stubGitHub({ user: () => json({ id: 8, login: '', name: 'Named' }) });
    const verified = await new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks });
    expect(verified).not.toHaveProperty('displayName');
    expect(verified.identity).toEqual({ provider: 'github', subject: '8' });
  });

  it('leaves the name hint out for a profile without a name, keeping the login as the display name', async () => {
    stubGitHub({ user: () => json({ id: 7, login: 'octo', name: null }) });
    const verified = await new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks });
    expect(verified.hints).toEqual({ username: 'octo' });
    expect(verified.displayName).toBe('octo');
  });

  it.each([
    ['HTTP 200', () => json({ error: 'bad_verification_code' }), 'OAUTH_INVALID_RESPONSE'],
    ['HTTP 400', () => json({ error: 'invalid_grant' }, 400), 'OAUTH_RESPONSE_BODY_ERROR'],
    ['HTTP 500', () => json({ error: 'server_error' }, 500), 'OAUTH_RESPONSE_IS_NOT_CONFORM'],
    [
      'HTTP 401 with a challenge',
      () =>
        new Response(JSON.stringify({ error: 'invalid_client' }), {
          status: 401,
          headers: { 'content-type': 'application/json', 'www-authenticate': 'Basic realm="GitHub"' },
        }),
      'OAUTH_WWW_AUTHENTICATE_CHALLENGE',
    ],
  ])('throws EXTERNAL_API_ERROR with its code for an OAuth error response of %s', async (_name, token, code) => {
    stubGitHub({ token });
    await expect(new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks })).rejects.toMatchObject(
      externalError(code),
    );
  });

  it('throws EXTERNAL_API_ERROR when the token request fails on the network', async () => {
    stubGitHub({ token: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks })).rejects.toMatchObject(
      externalError('fetch failed'),
    );
  });

  it.each([
    ['a 200 body without an access token', () => json({ token_type: 'bearer' }), 'OAUTH_INVALID_RESPONSE'],
    [
      'a 500 without an OAuth error',
      () => new Response('unavailable', { status: 500 }),
      'OAUTH_RESPONSE_IS_NOT_CONFORM',
    ],
  ])('throws EXTERNAL_API_ERROR for %s from the token endpoint', async (_name, token, cause) => {
    stubGitHub({ token });
    await expect(new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks })).rejects.toMatchObject(
      externalError(cause),
    );
  });

  it('throws EXTERNAL_API_ERROR naming the status of a non-2xx user response', async () => {
    stubGitHub({ user: () => json(user, 401) });
    await expect(new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks })).rejects.toMatchObject(
      externalError('status 401'),
    );
  });

  it.each([
    { login: 'octo', name: null },
    { id: '7', login: 'octo', name: null },
    { id: 7, name: null },
    { id: 7, login: 'octo' },
  ])('throws EXTERNAL_API_ERROR for the user body %j', async (body) => {
    stubGitHub({ user: () => json(body) });
    await expect(new GitHubSignIn(config).verifyCallback({ response: { code: 'code' }, checks })).rejects.toMatchObject(
      externalError('invalid_type'),
    );
  });
});
