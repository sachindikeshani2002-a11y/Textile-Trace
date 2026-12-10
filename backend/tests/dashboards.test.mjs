import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');

const { readAuthConfig, JWT_AUDIENCE, JWT_ISSUER } = await import('../dist/config/auth.js');
const { dashboardHarness, Product, SupplierRelationship, MaterialSourcing, Evidence, Certification, CertifierAssignment,
  DigitalProductPassport, SupplyChainEvent } = await import('./helpers/dashboardHarness.mjs');
const config = readAuthConfig();
const time = day => new Date('2025-03-' + String(day).padStart(2, '0') + 'T00:00:00Z');
const current = new Date('2099-01-01');

function safe(response, status) {
  assert.equal(response.status, status, response.text);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.text,
    /passwordHash|tokenVersion|confidential@example|synthetic-password|Private address|private-evidence|private-note|driver-private|storageKey|reviewComments|publicId/);
  if (status === 403) assert.deepEqual(response.body, { error: { message: 'Access denied.' } });
  return response.body;
}

function summary(response, role, organisation) {
  const result = safe(response, 200);
  assert.equal(result.role, role);
  assert.equal(result.organisationId, organisation?._id.toString());
  assert.ok(Number.isFinite(Date.parse(result.generatedAt)));
  return result;
}

test('platform dashboard counts global collections and returns only aggregates', async t => {
  const h = await dashboardHarness(t, config);
  const admin = h.user({ platformRole: 'platform_admin' });
  const manufacturer = h.organisation();
  const supplier = h.organisation('supplier', { status: 'suspended' });
  h.organisation('retailer', { status: 'pending' });
  h.user();
  h.user({ status: 'pending' });
  h.user({ status: 'suspended' });
  h.seed(Product, { manufacturerOrganisationId: manufacturer._id, status: 'draft' });
  h.seed(Product, { manufacturerOrganisationId: supplier._id, status: 'archived' });
  for (const status of ['draft', 'published', 'published', 'withdrawn']) {
    h.seed(DigitalProductPassport, { status, publicId: 'private-public-id' });
  }
  for (const status of ['pending_review', 'approved', 'rejected', 'revoked', 'withdrawn']) {
    h.seed(Evidence, { status, title: 'private-evidence', storageKey: 'private file' });
  }
  for (const status of ['verified', 'verified', 'revoked', 'rejected', 'pending_review']) {
    h.seed(Certification, { status, reviewComments: 'private-note', expiryDate: time(1) });
  }
  const result = summary(await h.platform(admin), 'admin');
  assert.deepEqual(Object.keys(result).sort(), ['generatedAt', 'metrics', 'role']);
  assert.deepEqual(result.metrics, {
    users: { total: 4, active: 2, pendingActivation: 1 },
    organisations: {
      total: 3, byType: { manufacturer: 1, supplier: 1, certifier: 0, retailer: 1 },
      byStatus: { active: 1, pending: 1, suspended: 1 },
    },
    products: { total: 2 }, passports: { published: 2, withdrawn: 1 },
    evidence: { pendingReview: 1, approved: 1, rejected: 1, revoked: 1, withdrawn: 1 },
    certifications: { pendingReview: 1, verifiedRecords: 2, rejected: 1, revoked: 1 },
  });
});

