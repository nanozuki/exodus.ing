import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { expectAny } from '#lib/testing/matchers.js';
import { createTestDatabase, type TestDatabase } from '#lib/server/testing/database.js';
import { createUser, createUserIdentity, findUserIdentity } from '#lib/server/repositories/user.js';
import { validateSession } from '#lib/server/use-cases/session.js';
import { confirmReauthentication } from '#lib/server/use-cases/user.js';
import { findPreAuthSessionById } from '#lib/server/repositories/pre_auth_session.js';
import { PreAuthPurpose } from '#lib/models/session.js';
import type { IdentityProvider } from '#lib/models/user.js';

const state = vi.hoisted(() => ({
  db: undefined as TestDatabase['db'] | undefined,
  verifyCallback: vi.fn(),
  verifyGoogle: vi.fn(),
  googleAuthUrl: vi.fn(),
  verifyIdToken: vi.fn(),
}));

vi.mock('#lib/server/registry.js', () => ({
  get db() {
    return state.db;
  },
  signInProviders: {
    github: { verifyCallback: state.verifyCallback },
    google: { verifyCallback: state.verifyGoogle, createAuthUrl: state.googleAuthUrl },
    telegram: { verifyCallback: vi.fn(), verifyIdToken: state.verifyIdToken },
  },
}));
vi.mock('#lib/server/config.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#lib/server/config.js')>();
  return {
    ...actual,
    config: {
      appUrl: 'https://exodus.test',
      getDatabaseUrl: actual.config.getDatabaseUrl.bind(actual.config),
    },
  };
});

import { GET, POST } from './+server';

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
  state.verifyIdToken.mockReset();
});

const checks = { state: 'state', codeVerifier: 'verifier' };
const googleChecks = { state: 'state', codeVerifier: 'verifier', nonce: 'nonce' };
const googleIssuer = 'https://accounts.google.com';

function callback(
  next?: string,
  query = 'code=code&state=state',
  provider: IdentityProvider = 'github',
  stored: { checks: { state: string }; intent: object }[] = [
    { checks: provider === 'google' ? googleChecks : checks, intent: { kind: 'sign_in', next } },
  ],
) {
  const values = new Map<string, string>(stored.map((value) => [`state.${value.checks.state}`, JSON.stringify(value)]));
  // As in a browser, deleting the host-only cookie of a name leaves its `Domain` cookie in place.
  const domains = new Map<string, string | undefined>();
  const cookies = {
    get: (name: string) => values.get(name),
    set: (name: string, value: string, options?: { domain?: string }) => {
      values.set(name, value);
      domains.set(name, options?.domain);
    },
    delete: (name: string, options?: { domain?: string }) => {
      if (domains.get(name) === options?.domain) values.delete(name);
    },
  } as unknown as Cookies;
  const url = new URL(`https://exodus.test/auth/${provider}/callback?${query}`);
  const locals = { loggedInUser: null, authSessionId: null };
  return {
    event: { cookies, url, params: { provider }, locals } as unknown as RequestEvent<{ provider: typeof provider }>,
    values,
  };
}

const now = () => new Date();

async function storedPayload(values: Map<string, string>) {
  const [id] = values.get('pre_auth_session')!.split('.');
  return (await findPreAuthSessionById(database.db, id, PreAuthPurpose.SignUp))?.payload;
}

