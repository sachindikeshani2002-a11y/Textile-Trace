import mongoose from 'mongoose';
import type { ClientSession, HydratedDocument } from 'mongoose';
import { forbidden } from '../middleware/authorize.js';
import { Evidence } from '../models/Evidence.js';
import { MaterialSourcing } from '../models/MaterialSourcing.js';
import { Organisation } from '../models/Organisation.js';
import { Product } from '../models/Product.js';
import { SupplierRelationship } from '../models/SupplierRelationship.js';
import { SUPPLIER_EVENT_TYPES, SupplyChainEvent } from '../models/SupplyChainEvent.js';
import type { SupplyChainEventRecord } from '../models/SupplyChainEvent.js';
import type { validateEvent, validateEventList, validateEventVoid } from '../validators/supplyChainEventValidator.js';
import { AuthError } from './authError.js';

export interface EventActor {
  organisationId: string;
  userId: string;
  role: 'manufacturer' | 'supplier';
}

type EventInput = ReturnType<typeof validateEvent>;
const missing = () => new AuthError(404, 'Supply chain event or related resource not found.');
const conflict = () => new AuthError(409, 'Supply chain event action conflicts with the current state.');
const lockOptions = { returnDocument: 'after', timestamps: false, runValidators: true } as const;

function eventDto(event: HydratedDocument<SupplyChainEventRecord>) {
  return {
    id: event.id, productId: event.productId, manufacturerOrganisationId: event.manufacturerOrganisationId,
    recordedByOrganisationId: event.recordedByOrganisationId, recordedBy: event.recordedBy,
    type: event.type, status: event.status, occurredAt: event.occurredAt, recordedAt: event.recordedAt,
    country: event.country, location: event.location, notes: event.notes,
    supplierRelationshipId: event.supplierRelationshipId, materialSourcingId: event.materialSourcingId,
    evidenceId: event.evidenceId, replacesEventId: event.replacesEventId, replacementEventId: event.replacementEventId,
    voidedAt: event.voidedAt, voidedBy: event.voidedBy, voidReason: event.voidReason,
  };
}

function eventScope(actor: EventActor, productId: string) {
  return actor.role === 'manufacturer'
    ? { productId, manufacturerOrganisationId: actor.organisationId }
    : { productId, recordedByOrganisationId: actor.organisationId };
}

async function lockRelationship(filter: { _id: string; manufacturerOrganisationId?: string; supplierOrganisationId?: string },
  session: ClientSession) {
  const relationship = await SupplierRelationship.findOneAndUpdate({ ...filter, status: 'active' },
    { $inc: { __v: 1 } }, { ...lockOptions, session });
  if (!relationship) throw missing();
  return relationship;
}

async function lockProduct(productId: string, manufacturerOrganisationId: string, session: ClientSession) {
  const filter = { _id: productId, manufacturerOrganisationId };
  // Share the Product version with existing edits so archiving cannot race past an event write.
  const product = await Product.findOneAndUpdate({ ...filter, status: { $ne: 'archived' } },
    { $inc: { __v: 1 } }, { ...lockOptions, session });
  if (product) return;
  if (await Product.exists(filter).session(session)) throw conflict();
  throw missing();
}

