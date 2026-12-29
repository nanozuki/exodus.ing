import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '#lib/server/config.js';
import { TelegramSignIn } from './telegram_auth';

const issuer = 'https://oauth.telegram.org';
const tokenUrl = `${issuer}/token`;
const jwksUrl = `${issuer}/.well-known/jwks.json`;
const redirectUri = 'https://app.test/auth/telegram/callback';
const config = {
  appUrl: 'https://app.test/',
  telegramClientId: '123456789',
  telegramClientSecret: 'telegram-secret',
} as Config;
const checks = { state: 'state', codeVerifier: 'v'.repeat(43) };
const response = { code: 'code' };
const telegramKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 });

function idToken(overrides: Record<string, unknown> = {}, key = telegramKey.privateKey, alg = 'RS256'): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg, kid: 'telegram-key' })}.${encode({
    iss: issuer,
    aud: config.telegramClientId,
    iat: now,
    exp: now + 3600,
    sub: '1234123412341234123',
    name: 'Telegram Name',
    preferred_username: 'telegram_user',
    ...overrides,
  })}`;
  return `${input}.${sign(alg === 'RS512' ? 'sha512' : 'sha256', Buffer.from(input), key).toString('base64url')}`;
}

function stubTelegram(token: string | null = idToken()) {
  const requests: Request[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    switch (request.url) {
      case tokenUrl:
        return Promise.resolve(
          Response.json({ access_token: 'access-token', token_type: 'Bearer', id_token: token ?? undefined }),
        );
      case jwksUrl:
        return Promise.resolve(
          Response.json({
            keys: [{ ...telegramKey.publicKey.export({ format: 'jwk' }), kid: 'telegram-key', use: 'sig' }],
          }),
        );
    }
    return Promise.reject(new Error(`Unexpected request: ${request.url}`));
  });
  return requests;
}

afterEach(() => vi.unstubAllGlobals());

describe('TelegramSignIn', () => {
  it('makes no network request when constructed', () => {
    const requests = stubTelegram();
    new TelegramSignIn(config);
    expect(requests).toEqual([]);
  });

  it('throws TypeError when appUrl is not an absolute URL', () => {
    expect(() => new TelegramSignIn({ ...config, appUrl: '' })).toThrow(TypeError);
  });
});

describe('TelegramSignIn.createAuthUrl', () => {
  it('returns the handoff page URL carrying fresh state, S256 PKCE challenge, and nonce', async () => {
    const provider = new TelegramSignIn(config);
    const first = await provider.createAuthUrl();
    const second = await provider.createAuthUrl();

    expect(first.url.origin + first.url.pathname).toBe('https://app.test/auth/telegram');
    expect(Object.fromEntries(first.url.searchParams)).toEqual({
      state: first.checks.state,
      code_challenge: createHash('sha256').update(first.checks.codeVerifier).digest('base64url'),
      nonce: first.checks.nonce,
    });
    for (const value of [first.checks.state, first.checks.codeVerifier, first.checks.nonce]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(second.checks.state).not.toBe(first.checks.state);
    expect(second.checks.codeVerifier).not.toBe(first.checks.codeVerifier);
    expect(second.checks.nonce).not.toBe(first.checks.nonce);
  });
});

describe('TelegramSignIn.handoff', () => {
  it("returns Telegram's browser authorization URL for the given state and challenge, and the client ID", () => {
    const { authorizationUrl, clientId } = new TelegramSignIn(config).handoff({
      state: 'state',
      codeChallenge: 'c'.repeat(43),
    });

    expect(clientId).toBe(config.telegramClientId);
    expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(`${issuer}/auth`);
    expect(Object.fromEntries(authorizationUrl.searchParams)).toEqual({
      client_id: config.telegramClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid profile',
      state: 'state',
      code_challenge: 'c'.repeat(43),
      code_challenge_method: 'S256',
    });
  });

  it('makes no network request', () => {
    const requests = stubTelegram();
    new TelegramSignIn(config).handoff({ state: 'state', codeChallenge: 'c'.repeat(43) });
    expect(requests).toEqual([]);
  });
});

describe('TelegramSignIn.verifyCallback', () => {
  it('exchanges the code using Basic authentication and the stored PKCE verifier', async () => {
    const requests = stubTelegram();
    await new TelegramSignIn(config).verifyCallback({ response, checks });
    const tokenRequest = requests.find((request) => request.url === tokenUrl)!;

    expect(tokenRequest.method).toBe('POST');
    const [scheme, credentials] = tokenRequest.headers.get('authorization')!.split(' ');
    expect(scheme).toBe('Basic');
    expect(Buffer.from(credentials, 'base64').toString()).toBe(
      `${config.telegramClientId}:${config.telegramClientSecret}`,
    );
    expect(Object.fromEntries(new URLSearchParams(await tokenRequest.text()))).toEqual({
      grant_type: 'authorization_code',
      code: 'code',
      code_verifier: checks.codeVerifier,
      redirect_uri: redirectUri,
      client_id: config.telegramClientId,
    });
    expect(requests.map((request) => request.url)).toContain(jwksUrl);
  });

  it('returns the verified sub, named by its username, and optional profile hints, ignoring an authorization response iss', async () => {
    stubTelegram(idToken({ email: 'unused@example.test', phone_number: '+123456789' }));
    expect(
      await new TelegramSignIn(config).verifyCallback({
        response: { ...response, iss: 'https://unused.test' },
        checks,
      }),
    ).toEqual({
      identity: { provider: 'telegram', subject: '1234123412341234123' },
      displayName: 'telegram_user',
      hints: { username: 'telegram_user', name: 'Telegram Name' },
    });
  });

  it('omits absent or empty profile hints and the display name', async () => {
    stubTelegram(idToken({ preferred_username: undefined, name: '' }));
    const verified = await new TelegramSignIn(config).verifyCallback({ response, checks });
    expect(verified).not.toHaveProperty('displayName');
    expect(verified.hints).toEqual({});
  });

  it('ignores a nonce in the checks, which only the in-app login sends', async () => {
    stubTelegram();
    expect(
      (await new TelegramSignIn(config).verifyCallback({ response, checks: { ...checks, nonce: 'nonce' } })).identity,
    ).toEqual({ provider: 'telegram', subject: '1234123412341234123' });
  });

  it('names an account without a username by its name', async () => {
    stubTelegram(idToken({ preferred_username: undefined }));
    expect((await new TelegramSignIn(config).verifyCallback({ response, checks })).displayName).toBe('Telegram Name');
  });

  it.each([
    ['the wrong signature', () => idToken({}, otherKey.privateKey)],
    ['a valid RS512 signature', () => idToken({}, telegramKey.privateKey, 'RS512')],
    ['another audience', () => idToken({ aud: 'other-client' })],
    ['another issuer', () => idToken({ iss: 'https://other.test' })],
    // Beyond the library's default clock tolerance, so the token is expired on any clock.
    ['an expired timestamp', () => idToken({ exp: Math.floor(Date.now() / 1000) - 120 })],
    ['no subject', () => idToken({ sub: undefined })],
    ['no ID token', () => null],
  ])('rejects a response with %s', async (_label, token) => {
    stubTelegram(token());
    await expect(new TelegramSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject({
      status: 502,
      body: { detail: { tag: 'EXTERNAL_API_ERROR' } },
    });
  });

  it('reports an exchange failure without returning an identity', async () => {
    vi.stubGlobal('fetch', () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    await expect(new TelegramSignIn(config).verifyCallback({ response, checks })).rejects.toMatchObject({
      status: 502,
      body: { detail: { tag: 'EXTERNAL_API_ERROR' } },
    });
  });
});

describe('TelegramSignIn.verifyIdToken', () => {
  const inAppChecks = { ...checks, nonce: 'nonce' };
  const inAppToken = (overrides: Record<string, unknown> = {}, key = telegramKey.privateKey, alg = 'RS256') =>
    idToken({ nonce: 'nonce', ...overrides }, key, alg);

  it('returns the identity verifyCallback returns for the same claims, checking them against the published keys', async () => {
    const requests = stubTelegram();
    const verified = await new TelegramSignIn(config).verifyIdToken({ idToken: inAppToken(), checks: inAppChecks });

    expect(verified).toEqual({
      identity: { provider: 'telegram', subject: '1234123412341234123' },
      displayName: 'telegram_user',
      hints: { username: 'telegram_user', name: 'Telegram Name' },
    });
    expect(requests.map((request) => request.url)).toEqual([jwksUrl]);
  });

  it('names an account without a username by its name and omits empty hints', async () => {
    stubTelegram();
    const verified = await new TelegramSignIn(config).verifyIdToken({
      idToken: inAppToken({ preferred_username: '' }),
      checks: inAppChecks,
    });
    expect(verified.displayName).toBe('Telegram Name');
    expect(verified.hints).toEqual({ name: 'Telegram Name' });
  });

  it('throws BAD_REQUEST for checks without a nonce, fetching nothing', async () => {
    const requests = stubTelegram();
    await expect(new TelegramSignIn(config).verifyIdToken({ idToken: inAppToken(), checks })).rejects.toMatchObject({
      status: 400,
    });
    expect(requests).toEqual([]);
  });

  it.each([
    ['another nonce', () => inAppToken({ nonce: 'other' })],
    ['no nonce', () => inAppToken({ nonce: undefined })],
    ['the wrong signature', () => inAppToken({}, otherKey.privateKey)],
    ['a valid RS512 signature', () => inAppToken({}, telegramKey.privateKey, 'RS512')],
    ['another audience', () => inAppToken({ aud: 'other-client' })],
    ['another issuer', () => inAppToken({ iss: 'https://other.test' })],
    // Beyond the library's default clock tolerance, so the token is expired on any clock.
    ['an expired timestamp', () => inAppToken({ exp: Math.floor(Date.now() / 1000) - 120 })],
    ['no subject', () => inAppToken({ sub: undefined })],
    ['a malformed token', () => 'not-a-token'],
  ])('rejects a token with %s', async (_label, token) => {
    stubTelegram();
    await expect(
      new TelegramSignIn(config).verifyIdToken({ idToken: token(), checks: inAppChecks }),
    ).rejects.toMatchObject({ status: 502, body: { detail: { tag: 'EXTERNAL_API_ERROR' } } });
  });

  it('reports a failure fetching the keys without returning an identity', async () => {
    vi.stubGlobal('fetch', () => new Response('unavailable', { status: 503 }));
    await expect(
      new TelegramSignIn(config).verifyIdToken({ idToken: inAppToken(), checks: inAppChecks }),
    ).rejects.toMatchObject({ status: 502, body: { detail: { tag: 'EXTERNAL_API_ERROR' } } });
  });
});
