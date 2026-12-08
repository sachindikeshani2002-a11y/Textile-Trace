import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

export const ORGANISATION_TYPES = ['manufacturer', 'supplier', 'certifier', 'retailer'] as const;
export const ORGANISATION_STATUSES = ['active', 'pending', 'suspended'] as const;

export const organisationSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  type: { type: String, enum: ORGANISATION_TYPES, required: true },
  contactEmail: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Contact email must be a valid email address.'],
  },
  country: { type: String, required: true, trim: true, maxlength: 100 },
  address: { type: String, required: true, trim: true, maxlength: 500 },
  status: { type: String, enum: ORGANISATION_STATUSES, required: true, default: 'pending' },
}, { timestamps: true });

// Names and contact emails may legitimately be shared by organisations.
organisationSchema.index({ name: 1 });
organisationSchema.index({ type: 1, status: 1 });

export type OrganisationRecord = InferSchemaType<typeof organisationSchema>;
export const Organisation = model('Organisation', organisationSchema);
