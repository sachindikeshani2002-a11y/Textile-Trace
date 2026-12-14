import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';
import { reference } from './Evidence.js';
import { PRODUCT_CATEGORIES, SKU_PATTERN, validComposition, validCountry } from './productRules.js';

export const PUBLIC_PASSPORT_ID = /^[a-f0-9]{32}$/;
export const MAX_PUBLIC_CERTIFICATIONS = 20;
const subdocument = { _id: false, strict: 'throw' } as const;

const materialSchema = new Schema({
  name: { type: String, required: true, maxlength: 80 },
  percentage: { type: Number, required: true },
}, subdocument);

const productSchema = new Schema({
  name: { type: String, required: true, maxlength: 160 },
  sku: { type: String, required: true, match: SKU_PATTERN },
  category: { type: String, required: true, enum: PRODUCT_CATEGORIES },
  materials: { type: [materialSchema], required: true, validate: validComposition },
  countryOfManufacture: { type: String, required: true, validate: validCountry },
}, subdocument);

const manufacturerSchema = new Schema({
  name: { type: String, required: true, maxlength: 200 },
}, subdocument);

const certificationSchema = new Schema({
  certificationId: reference('Certification'),
  issuerName: { type: String, required: true, maxlength: 200 },
  standard: { type: String, required: true, maxlength: 120 },
  certificateIdentifier: { type: String, required: true, maxlength: 120 },
  issueDate: { type: Date, required: true },
  expiryDate: { type: Date, required: true },
}, subdocument);

const snapshotSchema = new Schema({
  product: { type: productSchema, required: true },
  manufacturer: { type: manufacturerSchema, required: true },
  certifications: { type: [certificationSchema], required: true,
    validate: (items: unknown[]) => items.length <= MAX_PUBLIC_CERTIFICATIONS },
}, subdocument);

export const digitalProductPassportSchema = new Schema({
  productId: reference('Product'),
  manufacturerOrganisationId: reference('Organisation'),
  publicId: { type: String, required: true, immutable: true, match: PUBLIC_PASSPORT_ID },
  status: { type: String, enum: ['draft', 'published', 'withdrawn'] as const, required: true, default: 'draft' },
  version: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  snapshot: { type: snapshotSchema, default: undefined },
  publishedAt: Date,
  publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  withdrawnAt: Date,
  withdrawnBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true, strict: 'throw' });

digitalProductPassportSchema.index({ manufacturerOrganisationId: 1, productId: 1 }, { unique: true });
digitalProductPassportSchema.index({ publicId: 1 }, { unique: true });

export type DigitalProductPassportRecord = InferSchemaType<typeof digitalProductPassportSchema>;
export const DigitalProductPassport = model('DigitalProductPassport', digitalProductPassportSchema);
