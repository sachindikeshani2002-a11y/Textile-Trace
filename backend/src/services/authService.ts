import bcrypt from 'bcryptjs';
import type { HydratedDocument, Types } from 'mongoose';
import { User } from '../models/User.js';
import type { UserRecord } from '../models/User.js';
import { Membership } from '../models/Membership.js';
import { Organisation } from '../models/Organisation.js';
import type { OrganisationRecord } from '../models/Organisation.js';
import { AuthError, invalidCredentials, invalidSession } from './authError.js';

export const BCRYPT_COST = 12;
// Hash of a discarded random value, used to perform bcrypt work for unknown emails.
const DUMMY_HASH = '$2b$12$sNcj2EzA0Atad0jbW6LzleUpSNbdQvytruQQF8HhmRlIKHdu8a1Tm';
export type AuthUser = HydratedDocument<UserRecord & { tokenVersion: number }>;

export function safeUser(user: HydratedDocument<UserRecord>) {
  // Explicit allowlist remains safe even if internal queries select secrets later.
  return {
    id: user._id.toString(), fullName: user.fullName, email: user.email,
    status: user.status, emailVerified: user.emailVerified, platformRole: user.platformRole,
    createdAt: user.createdAt, updatedAt: user.updatedAt,
  };
}

export async function currentProfile(user: HydratedDocument<UserRecord>) {
  type ActiveOrganisation = Pick<OrganisationRecord, 'name' | 'type' | 'status'> & { _id: Types.ObjectId };
  const memberships = await Membership.find({ userId: user._id, status: 'active' })
    .populate<{ organisationId: ActiveOrganisation | null }>({
      path: 'organisationId', model: Organisation, match: { status: 'active' }, select: 'name type status',
    });
  return {
    ...safeUser(user),
    memberships: memberships.flatMap(membership => membership.organisationId ? [{
      id: membership._id.toString(), organisationId: membership.organisationId._id.toString(),
      organisationName: membership.organisationId.name, organisationType: membership.organisationId.type,
      role: membership.role, status: membership.status,
    }] : []),
  };
}

export async function registerUser(input: { fullName: string; email: string; password: string }) {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  try {
    const user = await User.create({
      fullName: input.fullName, email: input.email, passwordHash,
      platformRole: 'user', status: 'pending', emailVerified: false, tokenVersion: 0,
    });
    return { ...safeUser(user), memberships: [] };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      throw new AuthError(409, 'Registration could not be completed with those details.');
    }
    throw error;
  }
}

export async function authenticateCredentials(email: string, password: string): Promise<AuthUser> {
  const user = await User.findOne({ email })
    .select<UserRecord & { passwordHash: string; tokenVersion: number }>('+passwordHash +tokenVersion');
  const usableHash = user?.passwordHash && /^\$2[aby]\$/.test(user.passwordHash);
  const matches = await bcrypt.compare(password, usableHash ? user.passwordHash : DUMMY_HASH);
  if (!user || !usableHash || !matches || user.status !== 'active' ||
      !Number.isSafeInteger(user.tokenVersion) || user.tokenVersion < 0) {
    throw invalidCredentials();
  }
  return user;
}

export async function invalidateAllSessions(user: AuthUser) {
  if (!Number.isSafeInteger(user.tokenVersion) || user.tokenVersion < 0 ||
      user.tokenVersion >= Number.MAX_SAFE_INTEGER) throw invalidSession();
  const result = await User.updateOne({
    _id: user._id, status: 'active',
    // Hydrated legacy records default to zero; $inc initializes the absent field.
    ...(user.tokenVersion === 0
      ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
      : { tokenVersion: user.tokenVersion }),
  }, { $inc: { tokenVersion: 1 } }, { runValidators: true });
  if (result.modifiedCount !== 1) throw invalidSession();
}
