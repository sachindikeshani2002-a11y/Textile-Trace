import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

export const MEMBERSHIP_ROLES = [
  'manufacturer', 'supplier', 'certifier', 'retailer', 'organization_admin',
] as const;
export const MEMBERSHIP_STATUSES = ['active', 'pending', 'revoked'] as const;

export const membershipSchema = new Schema({
  // ObjectId schema types reject malformed references during validation.
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  organisationId: { type: Schema.Types.ObjectId, ref: 'Organisation', required: true },
  role: { type: String, enum: MEMBERSHIP_ROLES, required: true },
  status: { type: String, enum: MEMBERSHIP_STATUSES, required: true, default: 'pending' },
}, { timestamps: true });

// Keep the same membership when changing role or reactivating a revoked member.
membershipSchema.index({ userId: 1, organisationId: 1 }, { unique: true });
membershipSchema.index({ organisationId: 1, status: 1 });

export type MembershipRecord = InferSchemaType<typeof membershipSchema>;
export const Membership = model('Membership', membershipSchema);
