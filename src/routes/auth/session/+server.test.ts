import { describe, expect, it } from 'vitest';
import { Role } from '#lib/models/role.js';
import type { LoggedInUser } from '#lib/models/user.js';
import { GET } from './+server';

async function serve(loggedInUser: LoggedInUser | null): Promise<Response> {
  return GET({ locals: { loggedInUser } } as never);
}

describe('GET /auth/session', () => {
  it('returns only the public identity of the signed-in user and forbids caching', async () => {
    const response = await serve({
      id: 'u1',
      username: 'alice',
      name: 'Alice',
      aboutMe: 'private profile text',
      verifyCode: 'secret-code',
      roles: [Role.ArticleAuthor],
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(await response.json()).toEqual({ user: { id: 'u1', username: 'alice', name: 'Alice' } });
  });

  it('returns a null user for an anonymous request', async () => {
    const response = await serve(null);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ user: null });
  });
});
