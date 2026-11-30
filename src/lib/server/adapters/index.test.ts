import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdapterSet } from './index';
import { GitHubSignIn } from './github_auth';
import { GoogleSignIn } from './google_auth';
import type { Config } from '#lib/server/config.js';

const config = {
  githubClientId: 'id',
  githubClientSecret: 'secret',
  googleClientId: 'google-id',
  googleClientSecret: 'google-secret',
  appUrl: 'https://app.test',
} as Config;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createAdapterSet', () => {
  it('keys a sign-in provider by each identity provider without making a network request', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { signIn } = createAdapterSet(config);
    expect(Object.keys(signIn).sort()).toEqual(['github', 'google']);
    expect(signIn.github).toBeInstanceOf(GitHubSignIn);
    expect(signIn.google).toBeInstanceOf(GoogleSignIn);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('constructs fresh providers on each call', () => {
    expect(createAdapterSet(config).signIn.google).not.toBe(createAdapterSet(config).signIn.google);
  });
});