test('manufacturer dashboard applies manufacturer scope to every metric and limits activity', async t => {
  const h = await dashboardHarness(t, config);
  const owner = h.organisation(), other = h.organisation();
  const actor = h.user();
  h.member(actor, owner);
  const scope = { manufacturerOrganisationId: owner._id };
  const outside = { manufacturerOrganisationId: other._id };
  for (const status of ['draft', 'draft', 'ready_for_review', 'archived']) h.seed(Product, { ...scope, status });
  h.seed(Product, { ...outside, status: 'draft' });
  for (const status of ['pending', 'active', 'active', 'rejected']) h.seed(SupplierRelationship, { ...scope, status });
  h.seed(SupplierRelationship, { ...outside, status: 'pending' });
  h.seed(MaterialSourcing, scope);
  h.seed(MaterialSourcing, outside);
  h.seed(Evidence, { ...scope, status: 'pending_review', reviewRequestedAt: time(1), title: 'private-evidence' });
  h.seed(Evidence, { ...scope, status: 'pending_review' });
  h.seed(Evidence, { ...outside, status: 'pending_review', reviewRequestedAt: time(1) });
  h.seed(Certification, { ...scope, status: 'verified', expiryDate: current });
  h.seed(Certification, { ...scope, status: 'verified', expiryDate: time(1) });
  h.seed(Certification, { ...outside, status: 'verified', expiryDate: current });
  for (const status of ['published', 'withdrawn', 'draft']) h.seed(DigitalProductPassport, { ...scope, status });
  h.seed(DigitalProductPassport, { ...outside, status: 'published' });
  for (let day = 1; day <= 7; day++) h.seed(SupplyChainEvent, {
    ...scope, status: 'recorded', type: 'sourcing', occurredAt: time(day), recordedAt: time(day), notes: 'private-note',
  });
  h.seed(SupplyChainEvent, { ...outside, status: 'recorded', type: 'logistics', occurredAt: time(8), recordedAt: time(8) });

  const result = summary(await h.tenant(actor, owner), 'manufacturer', owner);
  assert.deepEqual(result.metrics, {
    products: { total: 4, draft: 2, readyForReview: 1, archived: 1 },
    supplierRelationships: { pendingInvitations: 1, active: 2 },
    materialSourcingRecords: 1, evidenceAwaitingReview: 1, verifiedCertifications: 1,
    passports: { published: 1, withdrawn: 1 },
  });
  assert.deepEqual(result.recentActivity, [7, 6, 5, 4, 3].map(day => ({
    type: 'sourcing', status: 'recorded', occurredAt: time(day).toISOString(), recordedAt: time(day).toISOString(),
  })));
  for (const query of h.queries) assert.equal(String((query.pipeline?.[0]?.$match ?? query.filter).manufacturerOrganisationId), String(owner._id));
  safe(await h.tenant(actor, other), 403);
});

test('supplier counts only its relationship history, matching sourcing and own event submissions', async t => {
  const h = await dashboardHarness(t, config);
  const supplier = h.organisation('supplier'), otherSupplier = h.organisation('supplier');
  const manufacturer = h.organisation(), otherManufacturer = h.organisation();
  const actor = h.user();
  h.member(actor, supplier);
  const scope = { supplierOrganisationId: supplier._id, manufacturerOrganisationId: manufacturer._id };
  h.seed(SupplierRelationship, { ...scope, status: 'pending', createdAt: time(1) });
  const active = h.seed(SupplierRelationship, { ...scope, status: 'active', createdAt: time(1), decidedAt: time(4) });
  h.seed(SupplierRelationship, { ...scope, status: 'rejected', createdAt: time(1), decidedAt: time(3) });
  const revoked = h.seed(SupplierRelationship, {
    ...scope, status: 'revoked', createdAt: time(1), decidedAt: time(2), revokedAt: time(5), updatedAt: time(6),
  });
  const foreign = h.seed(SupplierRelationship, { ...scope, supplierOrganisationId: otherSupplier._id, status: 'active', createdAt: time(6) });
  for (const id of [active._id, revoked._id, foreign._id]) h.seed(MaterialSourcing, {
    supplierRelationshipId: id, manufacturerOrganisationId: manufacturer._id,
  });
  h.seed(MaterialSourcing, { supplierRelationshipId: active._id, manufacturerOrganisationId: otherManufacturer._id });
  h.seed(SupplyChainEvent, { recordedByOrganisationId: supplier._id, status: 'recorded' });
  h.seed(SupplyChainEvent, { recordedByOrganisationId: supplier._id, status: 'voided' });
  h.seed(SupplyChainEvent, { recordedByOrganisationId: otherSupplier._id, status: 'recorded' });
  const result = summary(await h.tenant(actor, supplier), 'supplier', supplier);
  assert.deepEqual(result.metrics, {
    manufacturerRelationships: { pendingInvitations: 1, active: 1, rejected: 1, revoked: 1 },
    materialSourcingRecords: 2, submittedSupplyChainEvents: 2,
  });
  assert.deepEqual(result.recentActivity, [['revoked', 5], ['active', 4], ['rejected', 3], ['pending', 1]].map(([status, day]) => ({
    type: 'manufacturer_relationship', status, occurredAt: time(day).toISOString(),
  })));
  safe(await h.tenant(actor, otherSupplier), 403);
});

