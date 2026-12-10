import mongoose from 'mongoose';
import type { ClientSession, HydratedDocument, Types } from 'mongoose';
import { Organisation } from '../models/Organisation.js';
import type { OrganisationRecord } from '../models/Organisation.js';
import { SupplierRelationship } from '../models/SupplierRelationship.js';
import type { SupplierRelationshipRecord } from '../models/SupplierRelationship.js';
import { MaterialSourcing } from '../models/MaterialSourcing.js';
import type { MaterialSourcingRecord } from '../models/MaterialSourcing.js';
import { Product } from '../models/Product.js';
import { objectIdInput } from '../middleware/authorize.js';
import { AuthError } from './authError.js';
import type { SupplierListInput } from '../validators/supplierValidator.js';
import { validateSourcing, validateSupplierProfile } from '../validators/supplierValidator.js';

export interface SupplierActor { organisationId: Types.ObjectId; userId: Types.ObjectId; type: 'manufacturer' | 'supplier' }
const missing = () => new AuthError(404, 'Supplier resource not found.');
const conflict = () => new AuthError(409, 'Supplier resource changed or action is not allowed. Reload before retrying.');
const directoryProjection = '_id name type country';
export function supplierDto(value: HydratedDocument<OrganisationRecord>) {
  return { id: value._id.toString(), name: value.name, type: value.type, country: value.country };
}
export function relationshipDto(value: HydratedDocument<SupplierRelationshipRecord>) {
  return {
    id: value._id.toString(), manufacturerOrganisationId: value.manufacturerOrganisationId.toString(),
    supplierOrganisationId: value.supplierOrganisationId.toString(), status: value.status,
    initiatedBy: value.initiatedBy.toString(), decidedBy: value.decidedBy?.toString(), decidedAt: value.decidedAt,
    revokedBy: value.revokedBy?.toString(), revokedAt: value.revokedAt, createdAt: value.createdAt, updatedAt: value.updatedAt,
  };
}
function sourcingDto(value: HydratedDocument<MaterialSourcingRecord>) {
  return {
    id: value._id.toString(), productId: value.productId.toString(),
    supplierRelationshipId: value.supplierRelationshipId.toString(), materialName: value.materialName,
    sourceCountry: value.sourceCountry, quantityKg: value.quantityKg, status: value.status,
    createdAt: value.createdAt, updatedAt: value.updatedAt,
  };
}
async function persistence<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      throw new AuthError(409, 'An open supplier relationship or material link already exists.');
    }
    if (error instanceof mongoose.Error.ValidationError) throw new AuthError(400, 'Supplier validation failed.');
    throw error;
  }
}
const literal = (value: string) => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const pagination = (input: SupplierListInput, total: number) => ({
  page: input.page, limit: input.limit, total, totalPages: Math.ceil(total / input.limit),
});
export async function listSuppliers(input: SupplierListInput) {
  const filter: Record<string, unknown> = { type: 'supplier', status: 'active' };
  if (input.search) filter.name = literal(input.search);
  if (input.country) filter.country = input.country;
  const [values, total] = await Promise.all([
    Organisation.find(filter).select(directoryProjection).sort({ name: 1, _id: 1 }).skip((input.page - 1) * input.limit).limit(input.limit),
    Organisation.countDocuments(filter),
  ]);
  return { suppliers: values.map(supplierDto), pagination: pagination(input, total) };
}
export async function getSupplier(id: unknown) {
  const value = await Organisation.findOne({ _id: objectIdInput(id), type: 'supplier', status: 'active' }).select(directoryProjection);
  if (!value) throw missing();
  return supplierDto(value);
}
export async function updateSupplierProfile(actor: SupplierActor, input: ReturnType<typeof validateSupplierProfile>) {
  const value = await Organisation.findOneAndUpdate({ _id: actor.organisationId, type: 'supplier', status: 'active' },
    { $set: input }, { returnDocument: 'after', runValidators: true }).select(directoryProjection);
  if (!value) throw missing();
  return supplierDto(value);
}
async function eligiblePair(manufacturerId: Types.ObjectId, supplierId: Types.ObjectId | string, session?: ClientSession) {
  if (manufacturerId.toString() === supplierId.toString()) throw new AuthError(400, 'Organisations must differ.');
  const manufacturer = await Organisation.findOne({ _id: manufacturerId, type: 'manufacturer', status: 'active' }).session(session ?? null);
  const supplier = await Organisation.findOne({ _id: supplierId, type: 'supplier', status: 'active' }).session(session ?? null);
  if (!manufacturer || !supplier) throw missing();
}
const participantFilter = (actor: SupplierActor) => actor.type === 'manufacturer'
  ? { manufacturerOrganisationId: actor.organisationId } : { supplierOrganisationId: actor.organisationId };

