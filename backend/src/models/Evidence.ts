import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

export const EVIDENCE_TYPES = ['material_declaration', 'supplier_document', 'audit_report',
  'sustainability_report', 'certification_document'] as const;
export const DOCUMENT_SIZE_LIMIT = 10 * 1024 * 1024;
export const reference = (ref: string, required = true) => ({
  type: Schema.Types.ObjectId, ref, required, immutable: true,
});
export const auditFields = {
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewComments: { type: String, maxlength: 1000 },
  revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  revokedAt: Date,
  revocationComments: { type: String, maxlength: 1000 },
};
const documentSchema = new Schema({
  fileName: { type: String, required: true, maxlength: 120 },
  mediaType: { type: String, required: true, enum: ['application/pdf'] },
  sizeBytes: { type: Number, required: true, min: 1, max: DOCUMENT_SIZE_LIMIT, validate: Number.isInteger },
}, { _id: false, strict: 'throw' });
const evidenceSchema = new Schema({
  title: { type: String, required: true, maxlength: 160 },
  type: { type: String, required: true, immutable: true, enum: EVIDENCE_TYPES },
  productId: reference('Product'),
  manufacturerOrganisationId: reference('Organisation'),
  materialSourcingId: reference('MaterialSourcing', false),
  supplierRelationshipId: reference('SupplierRelationship', false),
  submittedBy: reference('User'),
  submittedByOrganisationId: reference('Organisation'),
  document: { type: documentSchema, required: true },
  status: { type: String, default: 'pending_review', required: true,
    enum: ['pending_review', 'approved', 'rejected', 'revoked', 'withdrawn'] as const },
  submittedAt: { type: Date, required: true, immutable: true, default: Date.now },
  reviewRequestedAt: Date,
  withdrawnBy: { type: Schema.Types.ObjectId, ref: 'User' },
  withdrawnAt: Date,
  reviewerOrganisationId: { type: Schema.Types.ObjectId, ref: 'Organisation' },
  revokedByOrganisationId: { type: Schema.Types.ObjectId, ref: 'Organisation' },
  ...auditFields,
}, { timestamps: true, strict: 'throw' });
evidenceSchema.index({ manufacturerOrganisationId: 1, productId: 1, createdAt: -1, _id: -1 });
evidenceSchema.index({ submittedByOrganisationId: 1, productId: 1, createdAt: -1, _id: -1 });
export type EvidenceRecord = InferSchemaType<typeof evidenceSchema>;
export const Evidence = model('Evidence', evidenceSchema);
