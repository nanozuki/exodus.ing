import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies, RequestEvent } from '@sveltejs/kit';

const mocks = vi.hoisted(() => ({
  appUrl: vi.fn<() => string>(),
  validateSession: vi.fn(),
  findUser: vi.fn(),
  roles: vi.fn(),
}));

vi.mock('#lib/server/config.js', () => ({
  config: {
    get appUrl() {
      return mocks.appUrl();
    },
  },
}));

vi.mock('#lib/server/registry.js', () => ({ db: {} }));

vi.mock('#lib/server/use-cases/session.js', () => ({ validateSession: mocks.validateSession }));

vi.mock('#lib/server/repositories/user.js', () => ({ findUserById: mocks.findUser }));

vi.mock('#lib/server/repositories/role.js', () => ({ getRolesOfUser: mocks.roles }));

import {
  attachLocals,
  deleteSessionCookie,
  readSessionCookie,
  redirectToNext,
  sanitizeNext,
  setSignInState,
  setSessionCookie,
  takeSignInState,
} from './auth';

const cookies = { get: vi.fn(), set: vi.fn(), delete: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.appUrl.mockReturnValue('https://app.test/');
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
  expect(sanitizeNext(next)).toBe(expected);
});

it.each(['/a/..//evil.example', '//evil.example', '/\\evil.example', '@evil.example', '.evil.example'])(
  'keeps next %j on the app host',
  (next) => {
    mocks.appUrl.mockReturnValue('https://app.test');
    expect(new URL(sanitizeNext(next)).host).toBe('app.test');
  },
);

describe('with a sibling app on a subdomain', () => {
  it.each([
    ['https://ema.app.test', 'https://ema.app.test/'],
    ['https://ema.app.test/2026/votes?tab=anime#top', 'https://ema.app.test/2026/votes?tab=anime#top'],
    ['https://a.b.app.test/x', 'https://a.b.app.test/x'],
    ['https://ema.app.test:8443/2026', 'https://ema.app.test:8443/2026'],
    ['https://app.test/console', 'https://app.test/console'],
    ['/console', 'https://app.test/console'],
    ['http://ema.app.test/2026', 'https://app.test/'],
    ['https://ema.app.test.evil.example/', 'https://app.test/'],
    ['https://evilapp.test/', 'https://app.test/'],
    ['https://evil.example/?https://ema.app.test', 'https://app.test/'],
    ['https://ema.app.test@evil.example/', 'https://app.test/'],
    ['//ema.app.test/2026', 'https://app.test//ema.app.test/2026'],
    ['ema.app.test/2026', 'https://app.test/'],
  ])('turns next %j into %j', (next, expected) => {
    expect(sanitizeNext(next)).toBe(expected);
  });

  it.each([
    ['/console', 'https://app.test/console'],
    ['https://ema.app.test/2026', 'https://ema.app.test/2026'],
    ['https://evil.example', 'https://app.test/'],
  ])('redirectToNext sends next %j to %j with 303', (next, location) => {
    expect(() => redirectToNext(next)).toThrow(expect.objectContaining({ status: 303, location }));
  });
});

describe.each(['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173'])('with APP_URL %s', (appUrl) => {
  const { protocol, hostname, origin } = new URL(appUrl);

  beforeEach(() => {
    mocks.appUrl.mockReturnValue(appUrl);
  });

  it('keeps a next on another port of that host and nothing else', () => {
    expect(sanitizeNext(`${protocol}//${hostname}:5174/2026`)).toBe(`${protocol}//${hostname}:5174/2026`);
    expect(sanitizeNext(`https://${hostname}:5174/2026`)).toBe(`${origin}/`);
    expect(sanitizeNext(`http://ema.${hostname}:5174/2026`)).toBe(`${origin}/`);
    expect(sanitizeNext('http://evil.example/')).toBe(`${origin}/`);
  });

  it('keeps the auth cookie host-only', () => {
    const cookieJar = jar();
    setSessionCookie(cookieJar, 'auth', { token: 'id.secret', expiresAt: new Date('2026-05-01') });
    deleteSessionCookie(cookieJar, 'auth');
    expect(cookieJar.set.mock.calls[0][2]).not.toHaveProperty('domain');
    expect(cookieJar.delete.mock.calls).toEqual([['auth_session', { path: '/' }]]);
  });
});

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

