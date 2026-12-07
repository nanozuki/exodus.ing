import { z } from 'zod';
import { hasPermission, type Role, type Permission } from './role';

export interface User extends UserSummary {
  aboutMe: string;
  verifyCode: string;
}

/** Parses the sign-in provider stored with each user identity. */
export const identityProviderSchema = z.enum(['github', 'google', 'telegram']);

export type IdentityProvider = z.infer<typeof identityProviderSchema>;

/**
 * A sign-in method that belongs to one user. `subject` is the provider's user ID as text, unique within its provider;
 * for GitHub it is the numeric account ID in decimal, and for Google and Telegram the ID token's `sub`. `displayName`
 * is the latest `VerifiedIdentity.displayName` the provider returned when the identity was added or its owner signed in
 * or re-authenticated with it; a sign-in that returns none keeps the stored value. It is null until a name is
 * returned.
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
