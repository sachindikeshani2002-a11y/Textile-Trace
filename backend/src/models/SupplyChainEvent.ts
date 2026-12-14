import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';
import { validCountry, validText } from './productRules.js';

export const EVENT_TYPES = ['sourcing', 'processing', 'manufacturing', 'packaging', 'logistics'] as const;
export const SUPPLIER_EVENT_TYPES = ['sourcing', 'processing'] as const;

const reference = (ref: string, required = true) => ({
  type: Schema.Types.ObjectId, ref, required, immutable: true,
});

export const supplyChainEventSchema = new Schema({
  productId: reference('Product'),
  manufacturerOrganisationId: reference('Organisation'),
  recordedByOrganisationId: reference('Organisation'),
  recordedBy: reference('User'),
  supplierRelationshipId: reference('SupplierRelationship', false),
  materialSourcingId: reference('MaterialSourcing', false),
  evidenceId: reference('Evidence', false),
  replacesEventId: reference('SupplyChainEvent', false),
  type: { type: String, enum: EVENT_TYPES, required: true, immutable: true },
  occurredAt: { type: Date, required: true, immutable: true },
  recordedAt: { type: Date, required: true, immutable: true, default: Date.now },
  country: { type: String, validate: validCountry, immutable: true },
  location: { type: String, maxlength: 120, validate: (value: string) => validText(value, 1, 120), immutable: true },
  notes: { type: String, maxlength: 1000, validate: (value: string) => validText(value, 1, 1000, true), immutable: true },
  status: { type: String, enum: ['recorded', 'voided'] as const, required: true, default: 'recorded' },
  voidedAt: Date,
  voidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  voidReason: { type: String, maxlength: 500, validate: (value: string) => validText(value, 1, 500, true) },
  replacementEventId: { type: Schema.Types.ObjectId, ref: 'SupplyChainEvent' },
}, { timestamps: true, strict: 'throw' });

supplyChainEventSchema.index({ manufacturerOrganisationId: 1, productId: 1, occurredAt: -1, _id: -1 });
supplyChainEventSchema.index({ recordedByOrganisationId: 1, productId: 1, occurredAt: -1, _id: -1 });

supplyChainEventSchema.index({ manufacturerOrganisationId: 1, recordedAt: -1, _id: -1 });
export type SupplyChainEventRecord = InferSchemaType<typeof supplyChainEventSchema>;
export const SupplyChainEvent = model('SupplyChainEvent', supplyChainEventSchema);