test('certifier counts use exact live assignments, evidence reviewer and named issuer', async t => {
  const h = await dashboardHarness(t, config);
  const certifier = h.organisation('certifier'), otherCertifier = h.organisation('certifier');
  const owner = h.organisation(), anotherOwner = h.organisation(), inactiveOwner = h.organisation('manufacturer', { status: 'suspended' });
  const actor = h.user();
  h.member(actor, certifier);
  const scope = { manufacturerOrganisationId: owner._id };
  const product = h.seed(Product, scope), inactiveGrantProduct = h.seed(Product, scope);
  const unassigned = h.seed(Product, scope), mismatched = h.seed(Product, { manufacturerOrganisationId: anotherOwner._id });
  const inactiveProduct = h.seed(Product, { manufacturerOrganisationId: inactiveOwner._id });
  const issuer = { issuerOrganisationId: certifier._id };
  const assign = (target, active = true, extra = {}) => h.seed(CertifierAssignment, {
    ...scope, productId: target._id, certifierOrganisationId: certifier._id, active, ...extra,
  });
  const granted = assign(product);
  assign(inactiveGrantProduct, false);
  assign(unassigned, true, { certifierOrganisationId: otherCertifier._id });
  assign(mismatched);
  assign(inactiveProduct, true, { manufacturerOrganisationId: inactiveOwner._id });
  assign({ _id: h.organisation()._id });
  const recordScope = { ...scope, productId: product._id };
  const evidence = (status, extra = {}) => h.seed(Evidence, { ...recordScope, status, ...extra });
  evidence('pending_review', { reviewRequestedAt: time(1) });
  evidence('pending_review');
  for (const status of ['approved', 'rejected', 'revoked']) {
    evidence(status, { reviewerOrganisationId: certifier._id });
  }
  evidence('approved', { reviewerOrganisationId: otherCertifier._id });
  evidence('withdrawn', { reviewRequestedAt: time(1) });
  const claim = (status, expiryDate, extra = {}) => h.seed(Certification, { ...recordScope, ...issuer, status, expiryDate, ...extra });
  claim('pending_review', current);
  claim('verified', current);
  claim('verified', time(1));
  claim('rejected', current);
  claim('revoked', time(1));
  claim('verified', current, { issuerOrganisationId: otherCertifier._id });
  for (const target of [inactiveGrantProduct, unassigned, mismatched, inactiveProduct]) {
    for (const manufacturerOrganisationId of [owner._id, target.manufacturerOrganisationId]) {
      const foreign = { manufacturerOrganisationId, productId: target._id };
      evidence('pending_review', { ...foreign, reviewRequestedAt: time(1) });
      claim('verified', current, foreign);
    }
  }
  evidence('pending_review', { manufacturerOrganisationId: anotherOwner._id, reviewRequestedAt: time(1) });
  claim('verified', current, { manufacturerOrganisationId: anotherOwner._id });
  const metrics = summary(await h.tenant(actor, certifier), 'certifier', certifier).metrics;
  assert.deepEqual(metrics, {
    pendingReviews: { evidence: 1, certifications: 1 }, completedReviewDecisions: { evidence: 3, certifications: 4 },
    certifications: { verified: 1, rejected: 1, revoked: 1, expired: 1 },
  });
  granted.active = false;
  const after = summary(await h.tenant(actor, certifier), 'certifier', certifier).metrics;
  assert.deepEqual(after, {
    pendingReviews: { evidence: 0, certifications: 0 }, completedReviewDecisions: { evidence: 0, certifications: 0 },
    certifications: { verified: 0, rejected: 0, revoked: 0, expired: 0 },
  });
});

test('retailer dashboard returns own profile and active retailer membership aggregate only', async t => {
  const h = await dashboardHarness(t, config);
  const shop = h.organisation('retailer'), other = h.organisation('retailer');
  const actor = h.user();
  h.member(actor, shop);
  h.member(h.user(), shop);
  h.member(h.user(), shop, 'retailer', 'pending');
  h.member(h.user(), shop, 'organization_admin');
  h.member(h.user(), other);
  h.seed(DigitalProductPassport, { status: 'published', publicId: 'private-public-id' });
  h.seed(Product, { status: 'draft' });
  const result = summary(await h.tenant(actor, shop), 'retailer', shop);
  assert.deepEqual(result.metrics, { activeRetailerMemberships: 2 });
  assert.deepEqual(result.profile, { name: shop.name, country: shop.country });
  assert.deepEqual(Object.keys(result).sort(), ['generatedAt', 'metrics', 'organisationId', 'profile', 'role']);
  assert.deepEqual(h.queries.map(query => query.model), ['Membership']);
  safe(await h.tenant(actor, other), 403);
});

