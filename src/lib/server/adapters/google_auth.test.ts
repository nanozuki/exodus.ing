import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleSignIn } from './google_auth';
import type { Config } from '#lib/server/config.js';

const config = {
  googleClientId: 'google-id',
  googleClientSecret: 'google-secret',
  appUrl: 'https://app.test',
} as Config;
const issuer = 'https://accounts.google.com';
const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
const authorizationUrl = `${issuer}/o/oauth2/v2/auth`;
const tokenUrl = 'https://oauth2.googleapis.com/token';
const jwksUrl = 'https://www.googleapis.com/oauth2/v3/certs';
const checks = { state: 'state', codeVerifier: 'v'.repeat(43), nonce: 'nonce' };
const response = { code: 'code', iss: issuer };

const googleKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 });

afterEach(() => {
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// An RS256 ID token signed by `key` under key ID `kid`, with valid claims for `checks` unless `overrides` replaces
// them; an `undefined` override removes the claim.
function idToken(
  overrides: Record<string, unknown> = {},
  key: KeyObject = googleKey.privateKey,
  kid = 'google-key',
): string {
  const now = Math.floor(Date.now() / 1000);
  const claims = Object.fromEntries(
    Object.entries({
      iss: issuer,
      aud: config.googleClientId,
      sub: 'google-sub',
      iat: now,
      exp: now + 3600,
      nonce: checks.nonce,
      name: 'Google Name',
      ...overrides,
    }).filter(([, value]) => value !== undefined),
  );
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'RS256', kid, typ: 'JWT' })}.${encode(claims)}`;
  return `${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`;
}

// A successful token response carrying `token` as its ID token, or none when `token` is null.
function tokenResponse(token: string | null = idToken()): Response {
  return json({
    access_token: 'token',
    token_type: 'Bearer',
    expires_in: 3599,
    scope: 'openid profile',
    ...(token === null ? {} : { id_token: token }),
  });
}

// Stubs global fetch to answer Google's discovery, token, and key endpoints, recording each request.
function stubGoogle(responses: {
  discovery?: () => Response | Promise<Response>;
  token?: () => Response | Promise<Response>;
  jwks?: () => Response;
}) {
  const requests: Request[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    switch (request.url) {
      case discoveryUrl:
        return (
          responses.discovery ??
          (() =>
            json({
              issuer,
              authorization_endpoint: authorizationUrl,
              token_endpoint: tokenUrl,
              jwks_uri: jwksUrl,
              id_token_signing_alg_values_supported: ['RS256'],
              code_challenge_methods_supported: ['plain', 'S256'],
              authorization_response_iss_parameter_supported: true,
            }))
        )();
      case tokenUrl:
        return (responses.token ?? (() => tokenResponse()))();
      case jwksUrl:
        return (
          responses.jwks ??
          (() =>
            json({
              keys: [{ ...googleKey.publicKey.export({ format: 'jwk' }), kid: 'google-key', alg: 'RS256', use: 'sig' }],
            }))
        )();
    }
    throw new Error(`unexpected request to ${request.url}`);
  });
  vi.stubGlobal('fetch', fetch);
  return requests;
}

const badRequest = { status: 400, body: { detail: { tag: 'BAD_REQUEST' } } };

// An EXTERNAL_API_ERROR for `operation` whose message names `cause`, such as an openid-client error code.
function externalError(operation: string, cause: string) {
  return {
    status: 502,
    body: { detail: { tag: 'EXTERNAL_API_ERROR', value: { operation, message: expect.stringContaining(cause) } } },
  };
}

describe('GoogleSignIn', () => {
  it('makes no request when constructed', () => {
    const requests = stubGoogle({});
    new GoogleSignIn(config);
    expect(requests).toHaveLength(0);
  });

  it('throws TypeError when appUrl is not an absolute URL', () => {
    expect(() => new GoogleSignIn({ ...config, appUrl: '' })).toThrow(TypeError);
  });

  it("redirects to /auth/google/callback on appUrl's origin when appUrl ends with a slash", async () => {
    stubGoogle({});
    const { url } = await new GoogleSignIn({ ...config, appUrl: 'https://app.test/' }).createAuthUrl();
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/auth/google/callback');
  });
});

describe('GoogleSignIn.createAuthUrl', () => {
  it("returns Google's discovered authorization URL bound to the state, nonce, and S256 challenge, for openid profile", async () => {
    stubGoogle({});
    const { url, checks } = await new GoogleSignIn(config).createAuthUrl();
    expect(`${url.origin}${url.pathname}`).toBe(authorizationUrl);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'google-id',
      redirect_uri: 'https://app.test/auth/google/callback',
      response_type: 'code',
      scope: 'openid profile',
      state: checks.state,
      nonce: checks.nonce,
      code_challenge: createHash('sha256').update(checks.codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
  });

  it('generates fresh 32-byte base64url checks for each sign-in, discovering only once', async () => {
    const requests = stubGoogle({});
    const provider = new GoogleSignIn(config);
    const first = (await provider.createAuthUrl()).checks;
    const second = (await provider.createAuthUrl()).checks;
    for (const value of [first.state, first.codeVerifier, first.nonce]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(second.state).not.toBe(first.state);
    expect(second.codeVerifier).not.toBe(first.codeVerifier);
    expect(second.nonce).not.toBe(first.nonce);
    expect(requests.filter((request) => request.url === discoveryUrl)).toHaveLength(1);
  });

  it('throws EXTERNAL_API_ERROR when discovery fails, and retries discovery on the next call', async () => {
    let fail = true;
    stubGoogle({
      discovery: () =>
        fail
          ? new Response('unavailable', { status: 503 })
          : json({ issuer, authorization_endpoint: authorizationUrl, token_endpoint: tokenUrl, jwks_uri: jwksUrl }),
    });
    const provider = new GoogleSignIn(config);
    await expect(provider.createAuthUrl()).rejects.toMatchObject(
      externalError('Google OIDC 发现', 'OAUTH_RESPONSE_IS_NOT_CONFORM'),
    );
    fail = false;
    await expect(provider.createAuthUrl()).resolves.toHaveProperty('url');
  });
});

describe('GoogleSignIn.verifyCallback', () => {
  it('exchanges the code with the verifier, redirect URI, and client secret in the token request body', async () => {
    const requests = stubGoogle({});
    await new GoogleSignIn(config).verifyCallback({ response, checks });
    const token = requests.find((request) => request.url === tokenUrl)!;
    expect(token.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(await token.text()))).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code',
      code_verifier: checks.codeVerifier,
      redirect_uri: 'https://app.test/auth/google/callback',
      client_id: 'google-id',
      client_secret: 'google-secret',
    });
  });

  it("returns the ID token's sub as the subject with its name as the display name and both hints, ignoring email", async () => {
    stubGoogle({ token: () => tokenResponse(idToken({ email: 'someone@example.com', email_verified: true })) });
    expect(await new GoogleSignIn(config).verifyCallback({ response, checks })).toEqual({
      identity: { provider: 'google', subject: 'google-sub' },
      displayName: 'Google Name',
      hints: { username: 'Google Name', name: 'Google Name' },
    });
  });

  it('leaves the display name and every hint out for an ID token without a name', async () => {
    stubGoogle({ token: () => tokenResponse(idToken({ name: undefined })) });
    const verified = await new GoogleSignIn(config).verifyCallback({ response, checks });
    expect(verified).not.toHaveProperty('displayName');
    expect(verified.hints).toEqual({});
  });

  it.each([
    ['an aud for another client', () => idToken({ aud: 'other-client' }), 'OAUTH_JWT_CLAIM_COMPARISON_FAILED'],
    ['a nonce other than the stored one', () => idToken({ nonce: 'other-nonce' }), 'OAUTH_JWT_CLAIM_COMPARISON_FAILED'],
    ['no nonce', () => idToken({ nonce: undefined }), 'OAUTH_INVALID_RESPONSE'],
    [
      'an exp an hour ago',
      () => idToken({ exp: Math.floor(Date.now() / 1000) - 3600 }),
      'OAUTH_JWT_TIMESTAMP_CHECK_FAILED',
    ],
    ['an iss other than Google', () => idToken({ iss: 'https://evil.example' }), 'OAUTH_JWT_CLAIM_COMPARISON_FAILED'],
    ['a signature by another key', () => idToken({}, otherKey.privateKey), 'OAUTH_INVALID_RESPONSE'],
    ['an unknown signing key ID', () => idToken({}, googleKey.privateKey, 'retired-key'), 'OAUTH_KEY_SELECTION_FAILED'],
    ['no sub', () => idToken({ sub: undefined }), 'OAUTH_INVALID_RESPONSE'],
  ])('throws EXTERNAL_API_ERROR naming the failure for an ID token with %s', async (_name, token, cause) => {
    stubGoogle({ token: () => tokenResponse(token()) });
    await expect(new GoogleSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject(
      externalError('Google 登录', cause),
    );
  });

  it('throws EXTERNAL_API_ERROR for a token response without an ID token', async () => {
    stubGoogle({ token: () => tokenResponse(null) });
    await expect(new GoogleSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject(
      externalError('Google 登录', 'OAUTH_INVALID_RESPONSE'),
    );
  });

  it('throws EXTERNAL_API_ERROR with its code for an OAuth error response', async () => {
    stubGoogle({ token: () => json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400) });
    await expect(new GoogleSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject(
      externalError('Google 登录', 'OAUTH_RESPONSE_BODY_ERROR'),
    );
  });

  it('throws BAD_REQUEST for checks without a nonce, without requesting a token', async () => {
    const requests = stubGoogle({});
    await expect(
      new GoogleSignIn(config).verifyCallback({
        response,
        checks: { state: 'state', codeVerifier: 'v'.repeat(43) },
      }),
    ).rejects.toMatchObject(badRequest);
    expect(requests.some((request) => request.url === tokenUrl)).toBe(false);
  });

  it.each([
    ['without an iss', { code: 'code' }],
    ['with an iss other than Google', { code: 'code', iss: 'https://evil.example' }],
  ])('throws EXTERNAL_API_ERROR for a callback %s, without requesting a token', async (_name, callbackResponse) => {
    const requests = stubGoogle({});
    await expect(new GoogleSignIn(config).verifyCallback({ response: callbackResponse, checks })).rejects.toMatchObject(
      externalError('Google 登录', 'OAUTH_INVALID_RESPONSE'),
    );
    expect(requests.some((request) => request.url === tokenUrl)).toBe(false);
  });

  it('throws EXTERNAL_API_ERROR when the token request fails on the network', async () => {
    stubGoogle({ token: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(new GoogleSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject(
      externalError('Google 登录', 'fetch failed'),
    );
  });

  it.each([
    [
      'a token response without an access token',
      { token: () => json({ token_type: 'Bearer', id_token: idToken() }) },
      'OAUTH_INVALID_RESPONSE',
    ],
    [
      'a token response that is not an object',
      { token: () => json(['not', 'an', 'object']) },
      'OAUTH_INVALID_RESPONSE',
    ],
    ['a malformed key set', { jwks: () => json({ keys: 'none' }) }, 'OAUTH_INVALID_RESPONSE'],
  ])('throws EXTERNAL_API_ERROR for %s', async (_name, responses, cause) => {
    stubGoogle(responses);
    await expect(new GoogleSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject(
      externalError('Google 登录', cause),
    );
  });

  it('throws EXTERNAL_API_ERROR for the discovery when discovery fails', async () => {
    stubGoogle({ discovery: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(new GoogleSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject(
      externalError('Google OIDC 发现', 'fetch failed'),
    );
  });
});
