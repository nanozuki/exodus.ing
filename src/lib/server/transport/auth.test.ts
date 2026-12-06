import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies, RequestEvent } from '@sveltejs/kit';

const mocks = vi.hoisted(() => ({ validateSession: vi.fn(), findUser: vi.fn(), roles: vi.fn() }));

vi.mock('#lib/server/registry.js', () => ({ db: {} }));

vi.mock('#lib/server/use-cases/session.js', () => ({ validateSession: mocks.validateSession }));

vi.mock('#lib/server/repositories/user.js', () => ({ findUserById: mocks.findUser }));

vi.mock('#lib/server/repositories/role.js', () => ({ getRolesOfUser: mocks.roles }));

import {
  attachLocals,
  deleteSessionCookie,
  readSessionCookie,
  sanitizeNext,
  setSignInState,
  setSessionCookie,
  takeSignInState,
} from './auth';

const cookies = { get: vi.fn(), set: vi.fn(), delete: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
});

it.each([
  [undefined, 'https://app.test/'],
  ['', 'https://app.test/'],
  ['/console', 'https://app.test/console'],
  ['/a/A25?tab=comments#reply', 'https://app.test/a/A25?tab=comments#reply'],
  ['/a/..//evil.example', 'https://app.test/a/..//evil.example'],
  ['//evil.example', 'https://app.test//evil.example'],
  ['/\\evil.example', 'https://app.test/\\evil.example'],
  ['@evil.example', 'https://app.test/'],
  ['.evil.example', 'https://app.test/'],
  ['https://evil.example', 'https://app.test/'],
  ['javascript:alert(1)', 'https://app.test/'],
])('turns next %j into %j', (next, expected) => {
  expect(sanitizeNext(next, 'https://app.test/')).toBe(expected);
});

it.each(['/a/..//evil.example', '//evil.example', '/\\evil.example', '@evil.example', '.evil.example'])(
  'keeps next %j on the app host',
  (next) => {
    expect(new URL(sanitizeNext(next, 'https://app.test')).host).toBe('app.test');
  },
);

it('attaches anonymous locals and enforces authentication for missing sessions', async () => {
  const locals = {};
  const event = Object.defineProperty({ cookies }, 'locals', { value: locals }) as unknown as RequestEvent;
  await attachLocals(event);
  expect(event.locals).toBe(locals);
  expect(event.locals.loggedInUser).toBeNull();
  expect(event.locals.authSessionId).toBeNull();
  expect(() => event.locals.requireLoggedInUser('test')).toThrow();
  expect(mocks.validateSession).not.toHaveBeenCalled();
});

it('refreshes the cookie with the same token on renewal and loads current identity and roles', async () => {
  cookies.get.mockReturnValue('session.secret');
  const session = { id: 'session', userId: 'user', secretHash: 'hash', expiresAt: new Date('2026-05-01') };
  mocks.validateSession.mockResolvedValue({ session, refresh: true });
  mocks.findUser.mockResolvedValue({ id: 'user', name: 'Current' });
  mocks.roles.mockResolvedValue([]);
  const event = { cookies, locals: {} } as unknown as RequestEvent;
  await attachLocals(event);
  expect(event.locals.loggedInUser).toEqual({ id: 'user', name: 'Current', roles: [] });
  expect(event.locals.authSessionId).toBe('session');
  expect(mocks.validateSession).toHaveBeenCalledWith(expect.anything(), { token: 'session.secret' });
  expect(cookies.set).toHaveBeenCalledTimes(1);
  expect(cookies.set).toHaveBeenCalledWith(
    'auth_session',
    'session.secret',
    expect.objectContaining({ expires: session.expiresAt }),
  );
});

describe('attachLocals', () => {
  it('attaches no user and no auth session ID for a session whose user no longer exists', async () => {
    cookies.get.mockReturnValue('session.secret');
    const session = { id: 'session', userId: 'gone', secretHash: 'hash', expiresAt: new Date('2026-05-01') };
    mocks.validateSession.mockResolvedValue({ session, refresh: false });
    mocks.findUser.mockResolvedValue(null);
    mocks.roles.mockResolvedValue([]);
    const event = { cookies, locals: {} } as unknown as RequestEvent;
    await attachLocals(event);
    expect(event.locals.loggedInUser).toBeNull();
    expect(event.locals.authSessionId).toBeNull();
  });
});

// A cookie jar that keeps values by name, so reads observe earlier writes and deletions.
function jar() {
  const values = new Map<string, string>();
  return {
    get: vi.fn((name: string) => values.get(name)),
    set: vi.fn((name: string, value: string) => void values.set(name, value)),
    delete: vi.fn((name: string) => void values.delete(name)),
  } as unknown as Cookies & { set: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
}

describe('setSessionCookie', () => {
  it.each([
    ['auth', 'auth_session'],
    ['pre_auth', 'pre_auth_session'],
  ] as const)('writes the %s token to an HTTP-only, lax cookie %s at / with the supplied expiry', (kind, name) => {
    const cookieJar = jar();
    const expiresAt = new Date('2026-05-01T00:10:00Z');
    setSessionCookie(cookieJar, kind, { token: 'id.secret', expiresAt });
    expect(cookieJar.set).toHaveBeenCalledWith(
      name,
      'id.secret',
      expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'lax', expires: expiresAt }),
    );
  });
});

