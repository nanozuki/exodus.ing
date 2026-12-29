import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: { set: vi.fn<(name: string, value: string, opts?: unknown) => void>() },
  github: { createAuthUrl: vi.fn() },
  google: { createAuthUrl: vi.fn() },
  telegram: { createAuthUrl: vi.fn() },
  locals: { requireLoggedInUser: vi.fn() },
  getIdentitiesOfUser: vi.fn(),
}));

vi.mock('$app/server', () => ({
  form: (_schema: unknown, handler: object) => Object.assign(handler, { __: { type: 'form' } }),
  getRequestEvent: () => ({ cookies: mocks.cookies, locals: mocks.locals }),
}));

vi.mock('#lib/server/registry.js', () => ({
  db: {},
  signInProviders: { github: mocks.github, google: mocks.google, telegram: mocks.telegram },
}));

vi.mock('#lib/server/repositories/user.js', () => ({ getIdentitiesOfUser: mocks.getIdentitiesOfUser }));
vi.mock('#lib/server/config.js', () => ({ getConfig: () => ({ appUrl: 'https://exodus.test' }) }));

import { startReauth, startSignIn } from './page.remote';

const githubUrl = 'https://github.com/login/oauth/authorize?state=state';
const googleUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=g-state';
const telegramUrl = 'https://exodus.test/auth/telegram?state=t-state';
const checks = { state: 'state', codeVerifier: 'verifier' };
const googleChecks = { state: 'g-state', codeVerifier: 'g-verifier', nonce: 'g-nonce' };
const telegramChecks = { state: 't-state', codeVerifier: 't-verifier', nonce: 't-nonce' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.github.createAuthUrl.mockResolvedValue({ url: new URL(githubUrl), checks });
  mocks.google.createAuthUrl.mockResolvedValue({ url: new URL(googleUrl), checks: googleChecks });
  mocks.telegram.createAuthUrl.mockResolvedValue({ url: new URL(telegramUrl), checks: telegramChecks });
});

type Handler = (input: object) => Promise<never>;
const start = startSignIn as unknown as Handler;
const reauth = startReauth as unknown as Handler;

describe('startSignIn', () => {
  it.each([
    ['github', githubUrl, `state.${checks.state}`, checks],
    ['google', googleUrl, `state.${googleChecks.state}`, googleChecks],
    ['telegram', telegramUrl, `state.${telegramChecks.state}`, telegramChecks],
  ] as const)(
    "redirects to %s's createAuthUrl URL after storing its checks with next",
    async (provider, url, cookie, stored) => {
      await expect(start({ provider, next: '/console' })).rejects.toMatchObject({ status: 302, location: url });
      expect(mocks.cookies.set).toHaveBeenCalledWith(
        cookie,
        expect.any(String),
        expect.objectContaining({ path: `/auth/${provider}/callback` }),
      );
      expect(JSON.parse(mocks.cookies.set.mock.calls[0][1])).toEqual({
        checks: stored,
        intent: { kind: 'sign_in', next: '/console' },
      });
    },
  );

  it('leaves an empty next out of the stored state', async () => {
    await expect(start({ provider: 'github', next: '' })).rejects.toMatchObject({ status: 302 });
    expect(JSON.parse(mocks.cookies.set.mock.calls[0][1])).toEqual({ checks, intent: { kind: 'sign_in' } });
  });

  it.each(['https://unexpected.example/authorize', 'https://oauth.telegram.org/auth'])(
    'rejects a URL outside the redirect allowlist: %s',
    async (url) => {
      mocks.google.createAuthUrl.mockResolvedValue({ url: new URL(url), checks });
      await expect(start({ provider: 'google', next: '/console' })).rejects.toThrow(
        'redirect_external_not_in_allowlist',
      );
    },
  );
});

describe('startReauth', () => {
  beforeEach(() => {
    mocks.locals.requireLoggedInUser.mockReturnValue({ id: 'viewer' });
    mocks.getIdentitiesOfUser.mockResolvedValue([
      { provider: 'github', subject: '1', userId: 'viewer', displayName: null },
    ]);
  });

  it("redirects to the linked provider's authorization URL with a reauth intent for the target", async () => {
    await expect(reauth({ provider: 'github', link: 'google' })).rejects.toMatchObject({
      status: 302,
      location: githubUrl,
    });
    expect(mocks.getIdentitiesOfUser).toHaveBeenCalledWith({}, 'viewer');
    expect(mocks.cookies.set).toHaveBeenCalledWith(
      `state.${checks.state}`,
      expect.any(String),
      expect.objectContaining({ path: '/auth/github/callback' }),
    );
    expect(JSON.parse(mocks.cookies.set.mock.calls[0][1])).toEqual({
      checks,
      intent: { kind: 'reauth', target: 'google' },
    });
  });

  it("redirects to the app's own handoff page and rejects a URL outside the allowlist", async () => {
    mocks.getIdentitiesOfUser.mockResolvedValue([
      { provider: 'telegram', subject: '1', userId: 'viewer', displayName: null },
    ]);
    await expect(reauth({ provider: 'telegram', link: 'google' })).rejects.toMatchObject({
      status: 302,
      location: telegramUrl,
    });
    mocks.telegram.createAuthUrl.mockResolvedValue({ url: new URL('https://oauth.telegram.org/auth'), checks });
    await expect(reauth({ provider: 'telegram', link: 'google' })).rejects.toThrow(
      'redirect_external_not_in_allowlist',
    );
  });

  it('propagates UNAUTHORIZED for an anonymous viewer without starting a round trip', async () => {
    const unauthorized = Object.assign(new Error('unauthorized'), { status: 401 });
    mocks.locals.requireLoggedInUser.mockImplementation(() => {
      throw unauthorized;
    });
    await expect(reauth({ provider: 'github', link: 'google' })).rejects.toBe(unauthorized);
    expect(mocks.github.createAuthUrl).not.toHaveBeenCalled();
  });

  it('throws BAD_REQUEST for a provider the viewer has not linked', async () => {
    await expect(reauth({ provider: 'telegram', link: 'google' })).rejects.toMatchObject({ status: 400 });
    expect(mocks.telegram.createAuthUrl).not.toHaveBeenCalled();
    expect(mocks.cookies.set).not.toHaveBeenCalled();
  });

  it('redirects to the account page with provider_taken when the target is already linked', async () => {
    mocks.getIdentitiesOfUser.mockResolvedValue([
      { provider: 'github', subject: '1', userId: 'viewer', displayName: null },
      { provider: 'google', subject: 'g', userId: 'viewer', displayName: null },
    ]);
    await expect(reauth({ provider: 'github', link: 'google' })).rejects.toMatchObject({
      status: 303,
      location: '/console/account?error=provider_taken',
    });
    expect(mocks.cookies.set).not.toHaveBeenCalled();
  });
});