async function prepareEvent(actor: EventActor, productId: string, input: EventInput, session: ClientSession) {
  let manufacturerOrganisationId = actor.organisationId;
  if (actor.role === 'supplier') {
    if (!SUPPLIER_EVENT_TYPES.some(type => type === input.type)) throw forbidden();
    if (!input.supplierRelationshipId || !input.materialSourcingId) {
      throw new AuthError(400, 'Supplier events require relationship and material sourcing IDs.');
    }
    const relationship = await lockRelationship({
      _id: input.supplierRelationshipId, supplierOrganisationId: actor.organisationId,
    }, session);
    manufacturerOrganisationId = relationship.manufacturerOrganisationId.toString();
    if (!await Organisation.exists({ _id: manufacturerOrganisationId, type: 'manufacturer', status: 'active' }).session(session)) {
      throw missing();
    }
  }
  const scope = { productId, manufacturerOrganisationId };
  const source = input.materialSourcingId && await MaterialSourcing.findOne({
    ...scope, _id: input.materialSourcingId,
    ...(input.supplierRelationshipId ? { supplierRelationshipId: input.supplierRelationshipId } : {}),
  }).session(session);
  if (input.materialSourcingId && !source) throw missing();
  const supplierRelationshipId = source ? source.supplierRelationshipId.toString() : input.supplierRelationshipId;
  if (actor.role === 'manufacturer' && supplierRelationshipId) {
    await lockRelationship({ _id: supplierRelationshipId, manufacturerOrganisationId }, session);
  }
  await lockProduct(productId, manufacturerOrganisationId, session);
  if (input.evidenceId && !await Evidence.exists({
    ...scope, _id: input.evidenceId, status: { $in: ['pending_review', 'approved'] },
    ...(actor.role === 'supplier' ? { submittedByOrganisationId: actor.organisationId } : {}),
  }).session(session)) throw missing();

  return { ...input, ...scope, supplierRelationshipId,
    recordedByOrganisationId: actor.organisationId, recordedBy: actor.userId };
}

export async function createEvent(actor: EventActor, productId: string, input: EventInput) {
  return mongoose.connection.transaction(async session => {
    const event = new SupplyChainEvent(await prepareEvent(actor, productId, input, session));
    return eventDto(await event.save({ session }));
  });
}

export async function listEvents(actor: EventActor, productId: string, input: ReturnType<typeof validateEventList>) {
  const { page, limit, type } = input;
  const filter = { ...eventScope(actor, productId), ...(type ? { type } : {}) };
  const [events, total] = await Promise.all([
    SupplyChainEvent.find(filter).sort({ occurredAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    SupplyChainEvent.countDocuments(filter),
  ]);
  return { events: events.map(eventDto), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function getEvent(actor: EventActor, productId: string, id: string) {
  const event = await SupplyChainEvent.findOne({ ...eventScope(actor, productId), _id: id });
  if (!event) throw missing();
  return eventDto(event);
}

export async function voidEvent(actor: EventActor, productId: string, id: string, input: ReturnType<typeof validateEventVoid>) {
  return mongoose.connection.transaction(async session => {
    const filter = { ...eventScope(actor, productId), _id: id, recordedByOrganisationId: actor.organisationId };
    const original = await SupplyChainEvent.findOne(filter).session(session);
    if (!original) throw missing();
    if (original.status !== 'recorded') throw conflict();
    const manufacturerOrganisationId = original.manufacturerOrganisationId.toString();
    let replacement;
    if (input.replacement) {
      if (actor.role === 'supplier' && input.replacement.supplierRelationshipId !== original.supplierRelationshipId?.toString()) {
        throw new AuthError(400, 'A supplier correction must use the original supplier relationship.');
      }
      const data = await prepareEvent(actor, productId, input.replacement, session);
      if (data.manufacturerOrganisationId !== manufacturerOrganisationId) throw missing();
      replacement = new SupplyChainEvent({ ...data, replacesEventId: original._id });
    } else {
      if (actor.role === 'supplier') {
        if (!original.supplierRelationshipId) throw missing();
        await lockRelationship({ _id: original.supplierRelationshipId.toString(), manufacturerOrganisationId,
          supplierOrganisationId: actor.organisationId }, session);
        if (!await Organisation.exists({ _id: manufacturerOrganisationId, type: 'manufacturer', status: 'active' }).session(session)) {
          throw missing();
        }
      }
      await lockProduct(productId, manufacturerOrganisationId, session);
    }
    const event = await SupplyChainEvent.findOneAndUpdate({ ...filter, status: 'recorded', __v: original.__v },
      { $set: { status: 'voided', voidedAt: new Date(), voidedBy: actor.userId, voidReason: input.reason,
        replacementEventId: replacement?._id }, $inc: { __v: 1 } },
      { returnDocument: 'after', runValidators: true, session });
    if (!event) throw conflict();
    if (replacement) await replacement.save({ session });
    return { event: eventDto(event), ...(replacement ? { replacement: eventDto(replacement) } : {}) };
  });
}
