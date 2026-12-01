import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { createTestDatabase, type TestDatabase } from '#lib/server/testing/database.js';
import { createUser, findUserByIdentity } from '#lib/server/repositories/user.js';
import { validateSession } from '#lib/server/use-cases/session.js';
import { findPreAuthSessionById } from '#lib/server/repositories/pre_auth_session.js';
import { PreAuthPurpose } from '#lib/models/session.js';
import type { IdentityProvider } from '#lib/models/user.js';

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  verifyCallback: vi.fn(),
  verifyGoogle: vi.fn(),
  verifyTelegram: vi.fn(),
}));

vi.mock('#lib/server/registry.js', () => ({
  get db() {
    return state.db;
  },
  signInProviders: {
    github: { verifyCallback: state.verifyCallback },
    google: { verifyCallback: state.verifyGoogle },
    telegram: { verifyCallback: state.verifyTelegram },
  },
}));
vi.mock('#lib/server/config.js', () => ({ getConfig: () => ({ appUrl: 'https://exodus.test' }) }));

import { GET } from './+server';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase('callback');
  state.db = database.db;
}, 120_000);

afterAll(async () => {
  await database?.close();
}, 120_000);

beforeEach(() => {
  state.verifyCallback.mockReset();
  state.verifyGoogle.mockReset();
  state.verifyTelegram.mockReset();
});

const checks = { state: 'state', codeVerifier: 'verifier' };
const googleChecks = { state: 'state', codeVerifier: 'verifier', nonce: 'nonce' };
const googleIssuer = 'https://accounts.google.com';

// A callback request for `provider` with `query`, whose cookies hold `stored` as each provider's sign-in state, as
// `startSignIn` leaves it. By default only `provider` has a stored state, holding its checks and `next`.
function callback(
  next?: string,
  query = 'code=code&state=state',
  provider: IdentityProvider = 'github',
  stored: Partial<Record<IdentityProvider, object>> = {
    [provider]: { checks: provider === 'google' ? googleChecks : checks, next },
  },
) {
  const values = new Map<string, string>(
    Object.entries(stored).map(([name, value]) => [`${name}_oauth_state`, JSON.stringify(value)]),
  );
  const cookies = {
    get: (name: string) => values.get(name),
    set: (name: string, value: string) => void values.set(name, value),
    delete: (name: string) => void values.delete(name),
  } as unknown as Cookies;
  const url = new URL(`https://exodus.test/auth/${provider}/callback?${query}`);
  return { event: { cookies, url, params: { provider } } as RequestEvent<{ provider: typeof provider }>, values };
}

const now = () => new Date();

// The payload of the pending sign-up the callback's pre-auth cookie names.
async function storedPayload(values: Map<string, string>) {
  const [id] = values.get('pre_auth_session')!.split('.');
  return (await findPreAuthSessionById(database.db, id, PreAuthPurpose.SignUp))?.payload;
}

