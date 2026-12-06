import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { createTestDatabase, type TestDatabase } from '#lib/server/testing/database.js';
import { createUser, createUserIdentity, findUserByIdentity } from '#lib/server/repositories/user.js';
import { validateSession } from '#lib/server/use-cases/session.js';
import { confirmReauthentication } from '#lib/server/use-cases/user.js';
import { findPreAuthSessionById } from '#lib/server/repositories/pre_auth_session.js';
import { PreAuthPurpose } from '#lib/models/session.js';
import type { IdentityProvider } from '#lib/models/user.js';

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  verifyCallback: vi.fn(),
  verifyGoogle: vi.fn(),
  googleAuthUrl: vi.fn(),
}));

vi.mock('#lib/server/registry.js', () => ({
  get db() {
    return state.db;
  },
  signInProviders: {
    github: { verifyCallback: state.verifyCallback },
    google: { verifyCallback: state.verifyGoogle, createAuthUrl: state.googleAuthUrl },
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
  state.googleAuthUrl.mockReset();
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
    [provider]: { checks: provider === 'google' ? googleChecks : checks, intent: { kind: 'sign_in', next } },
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
    ['a missing state', 'code=code'],
    ['a state other than the stored one', 'code=code&state=forged'],
    ['a cancellation without state', 'error=access_denied'],
    ['a cancellation with a state other than the stored one', 'error=access_denied&state=forged'],
  ])('rejects %s as BAD_REQUEST without verifying the code', async (_name, query) => {
    const { event, values } = callback('/console', query);

    await expect(GET(event)).rejects.toMatchObject({ status: 400, body: { detail: { tag: 'BAD_REQUEST' } } });
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.has('github_oauth_state')).toBe(false);
  });

  it.each([
    ['an error', 'error=access_denied&state=state', '/console', '/auth?error=sign_in_cancelled&next=%2Fconsole'],
    ['neither code nor error', 'state=state', undefined, '/auth?error=sign_in_cancelled'],
  ])('returns a cancelled sign-in with %s to the sign-in page', async (_name, query, next, location) => {
    const { event, values } = callback(next, query);

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`https://exodus.test${location}`);
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.has('auth_session')).toBe(false);
    expect(values.has('pre_auth_session')).toBe(false);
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

  it('sets no session cookie when the provider rejects the callback as BAD_REQUEST', async () => {
    const rejection = { status: 400, body: { detail: { tag: 'BAD_REQUEST' } } };
    state.verifyGoogle.mockRejectedValue(rejection);
    const { event, values } = callback('/console', undefined, 'google');

    await expect(GET(event)).rejects.toBe(rejection);
    expect(values.has('auth_session')).toBe(false);
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it("rejects a Google callback as BAD_REQUEST when only GitHub's state is stored, keeping it", async () => {
    const { event, values } = callback('/console', undefined, 'google', {
      github: { checks, intent: { kind: 'sign_in' } },
    });

    await expect(GET(event)).rejects.toMatchObject({ status: 400 });
    expect(state.verifyGoogle).not.toHaveBeenCalled();
    expect(values.has('github_oauth_state')).toBe(true);
  });
});

// A callback request for `provider` continuing `intent` with `query`, made by `viewer` (anonymous when absent) whose
// browser holds `preAuthToken` in the pre-auth cookie when given.
function flowCallback(
  provider: IdentityProvider,
  intent: object,
  viewer?: { userId: string; authSessionId: string },
  preAuthToken?: string,
  query?: string,
) {
  const { event, values } = callback(undefined, query, provider, {
    [provider]: { checks: provider === 'google' ? googleChecks : checks, intent },
  });
  if (preAuthToken) values.set('pre_auth_session', preAuthToken);
  const locals = viewer
    ? { loggedInUser: { id: viewer.userId }, authSessionId: viewer.authSessionId }
    : { loggedInUser: null, authSessionId: null };
  Object.assign(event, { locals });
  return { event, values };
}

// Creates a user signed up with GitHub `subject` and returns them as a viewer of auth session `auth-<subject>`.
async function viewer(subject: string) {
  const user = await createUser(database.db, {
    username: `viewer-${subject}`,
    name: `Viewer ${subject}`,
    aboutMe: '',
    identity: { provider: 'github', subject },
  });
  return { userId: user.id, authSessionId: `auth-${subject}` };
}

// Re-authenticates `actor` with GitHub `subject` to link Google and returns the account link token.
async function accountLinkToken(actor: { userId: string; authSessionId: string }, subject: string) {
  const result = await confirmReauthentication(
    { db: database.db, clock: { now }, random: { sessionId: () => `link-${subject}`, sessionSecret: () => 'secret' } },
    { ...actor, identity: { provider: 'github', subject }, target: 'google' },
  );
  if (result.status !== 'confirmed') throw new Error('expected a confirmed re-authentication');
  return result.token;
}

const reauthGoogle = { kind: 'reauth', target: 'google' };

describe('GET', () => {
  it('chains a confirmed re-authentication to the target provider with a link intent', async () => {
    const actor = await viewer('9300');
    state.verifyCallback.mockResolvedValue({ identity: { provider: 'github', subject: '9300' }, hints: {} });
    state.googleAuthUrl.mockResolvedValue({
      url: new URL('https://accounts.google.com/o/auth?x=1'),
      checks: googleChecks,
    });
    const { event, values } = flowCallback('github', reauthGoogle, actor);

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://accounts.google.com/o/auth?x=1');
    expect(JSON.parse(values.get('google_oauth_state')!)).toEqual({ checks: googleChecks, intent: { kind: 'link' } });
    const [id] = values.get('pre_auth_session')!.split('.');
    expect(await findPreAuthSessionById(database.db, id, PreAuthPurpose.AccountLink)).toMatchObject({
      payload: { ...actor, provider: 'google' },
    });
    expect(values.has('auth_session')).toBe(false);
  });

  it('redirects a re-authentication with another account to the account page with reauth_mismatch', async () => {
    const actor = await viewer('9301');
    await viewer('9302');
    state.verifyCallback.mockResolvedValue({ identity: { provider: 'github', subject: '9302' }, hints: {} });
    const { event, values } = flowCallback('github', reauthGoogle, actor);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=reauth_mismatch');
    expect(values.has('pre_auth_session')).toBe(false);
    expect(values.has('google_oauth_state')).toBe(false);
    expect(values.has('auth_session')).toBe(false);
  });

  it.each([
    ['reauth', reauthGoogle, 'code=code&state=state'],
    ['link', { kind: 'link' }, 'code=code&state=state'],
    ['cancelled link', { kind: 'link' }, 'error=access_denied&state=state'],
  ])('rejects a %s callback without an auth session as UNAUTHORIZED, verifying nothing', async (_, intent, query) => {
    const { event, values } = flowCallback('github', intent, undefined, undefined, query);

    await expect(GET(event)).rejects.toMatchObject({ status: 401 });
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.has('auth_session')).toBe(false);
  });

  it('links the verified identity and redirects to the account page with linked', async () => {
    const actor = await viewer('9310');
    const token = await accountLinkToken(actor, '9310');
    state.verifyGoogle.mockResolvedValue({ identity: { provider: 'google', subject: 'g-9310' }, hints: {} });
    const { event, values } = flowCallback('google', { kind: 'link' }, actor, token);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?linked=google');
    expect(await findUserByIdentity(database.db, { provider: 'google', subject: 'g-9310' })).toMatchObject({
      id: actor.userId,
    });
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it('redirects an identity another account holds to the account page with identity_taken', async () => {
    const holder = await viewer('9311-holder');
    await createUserIdentity(database.db, { provider: 'google', subject: 'g-9311', userId: holder.userId });
    const actor = await viewer('9311');
    const token = await accountLinkToken(actor, '9311');
    state.verifyGoogle.mockResolvedValue({ identity: { provider: 'google', subject: 'g-9311' }, hints: {} });
    const { event, values } = flowCallback('google', { kind: 'link' }, actor, token);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=identity_taken');
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it.each([
    ['a missing pre-auth cookie', undefined],
    ['a pre-auth cookie naming no account link', 'absent.secret'],
  ])('redirects a link callback with %s to link_expired without signing in', async (_, token) => {
    const actor = await viewer(`9312-${token ?? 'none'}`);
    state.verifyGoogle.mockResolvedValue({ identity: { provider: 'google', subject: 'g-9312' }, hints: {} });
    const { event, values } = flowCallback('google', { kind: 'link' }, actor, token);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=link_expired');
    expect(values.has('pre_auth_session')).toBe(false);
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserByIdentity(database.db, { provider: 'google', subject: 'g-9312' })).toBeNull();
  });

  it('returns a cancelled re-authentication to the account page with link_cancelled', async () => {
    const actor = await viewer('9320');
    const { event, values } = flowCallback('github', reauthGoogle, actor, undefined, 'error=access_denied&state=state');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=link_cancelled');
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(state.googleAuthUrl).not.toHaveBeenCalled();
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it('discards the account link of a cancelled link and returns to the account page with link_cancelled', async () => {
    const actor = await viewer('9321');
    const token = await accountLinkToken(actor, '9321');
    const { event, values } = flowCallback('google', { kind: 'link' }, actor, token, 'error=access_denied&state=state');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=link_cancelled');
    expect(state.verifyGoogle).not.toHaveBeenCalled();
    expect(values.has('pre_auth_session')).toBe(false);
    expect(await findPreAuthSessionById(database.db, 'link-9321', PreAuthPurpose.AccountLink)).toBeNull();
  });
});
