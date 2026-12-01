import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: { set: vi.fn() },
  github: { createAuthUrl: vi.fn() },
  google: { createAuthUrl: vi.fn() },
  telegram: { createAuthUrl: vi.fn() },
}));

vi.mock('$app/server', () => ({
  form: (_schema: unknown, handler: object) => Object.assign(handler, { __: { type: 'form' } }),
  getRequestEvent: () => ({ cookies: mocks.cookies }),
}));

vi.mock('#lib/server/registry.js', () => ({
  db: {},
  signInProviders: { github: mocks.github, google: mocks.google, telegram: mocks.telegram },
}));

import { startSignIn } from './page.remote';

const githubUrl = 'https://github.com/login/oauth/authorize?state=state';
const googleUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=g-state';
const telegramUrl = 'https://oauth.telegram.org/auth?state=t-state';
const checks = { state: 'state', codeVerifier: 'verifier' };
const googleChecks = { state: 'g-state', codeVerifier: 'g-verifier', nonce: 'g-nonce' };
const telegramChecks = { state: 't-state', codeVerifier: 't-verifier' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.github.createAuthUrl.mockResolvedValue({ url: new URL(githubUrl), checks });
  mocks.google.createAuthUrl.mockResolvedValue({ url: new URL(googleUrl), checks: googleChecks });
  mocks.telegram.createAuthUrl.mockResolvedValue({ url: new URL(telegramUrl), checks: telegramChecks });
});

// The form mock exposes each server handler so the real cookie and redirect helpers run.
type Handler = (input: object) => Promise<never>;
const start = startSignIn as unknown as Handler;

describe('startSignIn', () => {
  it.each([
    ['github', githubUrl, 'github_oauth_state', checks],
    ['google', googleUrl, 'google_oauth_state', googleChecks],
    ['telegram', telegramUrl, 'telegram_oauth_state', telegramChecks],
  ] as const)(
    "redirects to %s's authorization URL after storing its checks with next",
    async (provider, url, cookie, stored) => {
      await expect(start({ provider, next: '/console' })).rejects.toMatchObject({ status: 302, location: url });
      expect(mocks.cookies.set).toHaveBeenCalledWith(cookie, expect.any(String), expect.anything());
      expect(JSON.parse(mocks.cookies.set.mock.calls[0][1])).toEqual({ checks: stored, next: '/console' });
    },
  );

  it('leaves an empty next out of the stored state', async () => {
    await expect(start({ provider: 'github', next: '' })).rejects.toMatchObject({ status: 302 });
    expect(JSON.parse(mocks.cookies.set.mock.calls[0][1])).toEqual({ checks });
  });

  it('rejects an authorization URL outside the redirect allowlist', async () => {
    mocks.google.createAuthUrl.mockResolvedValue({ url: new URL('https://unexpected.example/authorize'), checks });
    await expect(start({ provider: 'google', next: '/console' })).rejects.toThrow('redirect_external_not_in_allowlist');
  });
});
