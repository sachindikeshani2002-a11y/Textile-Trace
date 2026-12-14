import mongoose from 'mongoose';
import type { ClientSession, HydratedDocument } from 'mongoose';
import { CertifierAssignment } from '../models/CertifierAssignment.js';
import { Certification } from '../models/Certification.js';
import type { CertificationRecord } from '../models/Certification.js';
import { Evidence } from '../models/Evidence.js';
import type { EvidenceRecord } from '../models/Evidence.js';
import { MaterialSourcing } from '../models/MaterialSourcing.js';
import { Organisation } from '../models/Organisation.js';
import { Product } from '../models/Product.js';
import { SupplierRelationship } from '../models/SupplierRelationship.js';
import { forbidden } from '../middleware/authorize.js';
import { AuthError } from './authError.js';
import type { certificationClaim, evidenceSubmission, evidenceUpdate } from '../validators/evidenceValidator.js';

export interface EvidenceActor {
  organisationId: string;
  userId: string;
  role: 'manufacturer' | 'supplier' | 'certifier';
}
const missing = () => new AuthError(404, 'Evidence or certification resource not found.');
const conflict = () => new AuthError(409, 'Resource changed or action is not allowed.');
const writeOptions = { returnDocument: 'after', runValidators: true } as const;

function auditDto(value: EvidenceRecord | CertificationRecord) {
  return {
    reviewedBy: value.reviewedBy, reviewedAt: value.reviewedAt, reviewComments: value.reviewComments,
    revokedBy: value.revokedBy, revokedAt: value.revokedAt, revocationComments: value.revocationComments,
    createdAt: value.createdAt, updatedAt: value.updatedAt,
  };
}
function evidenceDto(value: HydratedDocument<EvidenceRecord>) {
  const { fileName, mediaType, sizeBytes } = value.document;
  return {
    id: value.id, title: value.title, type: value.type, status: value.status, productId: value.productId,
    manufacturerOrganisationId: value.manufacturerOrganisationId, materialSourcingId: value.materialSourcingId,
    supplierRelationshipId: value.supplierRelationshipId, submittedBy: value.submittedBy,
    submittedByOrganisationId: value.submittedByOrganisationId, submittedAt: value.submittedAt,
    document: { fileName, mediaType, sizeBytes, availability: 'metadata_only' },
    reviewRequestedAt: value.reviewRequestedAt, withdrawnBy: value.withdrawnBy, withdrawnAt: value.withdrawnAt,
    reviewerOrganisationId: value.reviewerOrganisationId, revokedByOrganisationId: value.revokedByOrganisationId,
    ...auditDto(value),
  };
}
function certificationDto(value: HydratedDocument<CertificationRecord>) {
  const status = value.status === 'verified' && value.expiryDate <= new Date() ? 'expired' : value.status;
  return {
    id: value.id, status, productId: value.productId, manufacturerOrganisationId: value.manufacturerOrganisationId,
    issuerOrganisationId: value.issuerOrganisationId, submittedBy: value.submittedBy, standard: value.standard,
    certificateIdentifier: value.certificateIdentifier, evidenceIds: value.evidenceIds, issueDate: value.issueDate,
    expiryDate: value.expiryDate, ...auditDto(value),
  };
}

async function assignedOwner(productId: string, certifierOrganisationId: string, session?: ClientSession) {
  const filter = { productId, certifierOrganisationId, active: true };
  // A transactional write makes assignment revocation serialize with in-flight decisions.
  const assignment = session
    ? await CertifierAssignment.findOneAndUpdate(filter, { $inc: { __v: 1 } }, { ...writeOptions, session })
    : await CertifierAssignment.findOne(filter);
  if (!assignment || assignment.manufacturerOrganisationId.equals(certifierOrganisationId)) throw missing();
  const manufacturerOrganisationId = assignment.manufacturerOrganisationId.toString();
  if (!await Organisation.exists({ _id: manufacturerOrganisationId, status: 'active', type: 'manufacturer' }).session(session ?? null) ||
      !await Product.exists({ _id: productId, manufacturerOrganisationId }).session(session ?? null)) throw missing();
  return manufacturerOrganisationId;
}

async function evidenceScope(actor: EvidenceActor, productId: string, session?: ClientSession) {
  switch (actor.role) {
    case 'supplier': return { productId, submittedByOrganisationId: actor.organisationId };
    case 'manufacturer': return { productId, manufacturerOrganisationId: actor.organisationId };
    case 'certifier': return {
      productId, manufacturerOrganisationId: await assignedOwner(productId, actor.organisationId, session),
      reviewRequestedAt: { $exists: true },
    };
  }
}