test('dashboard access uses active stored roles, organisation types and tenant membership', async t => {
  const h = await dashboardHarness(t, config);
  const maker = h.organisation(), maker2 = h.organisation(), supplier = h.organisation('supplier');
  const actor = h.user(), admin = h.user({ platformRole: 'platform_admin' });
  const membership = h.member(actor, maker);
  h.member(actor, supplier);
  h.member(actor, maker2, 'manufacturer', 'pending');
  safe(await h.platform(actor, { token: undefined }), 401);
  safe(await h.tenant(actor, maker, 'manufacturer', { token: undefined }), 401);
  safe(await h.platform(actor), 403);
  safe(await h.tenant(admin, maker), 403);
  safe(await h.tenant(actor, maker2), 403);
  safe(await h.tenant(actor, supplier, 'manufacturer'), 403);
  safe(await h.tenant(actor, maker, 'supplier'), 403);
  safe(await h.tenant(actor, { _id: 'not-an-id', type: 'manufacturer' }), 400);
  const wrongType = h.organisation('supplier');
  h.member(actor, wrongType, 'manufacturer');
  safe(await h.tenant(actor, wrongType, 'manufacturer'), 403);
  const orgAdmin = h.user();
  h.member(orgAdmin, maker, 'organization_admin');
  safe(await h.tenant(orgAdmin, maker), 403);
  const forgedRole = jwt.sign({ platformRole: 'platform_admin', role: 'manufacturer', tokenVersion: 0 }, config.secret, {
    algorithm: 'HS256', subject: String(actor._id), issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 60,
  });
  safe(await h.platform(actor, { token: forgedRole, headers: { 'X-Role': 'platform_admin' } }), 403);
  safe(await h.tenant(actor, supplier, 'manufacturer', { token: forgedRole }), 403);
  safe(await h.platform(actor, { token: forgedRole + 'tampered' }), 401);
  safe(await h.tenant(actor, maker, 'manufacturer?role=platform_admin'), 400);
  safe(await h.tenant(actor, maker, 'manufacturer?organisationId[$ne]=x'), 400);
  summary(await h.tenant(actor, maker), 'manufacturer', maker);
  summary(await h.tenant(actor, supplier), 'supplier', supplier);
  membership.status = 'revoked';
  safe(await h.tenant(actor, maker), 403);
  maker.status = 'suspended';
  membership.status = 'active';
  safe(await h.tenant(actor, maker), 403);
  actor.status = 'suspended';
  safe(await h.tenant(actor, supplier), 401);
  admin.platformRole = 'user';
  safe(await h.platform(admin), 403);
  admin.status = 'suspended';
  safe(await h.platform(admin), 401);
});

test('empty dashboard collections produce actual zeros and DB failures stay generic', async t => {
  const h = await dashboardHarness(t, config);
  const actor = h.user({ platformRole: 'platform_admin' });
  const maker = h.organisation(), supplier = h.organisation('supplier');
  h.member(actor, maker);
  h.member(actor, supplier);
  const admin = summary(await h.platform(actor), 'admin');
  assert.deepEqual(admin.metrics.passports, { published: 0, withdrawn: 0 });
  assert.deepEqual(admin.metrics.evidence, { pendingReview: 0, approved: 0, rejected: 0, revoked: 0, withdrawn: 0 });
  const manufacture = summary(await h.tenant(actor, maker), 'manufacturer', maker);
  assert.deepEqual(manufacture.metrics.products, { total: 0, draft: 0, readyForReview: 0, archived: 0 });
  assert.deepEqual(manufacture.recentActivity, []);
  const supply = summary(await h.tenant(actor, supplier), 'supplier', supplier);
  assert.equal(supply.metrics.materialSourcingRecords, 0);
  assert.deepEqual(supply.recentActivity, []);
  t.mock.method(Product.collection, 'aggregate', () => { throw new Error('driver-private'); });
  assert.deepEqual(safe(await h.tenant(actor, maker), 500), { error: { message: 'Internal server error.' } });
  t.mock.method(Product.collection, 'countDocuments', async () => { throw new Error('driver-private'); });
  assert.deepEqual(safe(await h.platform(actor), 500), { error: { message: 'Internal server error.' } });
});
