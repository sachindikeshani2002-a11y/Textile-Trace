import { User } from '../models/User.js';
import type { UserRecord } from '../models/User.js';
import { objectIdInput, forbidden } from '../middleware/authorize.js';

/** Local trusted-operator use only. Never expose this function through HTTP. */
export async function provisionAdministrator(targetId: unknown): Promise<'provisioned' | 'unchanged'> {
  const id = objectIdInput(targetId);
  const user = await User.findById(id).select<UserRecord & { tokenVersion: number }>('+tokenVersion');
  if (!user || (user.status !== 'pending' && user.status !== 'active')) throw forbidden();
  if (user.status === 'active' && user.platformRole === 'platform_admin') return 'unchanged';
  if (user.platformRole !== 'user' || !Number.isSafeInteger(user.tokenVersion) ||
      user.tokenVersion < 0 || user.tokenVersion >= Number.MAX_SAFE_INTEGER) throw forbidden();
  const result = await User.updateOne({
    _id: id, status: user.status, platformRole: 'user',
    ...(user.tokenVersion === 0
      ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
      : { tokenVersion: user.tokenVersion }),
  }, { $set: { status: 'active', platformRole: 'platform_admin' }, $inc: { tokenVersion: 1 } }, { runValidators: true });
  if (result.modifiedCount !== 1) throw forbidden();
  return 'provisioned';
}