export async function inviteSupplier(actor: SupplierActor, supplierId: string) {
  if (actor.type !== 'manufacturer') throw new AuthError(403, 'Access denied.');
  await eligiblePair(actor.organisationId, supplierId);
  return persistence(async () => relationshipDto(await SupplierRelationship.create({
    manufacturerOrganisationId: actor.organisationId, supplierOrganisationId: supplierId,
    status: 'pending', initiatedBy: actor.userId,
  })));
}
export async function listRelationships(actor: SupplierActor, input: SupplierListInput) {
  const filter = { ...participantFilter(actor), ...(input.status ? { status: input.status } : {}) };
  const [values, total] = await Promise.all([
    SupplierRelationship.find(filter).sort({ createdAt: -1, _id: -1 }).skip((input.page - 1) * input.limit).limit(input.limit),
    SupplierRelationship.countDocuments(filter),
  ]);
  return { relationships: values.map(relationshipDto), pagination: pagination(input, total) };
}
export async function transitionRelationship(actor: SupplierActor, id: unknown, action: 'accept' | 'reject' | 'revoke') {
  if (action !== 'revoke' && actor.type !== 'supplier') throw new AuthError(403, 'Access denied.');
  const filter = { _id: objectIdInput(id), ...participantFilter(actor) };
  const current = await SupplierRelationship.findOne(filter);
  if (!current) throw missing();
  await eligiblePair(current.manufacturerOrganisationId, current.supplierOrganisationId);
  const allowed = action === 'revoke' ? ['pending', 'active'] : ['pending'];
  if (!allowed.includes(current.status)) throw conflict();
  const now = new Date();
  const changes = action === 'revoke' ? { status: 'revoked', revokedBy: actor.userId, revokedAt: now }
    : { status: action === 'accept' ? 'active' : 'rejected', decidedBy: actor.userId, decidedAt: now };
  const updated = await SupplierRelationship.findOneAndUpdate({ ...filter, status: current.status, __v: current.__v },
    { $set: changes, $inc: { __v: 1 } }, { returnDocument: 'after', runValidators: true });
  if (!updated) throw conflict();
  return relationshipDto(updated);
}
export async function linkMaterial(actor: SupplierActor, productId: unknown, input: ReturnType<typeof validateSourcing>) {
  if (actor.type !== 'manufacturer') throw new AuthError(403, 'Access denied.');
  const id = objectIdInput(productId);
  // Both writes participate in the transaction: revocation and product edits must serialize with linking.
  return persistence(() => mongoose.connection.transaction(async session => {
    const relationship = await SupplierRelationship.findOneAndUpdate({
      _id: input.supplierRelationshipId, manufacturerOrganisationId: actor.organisationId, status: 'active',
    }, { $inc: { __v: 1 } }, { session, returnDocument: 'after', runValidators: true });
    if (!relationship) throw conflict();
    await eligiblePair(actor.organisationId, relationship.supplierOrganisationId, session);
    const product = await Product.findOne({ _id: id, manufacturerOrganisationId: actor.organisationId }).session(session);
    if (!product) throw missing();
    if (product.status !== 'draft') throw conflict();
    const material = product.materials.find(item => item.name.toLowerCase() === input.materialName.toLowerCase());
    if (!material) throw new AuthError(400, 'Material must match the product composition.');
    const locked = await Product.findOneAndUpdate({
      _id: product._id, manufacturerOrganisationId: actor.organisationId, status: 'draft', __v: product.__v,
    }, { $set: { materialSourcingLocked: true }, $inc: { __v: 1 } }, { session, returnDocument: 'after', runValidators: true });
    if (!locked) throw conflict();
    const [source] = await MaterialSourcing.create([{
      productId: product._id, manufacturerOrganisationId: actor.organisationId,
      supplierRelationshipId: relationship._id, materialName: material.name,
      sourceCountry: input.sourceCountry, quantityKg: input.quantityKg, status: 'declared', createdBy: actor.userId,
    }], { session });
    return sourcingDto(source);
  }));
}
export async function listMaterialSourcing(actor: SupplierActor, productId: unknown, input: SupplierListInput) {
  const id = objectIdInput(productId);
  const product = await Product.findOne({ _id: id, manufacturerOrganisationId: actor.organisationId });
  if (!product) throw missing();
  const filter = { productId: product._id, manufacturerOrganisationId: actor.organisationId };
  const [sources, total] = await Promise.all([
    MaterialSourcing.find(filter).sort({ createdAt: -1, _id: -1 }).skip((input.page - 1) * input.limit).limit(input.limit),
    MaterialSourcing.countDocuments(filter),
  ]);
  const sourcing = [];
  for (const source of sources) {
    const relationship = await SupplierRelationship.findOne({
      _id: source.supplierRelationshipId, manufacturerOrganisationId: actor.organisationId,
    });
    // The declaration is historical. Revocation never silently makes it verified or currently approved.
    sourcing.push({ ...sourcingDto(source), relationshipStatus: relationship?.status ?? 'unavailable' });
  }
  return { sourcing, pagination: pagination(input, total) };
}
