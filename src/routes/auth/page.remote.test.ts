import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: { set: vi.fn() },
  createAuthUrl: vi.fn(),
}));

vi.mock('$app/server', () => ({
  form: (_schema: unknown, handler: object) => Object.assign(handler, { __: { type: 'form' } }),
  getRequestEvent: () => ({ cookies: mocks.cookies }),
}));

vi.mock('#lib/server/registry.js', () => ({
  db: {},
  adapters: { github: { createAuthUrl: mocks.createAuthUrl } },
}));

import { loginByGithub } from './page.remote';

const authUrl = 'https://github.com/login/oauth/authorize?state=state';
const checks = { state: 'state', codeVerifier: 'verifier' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createAuthUrl.mockResolvedValue({ url: new URL(authUrl), checks });
});

// The form mock exposes each server handler so the real cookie and redirect helpers run.
type Handler = (input: object) => Promise<never>;
const login = loginByGithub as unknown as Handler;

// The GitHub sign-in state the handler wrote, parsed.
function storedState(): unknown {
  return JSON.parse(mocks.cookies.set.mock.calls[0][1]);
}

describe('loginByGithub', () => {
  it("redirects to the provider's authorization URL after storing its checks with next", async () => {
    await expect(login({ next: '/console' })).rejects.toMatchObject({ status: 302, location: authUrl });
    expect(storedState()).toEqual({ checks, next: '/console' });
  });

  it('leaves an empty next out of the stored state', async () => {
    await expect(login({ next: '' })).rejects.toMatchObject({ status: 302 });
    expect(storedState()).toEqual({ checks });
  });

  it('rejects an authorization URL outside the redirect allowlist', async () => {
    mocks.createAuthUrl.mockResolvedValue({ url: new URL('https://unexpected.example/authorize'), checks });
    await expect(login({ next: '/console' })).rejects.toThrow('redirect_external_not_in_allowlist');
  });
});
