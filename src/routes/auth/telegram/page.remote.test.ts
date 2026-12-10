import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ handoff: vi.fn() }));

// The query mock runs the real input schema before the handler, as SvelteKit does at the remote boundary.
vi.mock('$app/server', () => ({
  query: (schema: { parse(input: unknown): unknown }, handler: (input: unknown) => unknown) =>
    Object.assign(async (input: unknown) => handler(schema.parse(input)), { __: { type: 'query' } }),
}));

vi.mock('#lib/server/registry.js', () => ({ signInProviders: { telegram: { handoff: mocks.handoff } } }));

import { loadPageData } from './page.remote';

type Load = (input: object) => Promise<unknown>;
const load = loadPageData as unknown as Load;

const challenge = 'c'.repeat(43);
const input = { state: 'state-1_x', codeChallenge: challenge, nonce: 'nonce-1_x' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.handoff.mockReturnValue({
    authorizationUrl: new URL('https://oauth.telegram.org/auth?state=state-1_x'),
    clientId: '123456789',
  });
});

describe('loadPageData', () => {
  it("returns the adapter's authorization URL and client ID with the validated state and nonce", async () => {
    expect(await load(input)).toEqual({
      authorizationUrl: 'https://oauth.telegram.org/auth?state=state-1_x',
      clientId: '123456789',
      state: 'state-1_x',
      nonce: 'nonce-1_x',
    });
    expect(mocks.handoff).toHaveBeenCalledWith({ state: 'state-1_x', codeChallenge: challenge });
  });

  it('ignores a client ID or redirect URI in the input', async () => {
    await load({ ...input, clientId: 'other-bot', redirectUri: 'https://evil.example/' });
    expect(mocks.handoff).toHaveBeenCalledWith({ state: 'state-1_x', codeChallenge: challenge });
  });

  it.each([
    ['an empty state', { state: '' }],
    ['a state with other characters', { state: 'a&redirect_uri=x' }],
    ['a state over 128 characters', { state: 's'.repeat(129) }],
    ['a challenge of another length', { codeChallenge: 'c'.repeat(42) }],
    ['an empty nonce', { nonce: '' }],
    ['a nonce with other characters', { nonce: 'n n' }],
  ])('rejects %s without building a URL', async (_name, override) => {
    await expect(load({ ...input, ...override })).rejects.toThrow();
    expect(mocks.handoff).not.toHaveBeenCalled();
  });
});
