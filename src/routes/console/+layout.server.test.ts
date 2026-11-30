import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerLoadEvent } from '@sveltejs/kit';

const mocks = vi.hoisted(() => ({ loadLayoutData: vi.fn() }));

vi.mock('./layout.remote', () => ({ loadLayoutData: mocks.loadLayoutData }));

import { load } from './+layout.server';

function event(pathname: string, loggedInUser: unknown) {
  return { locals: { loggedInUser }, url: new URL(`https://app.test${pathname}`) } as unknown as Parameters<
    typeof load
  >[0] &
    ServerLoadEvent;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('load', () => {
  it('redirects an anonymous visitor to sign in, returning to the console path', async () => {
    await expect(load(event('/console/profile', null))).rejects.toMatchObject({
      status: 302,
      location: '/auth?next=%2Fconsole%2Fprofile',
    });
    expect(mocks.loadLayoutData).not.toHaveBeenCalled();
  });

  it("passes a viewer's console path to loadLayoutData, whose redirect propagates", async () => {
    const redirect = { status: 302, location: '/console/profile' };
    mocks.loadLayoutData.mockRejectedValue(redirect);
    await expect(load(event('/console', { id: 'user' }))).rejects.toBe(redirect);
    expect(mocks.loadLayoutData).toHaveBeenCalledWith({ pathname: '/console' });
  });

  it('returns no data for a console path the viewer may visit', async () => {
    mocks.loadLayoutData.mockResolvedValue({ user: {}, routes: [] });
    await expect(load(event('/console/profile', { id: 'user' }))).resolves.toBeUndefined();
  });
});
