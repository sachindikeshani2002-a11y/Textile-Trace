import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';
import { auditFields, reference } from './Evidence.js';

const certificationSchema = new Schema({
  productId: reference('Product'),
  manufacturerOrganisationId: reference('Organisation'),
  issuerOrganisationId: reference('Organisation'),
  submittedBy: reference('User'),
  standard: { type: String, required: true, immutable: true, maxlength: 120 },
  certificateIdentifier: { type: String, required: true, immutable: true, maxlength: 120 },
  evidenceIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Evidence' }], required: true, immutable: true,
    validate: (ids: unknown[]) => ids.length >= 1 && ids.length <= 20 && new Set(ids.map(String)).size === ids.length },
  issueDate: { type: Date, required: true, immutable: true },
  expiryDate: { type: Date, required: true, immutable: true },
  status: { type: String, required: true, default: 'pending_review',
    enum: ['pending_review', 'verified', 'rejected', 'revoked'] as const },
  ...auditFields,
}, { timestamps: true, strict: 'throw' });
certificationSchema.index({ manufacturerOrganisationId: 1, productId: 1, createdAt: -1, _id: -1 });
certificationSchema.index({ issuerOrganisationId: 1, productId: 1, createdAt: -1, _id: -1 });
export type CertificationRecord = InferSchemaType<typeof certificationSchema>;
export const Certification = model('Certification', certificationSchema);
