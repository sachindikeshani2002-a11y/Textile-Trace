import { model, Schema } from 'mongoose';
import { reference } from './Evidence.js';

// Provisioned by a trusted backend operator. There is no tenant-facing write route.
const assignmentSchema = new Schema({
  productId: reference('Product'),
  manufacturerOrganisationId: reference('Organisation'),
  certifierOrganisationId: reference('Organisation'),
  active: { type: Boolean, required: true, default: false },
}, { timestamps: true, strict: 'throw' });
assignmentSchema.index({ productId: 1, certifierOrganisationId: 1 }, { unique: true });
assignmentSchema.index({ certifierOrganisationId: 1, active: 1 });
export const CertifierAssignment = model('CertifierAssignment', assignmentSchema);
