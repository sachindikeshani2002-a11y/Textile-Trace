import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

export const RELATIONSHIP_STATUSES = ['pending', 'active', 'rejected', 'revoked'] as const;
const reference = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true, immutable: true });
export const supplierRelationshipSchema = new Schema({
  manufacturerOrganisationId: reference('Organisation'),
  supplierOrganisationId: reference('Organisation'),
  status: { type: String, enum: RELATIONSHIP_STATUSES, required: true, default: 'pending' },
  initiatedBy: reference('User'),
  decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedAt: Date,
  revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  revokedAt: Date,
}, { timestamps: true, strict: 'throw' });

supplierRelationshipSchema.pre('validate', function () {
  if (this.manufacturerOrganisationId?.equals(this.supplierOrganisationId)) {
    this.invalidate('supplierOrganisationId', 'Organisations must differ.');
  }
});
// Historical terminal records remain; only one open relationship per pair is allowed.
supplierRelationshipSchema.index({ manufacturerOrganisationId: 1, supplierOrganisationId: 1 }, {
  unique: true, partialFilterExpression: { status: { $in: ['pending', 'active'] } },
});
supplierRelationshipSchema.index({ manufacturerOrganisationId: 1, createdAt: -1, _id: -1 });
supplierRelationshipSchema.index({ supplierOrganisationId: 1, createdAt: -1, _id: -1 });
export type SupplierRelationshipRecord = InferSchemaType<typeof supplierRelationshipSchema>;
export const SupplierRelationship = model('SupplierRelationship', supplierRelationshipSchema);
