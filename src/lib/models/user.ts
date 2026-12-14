import { z } from 'zod';
import { hasPermission, type Role, type Permission } from './role';

export interface User extends UserSummary {
  aboutMe: string;
  verifyCode: string;
}

export const identityProviderSchema = z.enum(['github', 'google', 'telegram']);

export type IdentityProvider = z.infer<typeof identityProviderSchema>;

/**
 * A sign-in method belonging to one user.
 *
 * - `subject`: provider-scoped user ID as text (decimal account ID for GitHub; ID token `sub` for Google and Telegram).
 * - `displayName`: latest name returned by the provider on add, sign-in, or re-auth; stays `null` until returned and is preserved if a later sign-in omits it.
 */
export interface UserIdentity {
  provider: IdentityProvider;
  subject: string;
  userId: string;
  displayName: string | null;
}

export interface LoggedInUser extends User {
  roles: Role[];
}

/**
 * Returns false for `null`; otherwise reports whether any of the user's roles grants `permission`. Like
 * `hasPermission`, it throws on an unknown runtime role.
 */
export function userHasPermission(user: LoggedInUser | null, permission: Permission): boolean {
  return user ? hasPermission(user.roles, permission) : false;
}

/**
 * The public identity shown for article and comment authors, navigation, and invitation relationships. `User` adds the
 * profile text and verification code; sign-in identities are `UserIdentity` records.
 */
export interface UserSummary {
  id: string;
  username: string;
  name: string;
}
