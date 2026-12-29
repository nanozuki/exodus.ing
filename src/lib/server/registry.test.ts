import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubSignIn } from '#lib/server/adapters/github_auth.js';
import { GoogleSignIn } from '#lib/server/adapters/google_auth.js';
import { TelegramSignIn } from '#lib/server/adapters/telegram_auth.js';
import { expectAny } from '#lib/testing/matchers.js';
import { buildServices, db, signInProviders } from './registry';

const mocks = vi.hoisted(() => ({
  database: {},
  getDatabase: vi.fn(),
  config: {
    appUrl: 'https://app.test',
    githubClientId: 'github-client',
    githubClientSecret: 'github-secret',
    googleClientId: 'google-client',
    googleClientSecret: 'google-secret',
    telegramClientId: '123456789',
    telegramClientSecret: 'telegram-secret',
  },
}));
vi.mock('#lib/server/db/index.js', () => ({ getDatabase: mocks.getDatabase }));
vi.mock('./config', () => ({ getConfig: () => mocks.config }));

beforeEach(() => mocks.getDatabase.mockReset().mockReturnValue(mocks.database));
afterEach(() => vi.unstubAllGlobals());

describe('buildServices', () => {
  it('initializes the database and all sign-in adapters without contacting the providers', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    buildServices();

    expect(db).toBe(mocks.database);
    expect(signInProviders).toEqual({
      github: expectAny(GitHubSignIn),
      google: expectAny(GoogleSignIn),
      telegram: expectAny(TelegramSignIn),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('replaces its service bindings when called again', () => {
    buildServices();
    const previous = signInProviders;
    const replacementDatabase = {};
    mocks.getDatabase.mockReturnValueOnce(replacementDatabase);
    buildServices();

    expect(db).toBe(replacementDatabase);
    expect(signInProviders.github).not.toBe(previous.github);
    expect(signInProviders.google).not.toBe(previous.google);
    expect(signInProviders.telegram).not.toBe(previous.telegram);
  });
});
