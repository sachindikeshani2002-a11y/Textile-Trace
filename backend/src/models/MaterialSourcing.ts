import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';
import { validCountry, validText } from './productRules.js';

const reference = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true, immutable: true });
export const materialSourcingSchema = new Schema({
  productId: reference('Product'),
  manufacturerOrganisationId: reference('Organisation'),
  supplierRelationshipId: reference('SupplierRelationship'),
  materialName: { type: String, required: true, immutable: true, maxlength: 80,
    validate: (value: string) => validText(value, 1, 80) },
  sourceCountry: { type: String, validate: validCountry },
  // MVP uses mass in kilograms, avoiding ambiguous or user-defined units.
  quantityKg: { type: Number, min: Number.MIN_VALUE, max: 1e12, validate: Number.isFinite },
  status: { type: String, enum: ['declared'], required: true, default: 'declared', immutable: true },
  createdBy: reference('User'),
}, { timestamps: true, strict: 'throw' });
materialSourcingSchema.index({ productId: 1, supplierRelationshipId: 1, materialName: 1 }, { unique: true });
materialSourcingSchema.index({ manufacturerOrganisationId: 1, productId: 1, createdAt: -1, _id: -1 });
materialSourcingSchema.index({ supplierRelationshipId: 1, manufacturerOrganisationId: 1 });
export type MaterialSourcingRecord = InferSchemaType<typeof materialSourcingSchema>;
export const MaterialSourcing = model('MaterialSourcing', materialSourcingSchema);