async function certificationScope(actor: EvidenceActor, productId: string, session?: ClientSession) {
  if (actor.role === 'manufacturer') return { productId, manufacturerOrganisationId: actor.organisationId };
  if (actor.role !== 'certifier') throw forbidden();
  return { productId, issuerOrganisationId: actor.organisationId,
    manufacturerOrganisationId: await assignedOwner(productId, actor.organisationId, session) };
}

export async function submitEvidence(actor: EvidenceActor, productId: string, input: ReturnType<typeof evidenceSubmission>) {
  if (actor.role === 'certifier') throw forbidden();
  if (actor.role === 'supplier' && (!input.materialSourcingId || !input.supplierRelationshipId)) {
    throw new AuthError(400, 'Supplier evidence requires material sourcing and supplier relationship IDs.');
  }
  async function submit(session?: ClientSession) {
    const supplierRelationship = actor.role === 'supplier' && await SupplierRelationship.findOne({
      _id: input.supplierRelationshipId, supplierOrganisationId: actor.organisationId, status: 'active',
    }).session(session ?? null);
    if (actor.role === 'supplier' && !supplierRelationship) throw missing();
    const manufacturerOrganisationId = supplierRelationship
      ? supplierRelationship.manufacturerOrganisationId.toString() : actor.organisationId;
    const source = input.materialSourcingId && await MaterialSourcing.findOne({
      _id: input.materialSourcingId, productId, manufacturerOrganisationId,
      ...(input.supplierRelationshipId ? { supplierRelationshipId: input.supplierRelationshipId } : {}),
    }).session(session ?? null);
    if (input.materialSourcingId && !source) throw missing();
    const relationshipId = source ? source.supplierRelationshipId : input.supplierRelationshipId;
    if (relationshipId) {
      const relationship = await SupplierRelationship.findOneAndUpdate({
        _id: relationshipId, manufacturerOrganisationId, status: 'active',
        ...(actor.role === 'supplier' ? { supplierOrganisationId: actor.organisationId } : {}),
      }, { $inc: { __v: 1 } }, { ...writeOptions, session });
      if (!relationship) throw missing();
    }
    if (!await Organisation.exists({ _id: manufacturerOrganisationId, type: 'manufacturer', status: 'active' }).session(session ?? null) ||
        !await Product.exists({ _id: productId, manufacturerOrganisationId, status: { $ne: 'archived' } }).session(session ?? null)) throw missing();
    const evidence = new Evidence({ ...input, productId, manufacturerOrganisationId,
      supplierRelationshipId: relationshipId, submittedBy: actor.userId, submittedByOrganisationId: actor.organisationId });
    return evidenceDto(await evidence.save({ session }));
  }
  return input.materialSourcingId || input.supplierRelationshipId
    ? mongoose.connection.transaction(submit) : submit();
}

type Pagination = { page: number; limit: number };
const pageInfo = ({ page, limit }: Pagination, total: number) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });

export async function listEvidence(actor: EvidenceActor, productId: string, page: Pagination) {
  const filter = await evidenceScope(actor, productId);
  const [records, total] = await Promise.all([
    Evidence.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page.page - 1) * page.limit).limit(page.limit),
    Evidence.countDocuments(filter),
  ]);
  return { evidence: records.map(evidenceDto), pagination: pageInfo(page, total) };
}
export async function getEvidence(actor: EvidenceActor, productId: string, id: string) {
  const value = await Evidence.findOne({ ...await evidenceScope(actor, productId), _id: id });
  if (!value) throw missing();
  return evidenceDto(value);
}

export async function changeEvidence(actor: EvidenceActor, productId: string, id: string,
  action: 'edit' | 'request-review' | 'withdraw', input?: ReturnType<typeof evidenceUpdate>) {
  if (actor.role === 'certifier') throw forbidden();
  const filter = { ...await evidenceScope(actor, productId), _id: id, submittedByOrganisationId: actor.organisationId };
  const current = await Evidence.findOne(filter);
  if (!current) throw missing();
  const now = new Date();
  const changes = action === 'edit' ? input :
    action === 'request-review' ? { reviewRequestedAt: now } :
      { status: 'withdrawn', withdrawnBy: actor.userId, withdrawnAt: now };
  const value = await Evidence.findOneAndUpdate({
    ...filter, status: 'pending_review', __v: current.__v,
    ...(action === 'withdraw' ? {} : { reviewRequestedAt: { $exists: false } }),
  }, { $set: changes, $inc: { __v: 1 } }, writeOptions);
  if (!value) throw conflict();
  return evidenceDto(value);
}

