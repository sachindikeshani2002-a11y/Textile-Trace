import { User } from '../models/User.js';
import type { UserRecord } from '../models/User.js';
import { Membership, MEMBERSHIP_ROLES, MEMBERSHIP_STATUSES } from '../models/Membership.js';
import { AuthError } from './authError.js';
import { forbidden, objectIdInput } from '../middleware/authorize.js';

// Trusted callers must authorize platform.users.activate first. CAS prevents
// activation from overwriting a concurrent suspension or privilege change.
export async function activatePendingUser(targetId: unknown) {
  const id = objectIdInput(targetId);
  const user = await User.findById(id).select<UserRecord & { tokenVersion: number }>('+tokenVersion');
  if (!user || user.status !== 'pending' || user.platformRole !== 'user' ||
      !Number.isSafeInteger(user.tokenVersion) || user.tokenVersion < 0 ||
      user.tokenVersion >= Number.MAX_SAFE_INTEGER) throw forbidden();
  const result = await User.updateOne({
    _id: id, status: 'pending', platformRole: 'user',
    ...(user.tokenVersion === 0
      ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
      : { tokenVersion: user.tokenVersion }),
  }, { $set: { status: 'active' }, $inc: { tokenVersion: 1 } }, { runValidators: true });
  if (result.modifiedCount !== 1) throw forbidden();
}

export function validateMembershipChange(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'Provide role and/or status only.');
  const input = body as Record<string, unknown>;
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => key !== 'role' && key !== 'status') ||
      ('role' in input && !(MEMBERSHIP_ROLES as readonly unknown[]).includes(input.role)) ||
      ('status' in input && !(MEMBERSHIP_STATUSES as readonly unknown[]).includes(input.status))) {
    throw new AuthError(400, 'Provide a valid membership role and/or status only.');
  }
  if (input.role === 'organization_admin') throw forbidden();
  return input as { role?: typeof MEMBERSHIP_ROLES[number]; status?: typeof MEMBERSHIP_STATUSES[number] };
}

export async function changeOrdinaryMembership(
  actorId: string, organisationId: string, membershipId: unknown, body: unknown,
) {
  const id = objectIdInput(membershipId);
  const changes = validateMembershipChange(body);
  const target = await Membership.findOne({ _id: id, organisationId });
  if (!target || target.userId.toString() === actorId || target.role === 'organization_admin') throw forbidden();
  // Include the original state and tenant in the write so a concurrent promotion
  // or move cannot make this update overwrite an administrator or another tenant.
  const result = await Membership.updateOne({
    _id: target._id, organisationId, userId: target.userId, role: target.role, status: target.status,
  }, { $set: changes }, { runValidators: true });
  if (result.matchedCount !== 1) throw forbidden();
}