describe('GET', () => {
  it('signs a known GitHub identity in and redirects to next', async () => {
    const user = await createUser(database.db, {
      username: 'returning',
      name: 'Returning',
      aboutMe: '',
      identity: { provider: 'github', subject: '9001' },
    });
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9001' },
      hints: { username: 'renamed-login', name: 'Renamed' },
    });
    const { event, values } = callback('/console');

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://exodus.test/console');
    const session = await validateSession({ db: database.db, clock: { now } }, { token: values.get('auth_session')! });
    expect(session?.session.userId).toBe(user.id);
    expect(values.has('pre_auth_session')).toBe(false);
    expect(values.has('github_oauth_state')).toBe(false);
    expect(state.verifyCallback).toHaveBeenCalledWith({ response: { code: 'code' }, checks });
  });

  it('sends an unknown GitHub identity to the sign-up page without creating a user', async () => {
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9002' },
      hints: { username: 'newcomer', name: 'New Comer' },
    });
    const { event, values } = callback('/console');

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://exodus.test/auth/sign-up');
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserByIdentity(database.db, { provider: 'github', subject: '9002' })).toBeNull();
    expect(await storedPayload(values)).toEqual({
      identity: { provider: 'github', subject: '9002' },
      hints: { username: 'newcomer', name: 'New Comer' },
      next: '/console',
    });
  });

  it('redirects a signed-in identity with a non-path next to the app home page', async () => {
    await createUser(database.db, {
      username: 'returning-unsafe',
      name: 'Returning Unsafe',
      aboutMe: '',
      identity: { provider: 'github', subject: '9100' },
    });
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9100' },
      hints: { username: 'x' },
    });
    const response = await GET(callback('https://evil.example').event);
    expect(response.headers.get('location')).toBe('https://exodus.test/');
  });

  it('propagates a provider failure without setting session cookies', async () => {
    const failure = new Error('offline');
    state.verifyCallback.mockRejectedValue(failure);
    const { event, values } = callback();

    await expect(GET(event)).rejects.toBe(failure);
    expect(values.has('auth_session')).toBe(false);
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it.each([
    ['a missing code', 'state=state'],
    ['a missing state', 'code=code'],
    ['a state other than the stored one', 'code=code&state=forged'],
  ])('rejects %s as BAD_REQUEST without verifying the code', async (_name, query) => {
    const { event, values } = callback('/console', query);

    await expect(GET(event)).rejects.toMatchObject({ status: 400, body: { detail: { tag: 'BAD_REQUEST' } } });
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.has('github_oauth_state')).toBe(false);
  });

  it('propagates an invalid stored state without verifying the code', async () => {
    const { event, values } = callback();
    values.delete('github_oauth_state');

    await expect(GET(event)).rejects.toMatchObject({ status: 400 });
    expect(state.verifyCallback).not.toHaveBeenCalled();
  });

  it('signs a known Google identity in with its own stored checks', async () => {
    const user = await createUser(database.db, {
      username: 'returning-google',
      name: 'Returning Google',
      aboutMe: '',
      identity: { provider: 'google', subject: 'google-sub-1' },
    });
    state.verifyGoogle.mockResolvedValue({
      identity: { provider: 'google', subject: 'google-sub-1' },
      hints: { name: 'Returning Google' },
    });
    const { event, values } = callback(
      '/console',
      `code=code&state=state&iss=${encodeURIComponent(googleIssuer)}`,
      'google',
    );

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console');
    const session = await validateSession({ db: database.db, clock: { now } }, { token: values.get('auth_session')! });
    expect(session?.session.userId).toBe(user.id);
    expect(values.has('google_oauth_state')).toBe(false);
    expect(state.verifyGoogle).toHaveBeenCalledWith({
      response: { code: 'code', iss: googleIssuer },
      checks: googleChecks,
    });
    expect(state.verifyCallback).not.toHaveBeenCalled();
  });

  it('sends an unknown Google identity to the sign-up page with only its name hint', async () => {
    state.verifyGoogle.mockResolvedValue({
      identity: { provider: 'google', subject: 'google-sub-2' },
      hints: { name: 'Google Newcomer' },
    });
    const { event, values } = callback('/console', undefined, 'google');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/auth/sign-up');
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserByIdentity(database.db, { provider: 'google', subject: 'google-sub-2' })).toBeNull();
    expect(await storedPayload(values)).toEqual({
      identity: { provider: 'google', subject: 'google-sub-2' },
      hints: { name: 'Google Newcomer' },
      next: '/console',
    });
  });

  it('signs a known Telegram identity in with its own stored checks', async () => {
    const identity = { provider: 'telegram', subject: 'telegram-returning' } as const;
    const user = await createUser(database.db, {
      username: 'returning-telegram',
      name: 'Returning Telegram',
      aboutMe: '',
      identity,
    });
    state.verifyTelegram.mockResolvedValue({ identity, hints: {} });
    const { event, values } = callback('/console', undefined, 'telegram');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console');
    const session = await validateSession({ db: database.db, clock: { now } }, { token: values.get('auth_session')! });
    expect(session?.session.userId).toBe(user.id);
    expect(values.has('telegram_oauth_state')).toBe(false);
    expect(state.verifyTelegram).toHaveBeenCalledWith({ response: { code: 'code' }, checks });
  });

  it('hands a new Telegram identity and its hints to sign-up', async () => {
    const identity = { provider: 'telegram', subject: 'telegram-new' } as const;
    const hints = { name: 'Telegram Newcomer', username: 'newcomer' };
    state.verifyTelegram.mockResolvedValue({ identity, hints });
    const { event, values } = callback('/console', undefined, 'telegram');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/auth/sign-up');
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserByIdentity(database.db, identity)).toBeNull();
    expect(await storedPayload(values)).toEqual({ identity, hints, next: '/console' });
  });

  it('sets no session cookie when the provider rejects the callback as BAD_REQUEST', async () => {
    const rejection = { status: 400, body: { detail: { tag: 'BAD_REQUEST' } } };
    state.verifyGoogle.mockRejectedValue(rejection);
    const { event, values } = callback('/console', undefined, 'google');

    await expect(GET(event)).rejects.toBe(rejection);
    expect(values.has('auth_session')).toBe(false);
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it("rejects a Google callback as BAD_REQUEST when only GitHub's state is stored, keeping it", async () => {
    const { event, values } = callback('/console', undefined, 'google', { github: { checks } });

    await expect(GET(event)).rejects.toMatchObject({ status: 400 });
    expect(state.verifyGoogle).not.toHaveBeenCalled();
    expect(values.has('github_oauth_state')).toBe(true);
  });
});
