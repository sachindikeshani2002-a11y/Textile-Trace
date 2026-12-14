import type { PipelineStage, Types } from 'mongoose';
import { Certification } from '../models/Certification.js';
import { CertifierAssignment } from '../models/CertifierAssignment.js';
import { DigitalProductPassport } from '../models/DigitalProductPassport.js';
import { Evidence } from '../models/Evidence.js';
import { MaterialSourcing } from '../models/MaterialSourcing.js';
import { Membership } from '../models/Membership.js';
import { Organisation, ORGANISATION_STATUSES, ORGANISATION_TYPES } from '../models/Organisation.js';
import { Product } from '../models/Product.js';
import { SupplyChainEvent } from '../models/SupplyChainEvent.js';
import type { SupplyChainEventRecord } from '../models/SupplyChainEvent.js';
import { SupplierRelationship } from '../models/SupplierRelationship.js';
import type { SupplierRelationshipRecord } from '../models/SupplierRelationship.js';
import { User } from '../models/User.js';
import { AuthError } from './authError.js';

interface CountRow { _id: string; count: number }
const recentLimit = 5;

function groupCounts(model: { aggregate<T>(pipeline: PipelineStage[]): PromiseLike<T[]> }, filter: Record<string, unknown> = {}) {
  return model.aggregate<CountRow>([
    { $match: filter },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
}

function countLookup(rows: readonly CountRow[]) {
  const counts = new Map(rows.map(row => [row._id, row.count]));
  return (key: string) => counts.get(key) ?? 0;
}

const sumCounts = (rows: readonly { count: number }[]) => rows.reduce((total, row) => total + row.count, 0);

function dashboard<Role extends string, Metrics>(role: Role, metrics: Metrics) {
  return { role, generatedAt: new Date(), metrics };
}

function tenantDashboard<Role extends string, Metrics>(role: Role, organisationId: Types.ObjectId, metrics: Metrics) {
  return { ...dashboard(role, metrics), organisationId: organisationId.toHexString() };
}

interface OrganisationCountRow {
  _id: { type: typeof ORGANISATION_TYPES[number]; status: typeof ORGANISATION_STATUSES[number] };
  count: number;
}

export async function adminDashboard() {
  const [users, organisations, products, passports, evidence, certifications] = await Promise.all([
    groupCounts(User),
    Organisation.aggregate<OrganisationCountRow>([
      { $group: { _id: { type: '$type', status: '$status' }, count: { $sum: 1 } } },
    ]),
    Product.countDocuments({}),
    groupCounts(DigitalProductPassport),
    groupCounts(Evidence),
    groupCounts(Certification),
  ]);
  const userCount = countLookup(users);
  const passportCount = countLookup(passports);
  const evidenceCount = countLookup(evidence);
  const certificationCount = countLookup(certifications);
  return dashboard('admin', {
    users: { total: sumCounts(users), active: userCount('active'), pendingActivation: userCount('pending') },
    organisations: {
      total: sumCounts(organisations),
      byType: Object.fromEntries(ORGANISATION_TYPES.map(type => [type,
        sumCounts(organisations.filter(row => row._id.type === type))])),
      byStatus: Object.fromEntries(ORGANISATION_STATUSES.map(status => [status,
        sumCounts(organisations.filter(row => row._id.status === status))])),
    },
    products: { total: products },
    passports: { published: passportCount('published'), withdrawn: passportCount('withdrawn') },
    evidence: {
      pendingReview: evidenceCount('pending_review'), approved: evidenceCount('approved'),
      rejected: evidenceCount('rejected'), revoked: evidenceCount('revoked'), withdrawn: evidenceCount('withdrawn'),
    },
    certifications: {
      pendingReview: certificationCount('pending_review'), verifiedRecords: certificationCount('verified'),
      rejected: certificationCount('rejected'), revoked: certificationCount('revoked'),
    },
  });
}

type RecentEvent = Pick<SupplyChainEventRecord, 'type' | 'status' | 'recordedAt' | 'occurredAt'>;

export async function manufacturerDashboard(organisationId: Types.ObjectId) {
  const scope = { manufacturerOrganisationId: organisationId };
  const now = new Date();
  const [products, relationships, sourcing, evidence, certifications, passports, events] = await Promise.all([
    groupCounts(Product, scope),
    groupCounts(SupplierRelationship, scope),
    MaterialSourcing.countDocuments(scope),
    Evidence.countDocuments({ ...scope, status: 'pending_review', reviewRequestedAt: { $exists: true } }),
    Certification.countDocuments({ ...scope, status: 'verified', expiryDate: { $gt: now } }),
    groupCounts(DigitalProductPassport, scope),
    SupplyChainEvent.aggregate<RecentEvent>([
      { $match: scope },
      { $sort: { recordedAt: -1, _id: -1 } },
      { $limit: recentLimit },
      { $project: { _id: 0, type: 1, status: 1, recordedAt: 1, occurredAt: 1 } },
    ]),
  ]);
  const productCount = countLookup(products);
  const relationshipCount = countLookup(relationships);
  const passportCount = countLookup(passports);
  return {
    ...tenantDashboard('manufacturer', organisationId, {
      products: {
        total: sumCounts(products), draft: productCount('draft'),
        readyForReview: productCount('ready_for_review'), archived: productCount('archived'),
      },
      supplierRelationships: { pendingInvitations: relationshipCount('pending'), active: relationshipCount('active') },
      materialSourcingRecords: sourcing,
      evidenceAwaitingReview: evidence,
      verifiedCertifications: certifications,
      passports: { published: passportCount('published'), withdrawn: passportCount('withdrawn') },
    }),
    recentActivity: events.map(({ type, status, recordedAt, occurredAt }) => ({ type, status, recordedAt, occurredAt })),
  };
}

type RelationshipActivity = { status: SupplierRelationshipRecord['status']; occurredAt: Date };

export async function supplierDashboard(organisationId: Types.ObjectId) {
  const scope = { supplierOrganisationId: organisationId };
  const [relationships, sourcing, events, activity] = await Promise.all([
    groupCounts(SupplierRelationship, scope),
    SupplierRelationship.aggregate<{ count: number }>([
      { $match: scope },
      { $lookup: {
        from: MaterialSourcing.collection.name, localField: '_id', foreignField: 'supplierRelationshipId',
        let: { manufacturer: '$manufacturerOrganisationId' },
        pipeline: [
          { $match: { $expr: { $eq: ['$manufacturerOrganisationId', '$$manufacturer'] } } },
          { $count: 'count' },
        ],
        as: 'sourcing',
      } },
      { $unwind: '$sourcing' },
      { $group: { _id: null, count: { $sum: '$sourcing.count' } } },
    ]),
    SupplyChainEvent.countDocuments({ recordedByOrganisationId: organisationId }),
    SupplierRelationship.aggregate<RelationshipActivity>([
      { $match: scope },
      { $project: {
        _id: 0, status: 1, occurredAt: { $ifNull: ['$revokedAt', { $ifNull: ['$decidedAt', '$createdAt'] }] },
      } },
      { $sort: { occurredAt: -1, status: 1 } },
      { $limit: recentLimit },
    ]),
  ]);
  const count = countLookup(relationships);
  return {
    ...tenantDashboard('supplier', organisationId, {
      manufacturerRelationships: {
        pendingInvitations: count('pending'), active: count('active'), rejected: count('rejected'), revoked: count('revoked'),
      },
      materialSourcingRecords: sourcing[0]?.count ?? 0,
      submittedSupplyChainEvents: events,
    }),
    recentActivity: activity.map(({ status, occurredAt }) => ({ type: 'manufacturer_relationship' as const, status, occurredAt })),
  };
}

function assignedReviewCounts(organisationId: Types.ObjectId, collection: string,
  reviewMatch: Record<string, unknown>, status: unknown = '$status') {
  // This follows the review routes: a live grant must name the exact product and its active manufacturer.
  return CertifierAssignment.aggregate<CountRow>([
    { $match: { certifierOrganisationId: organisationId, active: true } },
    { $lookup: {
      from: Organisation.collection.name, localField: 'manufacturerOrganisationId', foreignField: '_id',
      pipeline: [{ $match: { type: 'manufacturer', status: 'active' } }, { $project: { _id: 1 } }],
      as: 'manufacturer',
    } },
    { $unwind: '$manufacturer' },
    { $lookup: {
      from: Product.collection.name, localField: 'productId', foreignField: '_id',
      let: { manufacturer: '$manufacturerOrganisationId' },
      pipeline: [
        { $match: { $expr: { $eq: ['$manufacturerOrganisationId', '$$manufacturer'] } } },
        { $project: { _id: 1 } },
      ],
      as: 'product',
    } },
    { $unwind: '$product' },
    { $lookup: {
      from: collection, localField: 'productId', foreignField: 'productId',
      let: { manufacturer: '$manufacturerOrganisationId' },
      pipeline: [
        { $match: { ...reviewMatch, $expr: { $eq: ['$manufacturerOrganisationId', '$$manufacturer'] } } },
        { $group: { _id: status, count: { $sum: 1 } } },
      ],
      as: 'reviews',
    } },
    { $unwind: '$reviews' },
    { $group: { _id: '$reviews._id', count: { $sum: '$reviews.count' } } },
  ]);
}

export async function certifierDashboard(organisationId: Types.ObjectId) {
  const now = new Date();
  const [evidence, certifications] = await Promise.all([
    assignedReviewCounts(organisationId, Evidence.collection.name, { $or: [
      { status: 'pending_review', reviewRequestedAt: { $exists: true } },
      { status: { $in: ['approved', 'rejected', 'revoked'] }, reviewerOrganisationId: organisationId },
    ] }),
    assignedReviewCounts(organisationId, Certification.collection.name, { issuerOrganisationId: organisationId }, {
      $cond: [{ $and: [{ $eq: ['$status', 'verified'] }, { $lte: ['$expiryDate', now] }] }, 'expired', '$status'],
    }),
  ]);
  const evidenceCount = countLookup(evidence);
  const certificationCount = countLookup(certifications);
  const evidencePending = evidenceCount('pending_review');
  const certificationsPending = certificationCount('pending_review');
  const evidenceCompleted = evidenceCount('approved') + evidenceCount('rejected') + evidenceCount('revoked');
  const verified = certificationCount('verified');
  const rejected = certificationCount('rejected');
  const revoked = certificationCount('revoked');
  const expired = certificationCount('expired');
  return tenantDashboard('certifier', organisationId, {
    pendingReviews: { evidence: evidencePending, certifications: certificationsPending },
    completedReviewDecisions: { evidence: evidenceCompleted, certifications: verified + rejected + revoked + expired },
    certifications: { verified, rejected, revoked, expired },
  });
}

export async function retailerDashboard(organisationId: Types.ObjectId) {
  const organisation = await Organisation.findOne({ _id: organisationId, type: 'retailer', status: 'active' })
    .select('name country -_id').lean<{ name: string; country: string }>();
  if (!organisation) throw new AuthError(403, 'Access denied.');
  const activeRetailerMemberships = await Membership.countDocuments({ organisationId, role: 'retailer', status: 'active' });
  return {
    ...tenantDashboard('retailer', organisationId, { activeRetailerMemberships }),
    profile: { name: organisation.name, country: organisation.country },
  };
}
