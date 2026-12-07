import { beforeEach, describe, expect, it, vi } from 'vitest';
import { throwError } from '#lib/errors.js';

const mocks = vi.hoisted(() => ({
  requireLoggedInUser: vi.fn(),
  getIdentitiesOfUser: vi.fn(),
  deleteUserIdentity: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('$app/server', () => ({
  form: (...args: unknown[]) => Object.assign(args.at(-1) as object, { __: { type: 'form' } }),
  // Each call runs the handler and exposes `refresh`, as a remote query's call result does.
  query: (...args: unknown[]) => {
    const handler = args.at(-1) as () => Promise<unknown>;
    const call = () => Object.assign(handler(), { refresh: mocks.refresh });
    return Object.assign(call, { __: { type: 'query' } });
  },
  getRequestEvent: () => ({ locals: { requireLoggedInUser: mocks.requireLoggedInUser } }),
}));

vi.mock('#lib/server/registry.js', () => ({ db: { name: 'registry' } }));

vi.mock('#lib/server/repositories/user.js', () => ({
  getIdentitiesOfUser: mocks.getIdentitiesOfUser,
  deleteUserIdentity: mocks.deleteUserIdentity,
}));

import { loadPageData, unlinkIdentity, type AccountPageData } from './page.remote';

const load = loadPageData as unknown as () => Promise<AccountPageData>;
const unlink = unlinkIdentity as unknown as (input: { provider: string; subject: string }) => Promise<void>;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireLoggedInUser.mockReturnValue({ id: 'viewer' });
});

describe('loadPageData', () => {
  it("lists every provider in display order with the viewer's subject and display name, or nulls when unlinked", async () => {
    mocks.getIdentitiesOfUser.mockResolvedValue([
      { provider: 'github', subject: '583231', userId: 'viewer', displayName: 'octo' },
      { provider: 'telegram', subject: '42', userId: 'viewer', displayName: null },
    ]);
    expect(await load()).toEqual({
      methods: [
        { provider: 'telegram', subject: '42', displayName: null },
        { provider: 'google', subject: null, displayName: null },
        { provider: 'github', subject: '583231', displayName: 'octo' },
      ],
    });
    expect(mocks.getIdentitiesOfUser).toHaveBeenCalledWith({ name: 'registry' }, 'viewer');
  });

  it('requires login', async () => {
    mocks.requireLoggedInUser.mockImplementation(() => throwError('UNAUTHORIZED', { operation: 'settings' }));
    await expect(load()).rejects.toMatchObject({ status: 401 });
    expect(mocks.getIdentitiesOfUser).not.toHaveBeenCalled();
  });
});

describe('unlinkIdentity', () => {
  it('removes the method and refreshes the page data', async () => {
    mocks.deleteUserIdentity.mockResolvedValue(true);
    mocks.getIdentitiesOfUser.mockResolvedValue([]);
    await expect(unlink({ provider: 'google', subject: 'g-1' })).resolves.toBeUndefined();
    expect(mocks.deleteUserIdentity).toHaveBeenCalledWith(
      { name: 'registry' },
      { userId: 'viewer', provider: 'google', subject: 'g-1' },
    );
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('returns to the account page with changed when nothing was removed', async () => {
    mocks.deleteUserIdentity.mockResolvedValue(false);
    await expect(unlink({ provider: 'github', subject: '1' })).rejects.toMatchObject({
      status: 303,
      location: '/console/account?error=changed',
    });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('requires login', async () => {
    mocks.requireLoggedInUser.mockImplementation(() => throwError('UNAUTHORIZED', { operation: 'unlink' }));
    await expect(unlink({ provider: 'github', subject: '1' })).rejects.toMatchObject({ status: 401 });
    expect(mocks.deleteUserIdentity).not.toHaveBeenCalled();
  });
});