// Covers: readSessionCookie, deleteSessionCookie
it.each([
  ['auth', 'pre_auth'],
  ['pre_auth', 'auth'],
] as const)('reads back the %s token until its cookie is deleted, leaving the %s cookie', (kind, other) => {
  const cookieJar = jar();
  const expiresAt = new Date('2026-05-01');
  expect(readSessionCookie(cookieJar, kind)).toBeUndefined();
  setSessionCookie(cookieJar, kind, { token: 'kind.secret', expiresAt });
  setSessionCookie(cookieJar, other, { token: 'other.secret', expiresAt });
  expect(readSessionCookie(cookieJar, kind)).toBe('kind.secret');
  deleteSessionCookie(cookieJar, kind);
  expect(readSessionCookie(cookieJar, kind)).toBeUndefined();
  expect(readSessionCookie(cookieJar, other)).toBe('other.secret');
  expect(cookieJar.delete).toHaveBeenCalledWith(`${kind}_session`, { path: '/' });
});

const badRequest = expect.objectContaining({
  status: 400,
  body: expect.objectContaining({ detail: expect.objectContaining({ tag: 'BAD_REQUEST' }) }),
});

const checks = { state: 'state', codeVerifier: 'verifier' };
const authState = { checks, intent: { kind: 'sign_in', next: '/console' } } as const;
const googleState = {
  checks: { state: 'g-state', codeVerifier: 'g-verifier', nonce: 'g-nonce' },
  intent: { kind: 'sign_in', next: '/console' },
} as const;

describe('setSignInState', () => {
  it.each([
    ['github', 'github_oauth_state'],
    ['google', 'google_oauth_state'],
  ] as const)(
    'writes the %s state to an HTTP-only, lax cookie %s at / that expires after ten minutes',
    (provider, name) => {
      const cookieJar = jar();
      setSignInState(cookieJar, provider, authState);
      expect(cookieJar.set).toHaveBeenCalledWith(
        name,
        expect.any(String),
        expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'lax', maxAge: 600 }),
      );
    },
  );
});

// Covers: setSignInState, takeSignInState
it.each([
  ['github', authState],
  ['github', { checks, intent: { kind: 'sign_in' } }],
  ['google', googleState],
  ['telegram', { checks, intent: { kind: 'reauth', target: 'google' } }],
  ['google', { checks, intent: { kind: 'link', token: 'link.secret' } }],
] as const)('takes back the stored %s state %j once', (provider, state) => {
  const cookieJar = jar();
  setSignInState(cookieJar, provider, state);
  expect(takeSignInState(cookieJar, provider, state.checks.state)).toEqual(state);
  expect(cookieJar.delete).toHaveBeenCalledWith(`${provider}_oauth_state`, { path: '/' });
  expect(() => takeSignInState(cookieJar, provider, state.checks.state)).toThrow(badRequest);
});

// Covers: setSignInState, takeSignInState
it("keeps one provider's state when another provider's state is taken", () => {
  const cookieJar = jar();
  setSignInState(cookieJar, 'github', authState);
  setSignInState(cookieJar, 'google', googleState);
  expect(takeSignInState(cookieJar, 'google', 'g-state')).toEqual(googleState);
  expect(takeSignInState(cookieJar, 'github', 'state')).toEqual(authState);
});

describe('takeSignInState', () => {
  it('throws BAD_REQUEST when only another provider has a stored state', () => {
    const cookieJar = jar();
    setSignInState(cookieJar, 'github', authState);
    expect(() => takeSignInState(cookieJar, 'google', 'state')).toThrow(badRequest);
    expect(cookieJar.get('github_oauth_state')).toBeDefined();
  });

  it.each([
    ['a missing state', null],
    ['an empty state', ''],
    ['a state other than the stored one', 'forged'],
  ])('throws BAD_REQUEST for %s and keeps the stored state for its own callback', (_name, state) => {
    const cookieJar = jar();
    setSignInState(cookieJar, 'google', googleState);
    expect(() => takeSignInState(cookieJar, 'google', state)).toThrow(badRequest);
    expect(cookieJar.delete).not.toHaveBeenCalled();
    expect(takeSignInState(cookieJar, 'google', 'g-state')).toEqual(googleState);
  });

  it.each([
    ['malformed JSON', '{'],
    ['a cookie written before PKCE', JSON.stringify({ state: 'state', next: '/console' })],
    ['a cookie written before intents', JSON.stringify({ checks, next: '/console' })],
    ['an unknown intent', JSON.stringify({ checks, intent: { kind: 'sudo' } })],
    ['a reauth intent without a target', JSON.stringify({ checks, intent: { kind: 'reauth' } })],
    ['a reauth intent with an unknown target', JSON.stringify({ checks, intent: { kind: 'reauth', target: 'x' } })],
    ['a link intent without a token', JSON.stringify({ checks, intent: { kind: 'link' } })],
    ['checks without a code verifier', JSON.stringify({ checks: { state: 'state' } })],
    ['checks with an empty code verifier', JSON.stringify({ checks: { state: 'state', codeVerifier: '' } })],
    ['checks with an empty nonce', JSON.stringify({ checks: { state: 'state', codeVerifier: 'v', nonce: '' } })],
  ])('throws BAD_REQUEST for %s and keeps the cookie', (_name, value) => {
    const cookieJar = jar();
    cookieJar.set('google_oauth_state', value, { path: '/' });
    expect(() => takeSignInState(cookieJar, 'google', 'state')).toThrow(badRequest);
    expect(cookieJar.get('google_oauth_state')).toBe(value);
  });
});