describe('GET', () => {
  it('signs a known GitHub identity in, refreshing its display name, and redirects to next', async () => {
    const user = await createUser(database.db, {
      username: 'returning',
      name: 'Returning',
      aboutMe: '',
      identity: { provider: 'github', subject: '9001', displayName: null },
    });
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9001' },
      displayName: 'renamed-login',
      hints: { username: 'renamed-login', name: 'Renamed' },
    });
    const { event, values } = callback('/console');

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://exodus.test/console');
    const session = await validateSession({ db: database.db, clock: { now } }, { token: values.get('auth_session')! });
    expect(session?.session.userId).toBe(user.id);
    expect(values.has('pre_auth_session')).toBe(false);
    expect(values.has('state.state')).toBe(false);
    expect(state.verifyCallback).toHaveBeenCalledWith({ response: { code: 'code' }, checks });
    expect(await findUserIdentity(database.db, { provider: 'github', subject: '9001' })).toMatchObject({
      displayName: 'renamed-login',
    });
  });

  it('sends an unknown GitHub identity to the sign-up page without creating a user', async () => {
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9002' },
      displayName: 'newcomer',
      hints: { username: 'newcomer', name: 'New Comer' },
    });
    const { event, values } = callback('/console');

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://exodus.test/auth/sign-up');
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserIdentity(database.db, { provider: 'github', subject: '9002' })).toBeNull();
    expect(await storedPayload(values)).toEqual({
      identity: { provider: 'github', subject: '9002' },
      displayName: 'newcomer',
      hints: { username: 'newcomer', name: 'New Comer' },
      next: '/console',
    });
  });

  it('redirects a signed-in identity with a non-path next to the app home page', async () => {
    await createUser(database.db, {
      username: 'returning-unsafe',
      name: 'Returning Unsafe',
      aboutMe: '',
      identity: { provider: 'github', subject: '9100', displayName: null },
    });
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9100' },
      hints: { username: 'x' },
    });
    const response = await GET(callback('https://evil.example').event);
    expect(response.headers.get('location')).toBe('https://exodus.test/');
  });

  it('redirects a signed-in identity to a next on a sibling app subdomain', async () => {
    await createUser(database.db, {
      username: 'returning-sibling',
      name: 'Returning Sibling',
      aboutMe: '',
      identity: { provider: 'github', subject: '9101', displayName: null },
    });
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9101' },
      hints: { username: 'x' },
    });
    const response = await GET(callback('https://ema.exodus.test/2026/votes/anime').event);
    expect(response.headers.get('location')).toBe('https://ema.exodus.test/2026/votes/anime');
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
    ['a state no round trip has', 'code=code&state=forged'],
    ['a cancellation without state', 'error=access_denied'],
    ['a cancellation with a state no round trip has', 'error=access_denied&state=forged'],
  ])('returns %s to the sign-in page as expired, leaving the round trip in progress', async (_name, query) => {
    const { event, values } = callback('/console', query);
    const stored = values.get('state.state');

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://exodus.test/auth?error=expired');
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.get('state.state')).toBe(stored);
    expect(values.has('auth_session')).toBe(false);
  });

  it.each([
    ['an error', 'error=access_denied&state=state', '/console', '/auth?error=cancelled&next=%2Fconsole'],
    ['neither code nor error', 'state=state', undefined, '/auth?error=cancelled'],
  ])('returns a cancelled sign-in with %s to the sign-in page', async (_name, query, next, location) => {
    const { event, values } = callback(next, query);

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`https://exodus.test${location}`);
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.has('auth_session')).toBe(false);
    expect(values.has('pre_auth_session')).toBe(false);
    expect(values.has('state.state')).toBe(false);
  });

  it('returns a callback whose round trip expired to the sign-in page without verifying the code', async () => {
    const { event, values } = callback();
    values.delete('state.state');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/auth?error=expired');
    expect(state.verifyCallback).not.toHaveBeenCalled();
  });

  it('returns a signed-in viewer whose round trip expired to the account page with expired', async () => {
    const { event, values } = callback();
    values.delete('state.state');
    asViewer(event, { userId: 'user', authSessionId: 'session' });

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=expired');
    expect(state.verifyCallback).not.toHaveBeenCalled();
  });

  it('signs a known Google identity in with its own stored checks', async () => {
    const user = await createUser(database.db, {
      username: 'returning-google',
      name: 'Returning Google',
      aboutMe: '',
      identity: { provider: 'google', subject: 'google-sub-1', displayName: null },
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
    expect(values.has('state.state')).toBe(false);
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
    expect(await findUserIdentity(database.db, { provider: 'google', subject: 'google-sub-2' })).toBeNull();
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
});

function asViewer(event: RequestEvent, viewer?: { userId: string; authSessionId: string }) {
  const locals = viewer
    ? { loggedInUser: { id: viewer.userId }, authSessionId: viewer.authSessionId }
    : { loggedInUser: null, authSessionId: null };
  Object.assign(event, { locals });
}

function flowCallback(
  provider: IdentityProvider,
  intent: object,
  viewer?: { userId: string; authSessionId: string },
  query?: string,
) {
  const { event, values } = callback(undefined, query, provider, [
    { checks: provider === 'google' ? googleChecks : checks, intent },
  ]);
  asViewer(event, viewer);
  return { event, values };
}

async function viewer(subject: string) {
  const user = await createUser(database.db, {
    username: `viewer-${subject}`,
    name: `Viewer ${subject}`,
    aboutMe: '',
    identity: { provider: 'github', subject, displayName: null },
  });
  return { userId: user.id, authSessionId: `auth-${subject}` };
}

async function accountLinkToken(
  actor: { userId: string; authSessionId: string },
  subject: string,
  id = `link-${subject}`,
  target: IdentityProvider = 'google',
) {
  const result = await confirmReauthentication(
    { db: database.db, clock: { now }, random: { sessionId: () => id, sessionSecret: () => 'secret' } },
    { ...actor, identity: { provider: 'github', subject }, target },
  );
  if (result.status !== 'confirmed') throw new Error('expected a confirmed re-authentication');
  return result.token;
}

const reauthGoogle = { kind: 'reauth', target: 'google' };
const pendingSignUp = 'sign-up.secret';

describe('GET', () => {
  it('chains a confirmed re-authentication to the target provider with a link intent carrying the grant', async () => {
    const actor = await viewer('9300');
    state.verifyCallback.mockResolvedValue({
      identity: { provider: 'github', subject: '9300' },
      displayName: 'login-9300',
      hints: {},
    });
    const targetChecks = { ...googleChecks, state: 'google-state' };
    state.googleAuthUrl.mockResolvedValue({
      url: new URL('https://accounts.google.com/o/auth?x=1'),
      checks: targetChecks,
    });
    const { event, values } = flowCallback('github', reauthGoogle, actor);
    values.set('pre_auth_session', pendingSignUp);

    const response = await GET(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://accounts.google.com/o/auth?x=1');
    expect(values.has('state.state')).toBe(false);
    const stored = z
      .object({ checks: z.unknown(), intent: z.object({ kind: z.string(), token: z.string() }) })
      .parse(JSON.parse(values.get('state.google-state')!));
    expect(stored).toEqual({ checks: targetChecks, intent: { kind: 'link', token: expectAny(String) } });
    const [id] = stored.intent.token.split('.');
    expect(await findPreAuthSessionById(database.db, id, PreAuthPurpose.AccountLink)).toMatchObject({
      payload: { ...actor, provider: 'google' },
    });
    expect(values.get('pre_auth_session')).toBe(pendingSignUp);
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserIdentity(database.db, { provider: 'github', subject: '9300' })).toMatchObject({
      displayName: 'login-9300',
    });
  });

  it('redirects a re-authentication with another account to the account page with reauth_mismatch', async () => {
    const actor = await viewer('9301');
    await viewer('9302');
    state.verifyCallback.mockResolvedValue({ identity: { provider: 'github', subject: '9302' }, hints: {} });
    const { event, values } = flowCallback('github', reauthGoogle, actor);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=reauth_mismatch');
    expect(values.has('pre_auth_session')).toBe(false);
    expect([...values.keys()].filter((name) => name.startsWith('state.'))).toEqual([]);
    expect(values.has('auth_session')).toBe(false);
  });

  it.each([
    ['reauth', reauthGoogle, 'code=code&state=state'],
    ['link', { kind: 'link', token: 'link.secret' }, 'code=code&state=state'],
    ['cancelled link', { kind: 'link', token: 'link.secret' }, 'error=access_denied&state=state'],
  ])('rejects a %s callback without an auth session as UNAUTHORIZED, verifying nothing', async (_, intent, query) => {
    const { event, values } = flowCallback('github', intent, undefined, query);

    await expect(GET(event)).rejects.toMatchObject({ status: 401 });
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(values.has('auth_session')).toBe(false);
  });

  it("links the verified identity with the intent's grant, leaving a pending sign-up cookie", async () => {
    const actor = await viewer('9310');
    const token = await accountLinkToken(actor, '9310');
    state.verifyGoogle.mockResolvedValue({
      identity: { provider: 'google', subject: 'g-9310' },
      displayName: 'Google 9310',
      hints: {},
    });
    const { event, values } = flowCallback('google', { kind: 'link', token }, actor);
    values.set('pre_auth_session', pendingSignUp);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?linked=google');
    expect(await findUserIdentity(database.db, { provider: 'google', subject: 'g-9310' })).toMatchObject({
      userId: actor.userId,
      displayName: 'Google 9310',
    });
    expect(values.get('pre_auth_session')).toBe(pendingSignUp);
    expect(values.has('state.state')).toBe(false);
  });

  it('redirects an identity another account holds to the account page with identity_taken', async () => {
    const holder = await viewer('9311-holder');
    await createUserIdentity(database.db, {
      provider: 'google',
      subject: 'g-9311',
      userId: holder.userId,
      displayName: null,
    });
    const actor = await viewer('9311');
    const token = await accountLinkToken(actor, '9311');
    state.verifyGoogle.mockResolvedValue({ identity: { provider: 'google', subject: 'g-9311' }, hints: {} });
    const { event } = flowCallback('google', { kind: 'link', token }, actor);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=identity_taken');
  });

  it('redirects a link callback whose grant is gone to expired without signing in', async () => {
    const actor = await viewer('9312');
    state.verifyGoogle.mockResolvedValue({ identity: { provider: 'google', subject: 'g-9312' }, hints: {} });
    const { event, values } = flowCallback('google', { kind: 'link', token: 'absent.secret' }, actor);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=expired');
    expect(values.has('auth_session')).toBe(false);
    expect(await findUserIdentity(database.db, { provider: 'google', subject: 'g-9312' })).toBeNull();
  });

  it('returns a cancelled re-authentication to the account page with cancelled', async () => {
    const actor = await viewer('9320');
    const { event, values } = flowCallback('github', reauthGoogle, actor, 'error=access_denied&state=state');

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=cancelled');
    expect(state.verifyCallback).not.toHaveBeenCalled();
    expect(state.googleAuthUrl).not.toHaveBeenCalled();
    expect(values.has('pre_auth_session')).toBe(false);
  });

  it('returns a cancelled link to the account page, leaving its grant to expire and a pending sign-up cookie', async () => {
    const actor = await viewer('9321');
    const token = await accountLinkToken(actor, '9321');
    const { event, values } = flowCallback('google', { kind: 'link', token }, actor, 'error=access_denied&state=state');
    values.set('pre_auth_session', pendingSignUp);

    const response = await GET(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?error=cancelled');
    expect(state.verifyGoogle).not.toHaveBeenCalled();
    expect(values.get('pre_auth_session')).toBe(pendingSignUp);
    expect(values.has('state.state')).toBe(false);
    expect(await findPreAuthSessionById(database.db, 'link-9321', PreAuthPurpose.AccountLink)).not.toBeNull();
  });

  it('finishes each of two link round trips in progress at its own callback, and a repeated callback as expired', async () => {
    const actor = await viewer('9330');
    const first = await accountLinkToken(actor, '9330', 'link-9330-first');
    const second = await accountLinkToken(actor, '9330', 'link-9330-second');
    const stored = [
      { checks: { ...googleChecks, state: 'first' }, intent: { kind: 'link', token: first } },
      { checks: { ...googleChecks, state: 'second' }, intent: { kind: 'link', token: second } },
    ];
    const { event: secondEvent, values } = callback(undefined, 'code=code&state=second', 'google', stored);
    asViewer(secondEvent, actor);
    state.verifyGoogle.mockResolvedValue({ identity: { provider: 'google', subject: 'g-9330' }, hints: {} });

    expect((await GET(secondEvent)).headers.get('location')).toBe('https://exodus.test/console/account?linked=google');
    expect(values.has('state.first')).toBe(true);

    const firstEvent = {
      ...secondEvent,
      url: new URL('https://exodus.test/auth/google/callback?code=code&state=first'),
    };
    expect((await GET(firstEvent)).headers.get('location')).toBe(
      'https://exodus.test/console/account?error=identity_taken',
    );

    state.verifyGoogle.mockClear();
    expect((await GET(firstEvent)).headers.get('location')).toBe('https://exodus.test/console/account?error=expired');
    expect(state.verifyGoogle).not.toHaveBeenCalled();
  });
});

const telegramChecks = { state: 'state', codeVerifier: 'verifier', nonce: 'nonce' };

function postCallback(
  body: Record<string, string> | string,
  intent: object = { kind: 'sign_in', next: '/console' },
  viewer?: { userId: string; authSessionId: string },
  provider: IdentityProvider = 'telegram',
) {
  const { event, values } = callback(undefined, '', provider, [{ checks: telegramChecks, intent }]);
  const url = new URL(`https://exodus.test/auth/${provider}/callback`);
  const request =
    typeof body === 'string'
      ? new Request(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } })
      : new Request(url, { method: 'POST', body: new URLSearchParams(body) });
  Object.assign(event, { url, request });
  asViewer(event, viewer);
  return { event, values };
}

describe('POST', () => {
  it('answers 405 for a provider without ID token verification, leaving its round trip in progress', async () => {
    const { event, values } = postCallback({ state: 'state', id_token: 'token' }, undefined, undefined, 'github');
    const stored = values.get('state.state');

    const response = await POST(event);

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    expect(values.get('state.state')).toBe(stored);
    expect(state.verifyCallback).not.toHaveBeenCalled();
  });

  it('signs a known identity in with the posted ID token and the stored checks', async () => {
    const user = await createUser(database.db, {
      username: 'returning-telegram',
      name: 'Returning Telegram',
      aboutMe: '',
      identity: { provider: 'telegram', subject: 'tg-1', displayName: null },
    });
    state.verifyIdToken.mockResolvedValue({ identity: { provider: 'telegram', subject: 'tg-1' }, hints: {} });
    const { event, values } = postCallback({ state: 'state', id_token: 'token' });

    const response = await POST(event);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://exodus.test/console');
    expect(state.verifyIdToken).toHaveBeenCalledWith({ idToken: 'token', checks: telegramChecks });
    const session = await validateSession({ db: database.db, clock: { now } }, { token: values.get('auth_session')! });
    expect(session?.session.userId).toBe(user.id);
    expect(values.has('state.state')).toBe(false);
  });

  it.each([
    ['a state no round trip has', { state: 'forged', id_token: 'token' }],
    ['no state', { id_token: 'token' }],
    ['a body that is not a form', '{"state":"state","id_token":"token"}'],
  ])('returns a post with %s to the sign-in page as expired', async (_name, body) => {
    const { event, values } = postCallback(body);
    const stored = values.get('state.state');

    const response = await POST(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/auth?error=expired');
    expect(state.verifyIdToken).not.toHaveBeenCalled();
    expect(values.get('state.state')).toBe(stored);
  });

  it('returns a post without an ID token to the sign-in page as cancelled, ending the round trip', async () => {
    const { event, values } = postCallback({ state: 'state' });

    const response = await POST(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/auth?error=cancelled&next=%2Fconsole');
    expect(state.verifyIdToken).not.toHaveBeenCalled();
    expect(values.has('state.state')).toBe(false);
  });

  it('rejects a link post without an auth session as UNAUTHORIZED, verifying nothing', async () => {
    const { event } = postCallback({ state: 'state', id_token: 'token' }, { kind: 'link', token: 'link.secret' });

    await expect(POST(event)).rejects.toMatchObject({ status: 401 });
    expect(state.verifyIdToken).not.toHaveBeenCalled();
  });

  it("links the identity the posted ID token verifies with the intent's grant", async () => {
    const actor = await viewer('9400');
    const token = await accountLinkToken(actor, '9400', 'link-9400', 'telegram');
    state.verifyIdToken.mockResolvedValue({
      identity: { provider: 'telegram', subject: 'tg-9400' },
      displayName: 'tg_9400',
      hints: {},
    });
    const { event } = postCallback({ state: 'state', id_token: 'token' }, { kind: 'link', token }, actor);

    const response = await POST(event);

    expect(response.headers.get('location')).toBe('https://exodus.test/console/account?linked=telegram');
    expect(await findUserIdentity(database.db, { provider: 'telegram', subject: 'tg-9400' })).toMatchObject({
      userId: actor.userId,
      displayName: 'tg_9400',
    });
  });

  it('propagates a verification failure without setting session cookies', async () => {
    const failure = new Error('invalid token');
    state.verifyIdToken.mockRejectedValue(failure);
    const { event, values } = postCallback({ state: 'state', id_token: 'token' });

    await expect(POST(event)).rejects.toBe(failure);
    expect(values.has('auth_session')).toBe(false);
    expect(values.has('pre_auth_session')).toBe(false);
  });
});
