import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';
import { PRODUCT_CATEGORIES, PRODUCT_STATUSES, SKU_PATTERN, validComposition, validCountry, validImageUrls, validText } from './productRules.js';

const materialSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80,
    validate: (value: string) => validText(value, 1, 80) },
  percentage: { type: Number, required: true, min: Number.MIN_VALUE, max: 100,
    validate: Number.isFinite },
}, { _id: false, strict: 'throw' });

export const productSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 160,
    validate: (value: string) => validText(value, 1, 160) },
  sku: { type: String, required: true, trim: true, uppercase: true, match: SKU_PATTERN },
  description: { type: String, trim: true, maxlength: 4000, default: '',
    validate: (value: string) => validText(value, 0, 4000, true) },
  manufacturerOrganisationId: { type: Schema.Types.ObjectId, ref: 'Organisation', required: true, immutable: true },
  category: { type: String, required: true, enum: PRODUCT_CATEGORIES },
  materials: { type: [materialSchema], required: true, default: undefined, validate: validComposition },
  countryOfManufacture: { type: String, required: true, trim: true, maxlength: 100, validate: validCountry },
  imageUrls: { type: [String], default: [], validate: validImageUrls },
  status: { type: String, required: true, enum: PRODUCT_STATUSES, default: 'draft' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  // Internal guard: material declarations make composition immutable in this MVP.
  materialSourcingLocked: { type: Boolean, default: false },
}, { timestamps: true, strict: 'throw' });

// Archived SKUs remain reserved. Normalized uppercase SKUs are unique per owner.
productSchema.index({ manufacturerOrganisationId: 1, sku: 1 }, { unique: true });
productSchema.index({ manufacturerOrganisationId: 1, status: 1, createdAt: -1, _id: -1 });
productSchema.index({ manufacturerOrganisationId: 1, category: 1, createdAt: -1, _id: -1 });
productSchema.index({ manufacturerOrganisationId: 1, createdAt: -1, _id: -1 });
productSchema.index({ manufacturerOrganisationId: 1, name: 1, _id: 1 });

export type ProductRecord = InferSchemaType<typeof productSchema>;
export const Product = model('Product', productSchema);