export async function reviewEvidence(actor: EvidenceActor, productId: string, id: string,
  input: { decision: 'approve' | 'reject' | 'revoke'; comments?: string }) {
  if (actor.role !== 'certifier') throw forbidden();
  return mongoose.connection.transaction(async session => {
    const filter = { ...await evidenceScope(actor, productId, session), _id: id };
    const current = await Evidence.findOne(filter).session(session);
    if (!current) throw missing();
    if (current.submittedBy.equals(actor.userId) || current.submittedByOrganisationId.equals(actor.organisationId)) throw forbidden();
    const revoke = input.decision === 'revoke';
    if (revoke && !current.reviewerOrganisationId?.equals(actor.organisationId)) throw forbidden();
    const now = new Date();
    const changes = revoke ? { status: 'revoked', revokedBy: actor.userId, revokedAt: now,
      revokedByOrganisationId: actor.organisationId, revocationComments: input.comments } :
      { status: input.decision === 'approve' ? 'approved' : 'rejected', reviewedBy: actor.userId,
        reviewerOrganisationId: actor.organisationId, reviewedAt: now, reviewComments: input.comments };
    const value = await Evidence.findOneAndUpdate({
      ...filter, status: revoke ? 'approved' : 'pending_review', __v: current.__v,
    }, { $set: changes, $inc: { __v: 1 } }, { ...writeOptions, session });
    if (!value) throw conflict();
    return evidenceDto(value);
  });
}

export async function createClaim(actor: EvidenceActor, productId: string, input: ReturnType<typeof certificationClaim>) {
  if (actor.role !== 'manufacturer') throw forbidden();
  const scope = { productId, manufacturerOrganisationId: actor.organisationId };
  if (!await Product.exists({ _id: productId, manufacturerOrganisationId: actor.organisationId, status: { $ne: 'archived' } }) ||
      !await Organisation.exists({ _id: input.issuerOrganisationId, type: 'certifier', status: 'active' })) throw missing();
  const support = await Evidence.countDocuments({ ...scope, _id: { $in: input.evidenceIds },
    status: { $in: ['pending_review', 'approved'] } });
  if (support !== input.evidenceIds.length) throw missing();
  return certificationDto(await Certification.create({ ...scope, ...input, submittedBy: actor.userId }));
}

export async function listClaims(actor: EvidenceActor, productId: string, page: Pagination) {
  const filter = await certificationScope(actor, productId);
  const [records, total] = await Promise.all([
    Certification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page.page - 1) * page.limit).limit(page.limit),
    Certification.countDocuments(filter),
  ]);
  return { certifications: records.map(certificationDto), pagination: pageInfo(page, total) };
}
export async function getClaim(actor: EvidenceActor, productId: string, id: string) {
  const value = await Certification.findOne({ ...await certificationScope(actor, productId), _id: id });
  if (!value) throw missing();
  return certificationDto(value);
}

export async function reviewClaim(actor: EvidenceActor, productId: string, id: string,
  input: { decision: 'verify' | 'reject' | 'revoke'; comments?: string }) {
  if (actor.role !== 'certifier') throw forbidden();
  return mongoose.connection.transaction(async session => {
    const scope = await certificationScope(actor, productId, session);
    const filter = { ...scope, _id: id };
    const current = await Certification.findOne(filter).session(session);
    if (!current) throw missing();
    if (current.submittedBy.equals(actor.userId)) throw forbidden();
    const revoke = input.decision === 'revoke';
    if (current.status !== (revoke ? 'verified' : 'pending_review')) throw conflict();
    const now = new Date();
    if (input.decision === 'verify') {
      if (current.expiryDate <= now) throw conflict();
      for (const evidenceId of current.evidenceIds) {
        // Lock approved evidence in the same transaction so revocation and verification have a clear order.
        const evidence = await Evidence.findOneAndUpdate({
          _id: evidenceId, productId, manufacturerOrganisationId: scope.manufacturerOrganisationId, status: 'approved',
        }, { $inc: { __v: 1 } }, { ...writeOptions, session });
        if (!evidence) throw conflict();
        if (evidence.submittedBy.equals(actor.userId)) throw forbidden();
      }
    }
    const changes = revoke ? { status: 'revoked', revokedBy: actor.userId, revokedAt: now, revocationComments: input.comments } :
      { status: input.decision === 'verify' ? 'verified' : 'rejected', reviewedBy: actor.userId,
        reviewedAt: now, reviewComments: input.comments };
    const value = await Certification.findOneAndUpdate({
      ...filter, status: current.status, __v: current.__v,
    }, { $set: changes, $inc: { __v: 1 } }, { ...writeOptions, session });
    if (!value) throw conflict();
    return certificationDto(value);
  });
}