// Reads the way SvelteKit's `cookies` does: it keeps one write per name and domain, in insertion order, and `get`
// returns the earliest write for the name, `undefined` when that write is a deletion.
function jar() {
  type Options = { domain?: string };
  const written = new Map<string, { name: string; value: string | undefined }>();
  const write = (name: string, value: string | undefined, options?: Options) =>
    void written.set(`${options?.domain ?? ''}?${name}`, { name, value });
  return {
    get: vi.fn((name: string) => [...written.values()].find((cookie) => cookie.name === name)?.value),
    set: vi.fn((name: string, value: string, options?: Options) => write(name, value, options)),
    delete: vi.fn((name: string, options?: Options) => write(name, undefined, options)),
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

describe('on a domain shared with sibling apps', () => {
  const expiresAt = new Date('2026-05-01T00:10:00Z');

  it('writes the auth token with that domain, deletes the host-only cookie, and still reads the token back', () => {
    const cookieJar = jar();
    setSessionCookie(cookieJar, 'auth', { token: 'id.secret', expiresAt });
    expect(cookieJar.delete).toHaveBeenCalledWith('auth_session', { path: '/' });
    expect(cookieJar.set).toHaveBeenCalledWith(
      'auth_session',
      'id.secret',
      expect.objectContaining({ path: '/', domain: 'app.test', httpOnly: true, sameSite: 'lax', expires: expiresAt }),
    );
    expect(readSessionCookie(cookieJar, 'auth')).toBe('id.secret');
  });

  it('deletes the auth cookie in both its host-only and its domain form', () => {
    const cookieJar = jar();
    deleteSessionCookie(cookieJar, 'auth');
    expect(cookieJar.delete.mock.calls).toEqual([
      ['auth_session', { path: '/' }],
      ['auth_session', { path: '/', domain: 'app.test' }],
    ]);
  });

  it('keeps the pre-auth cookie host-only', () => {
    const cookieJar = jar();
    setSessionCookie(cookieJar, 'pre_auth', { token: 'id.secret', expiresAt });
    deleteSessionCookie(cookieJar, 'pre_auth');
    expect(cookieJar.set.mock.calls[0][2]).not.toHaveProperty('domain');
    expect(cookieJar.delete.mock.calls).toEqual([['pre_auth_session', { path: '/' }]]);
  });
});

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

const checks = { state: 'state', codeVerifier: 'verifier' };
const authState = { checks, intent: { kind: 'sign_in', next: '/console' } } as const;
const googleState = {
  checks: { state: 'g-state', codeVerifier: 'g-verifier', nonce: 'g-nonce' },
  intent: { kind: 'sign_in', next: '/console' },
} as const;

describe('setSignInState', () => {
  it.each([
    ['github', authState, 'state.state'],
    ['google', googleState, 'state.g-state'],
  ] as const)(
    'writes the %s state to an HTTP-only, lax cookie named for its state at its callback that expires after ten minutes',
    (provider, state, name) => {
      const cookieJar = jar();
      setSignInState(cookieJar, provider, state);
      expect(cookieJar.set).toHaveBeenCalledWith(
        name,
        JSON.stringify(state),
        expect.objectContaining({ path: `/auth/${provider}/callback`, httpOnly: true, sameSite: 'lax', maxAge: 600 }),
      );
    },
  );
});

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
  expect(cookieJar.delete).toHaveBeenCalledWith(`state.${state.checks.state}`, { path: `/auth/${provider}/callback` });
  expect(takeSignInState(cookieJar, provider, state.checks.state)).toBeNull();
});

it('takes each of several round trips in progress, whatever their provider and order', () => {
  const cookieJar = jar();
  const second = { checks: { state: 'state-2', codeVerifier: 'verifier-2' }, intent: { kind: 'sign_in' } } as const;
  setSignInState(cookieJar, 'github', authState);
  setSignInState(cookieJar, 'google', googleState);
  setSignInState(cookieJar, 'github', second);
  expect(takeSignInState(cookieJar, 'github', 'state')).toEqual(authState);
  expect(takeSignInState(cookieJar, 'google', 'g-state')).toEqual(googleState);
  expect(takeSignInState(cookieJar, 'github', 'state-2')).toEqual(second);
});

describe('takeSignInState', () => {
  it.each([
    ['a missing state', null],
    ['an empty state', ''],
    ['a state no round trip has', 'forged'],
  ])('returns null for %s and leaves the stored state for its own callback', (_name, state) => {
    const cookieJar = jar();
    setSignInState(cookieJar, 'google', googleState);
    expect(takeSignInState(cookieJar, 'google', state)).toBeNull();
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
    [
      'checks for another state',
      JSON.stringify({ checks: { state: 'other', codeVerifier: 'v' }, intent: { kind: 'sign_in' } }),
    ],
  ])('returns null for %s and deletes the cookie', (_name, value) => {
    const cookieJar = jar();
    cookieJar.set('state.state', value, { path: '/auth/google/callback' });
    expect(takeSignInState(cookieJar, 'google', 'state')).toBeNull();
    expect(cookieJar.get('state.state')).toBeUndefined();
  });
});
