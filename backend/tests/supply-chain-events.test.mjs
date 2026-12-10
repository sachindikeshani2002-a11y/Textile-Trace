import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');

const { supplierHarness } = await import('./helpers/supplierHarness.mjs');
const { readAuthConfig } = await import('../dist/config/auth.js');
const { createSupplyChainEventRoutes } = await import('../dist/routes/supplyChainEventRoutes.js');
const { SupplyChainEvent } = await import('../dist/models/SupplyChainEvent.js');
const { Evidence } = await import('../dist/models/Evidence.js');
const config = readAuthConfig();

const oid = () => new mongoose.Types.ObjectId().toString();
const input = { type: 'sourcing', occurredAt: '2024-03-15T09:00:00Z', country: 'Sri Lanka',
  location: 'Kandy', notes: 'Recorded fibre sourcing.' };

function safe(response, status) {
  assert.equal(response.status, status, response.text);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.text, /__v|passwordHash|tokenVersion|synthetic-driver-secret|private@example/);
  return response.body;
}

async function setup(t) {
  const events = new Map();
  const evidence = new Map();
  const h = await supplierHarness(t, config, {
    additionalModels: [[SupplyChainEvent, events], [Evidence, evidence]],
    configureApp(app) {
      app.use('/api/v1/organisations/:organisationId/products/:productId/supply-chain-events', createSupplyChainEventRoutes(config));
    },
  });
  const owner = h.seed();
  const supplier = h.seed('supplier');
  const other = h.seed();
  const product = h.seedProduct(owner);
  const path = '/products/' + product._id + '/supply-chain-events';
  const request = (actor, suffix = '', options = {}) => h.requestAs(actor, path + suffix, options);
  const create = (actor = owner, body = input) => request(actor, '', { body });
  const voidEvent = (actor, id, body = { reason: 'Incorrect entry' }) => request(actor, '/' + id + '/void', { body });
  const createSourcing = async () => {
    const relationship = h.seedRelationship(owner, supplier, 'active');
    const { sourcing } = safe(await h.requestAs(owner, '/products/' + product._id + '/material-sourcing', { body: {
      supplierRelationshipId: String(relationship._id), materialName: product.materials[0].name,
    } }), 201);
    return { supplierRelationshipId: String(relationship._id), materialSourcingId: sourcing.id };
  };
  const seedEvidence = (actor, manufacturer = owner, evidenceProduct = product, status = 'approved') => {
    const doc = new Evidence({ productId: evidenceProduct._id, manufacturerOrganisationId: manufacturer.organisation._id,
      submittedBy: actor.user._id, submittedByOrganisationId: actor.organisation._id,
      title: 'Dummy evidence', type: 'material_declaration', status,
      document: { fileName: 'dummy.pdf', mediaType: 'application/pdf', sizeBytes: 50 },
    }).toObject();
    evidence.set(String(doc._id), doc);
    return String(doc._id);
  };
  return { h, events, owner, supplier, other, product, path, request, create, voidEvent, createSourcing, seedEvidence };
}

test('manufacturer records and filters a private timeline ordered by occurrence and ID', async t => {
  const { h, owner, other, product, request, create, seedEvidence } = await setup(t);
  const evidenceId = seedEvidence(owner);
  const first = safe(await create(owner, { ...input, evidenceId }), 201).event;
  const second = safe(await create(owner, { ...input, type: 'packaging' }), 201).event;
  const earlier = safe(await create(owner, { ...input, occurredAt: '2024-01-01T00:00:00.000Z' }), 201).event;
  assert.equal(first.recordedBy, String(owner.user._id));
  assert.equal(first.recordedByOrganisationId, String(owner.organisation._id));
  assert.equal(first.manufacturerOrganisationId, String(owner.organisation._id));
  assert.equal(first.productId, String(product._id));
  assert.equal(first.evidenceId, evidenceId);
  assert.equal(first.status, 'recorded');
  assert.ok(first.recordedAt);
  const list = safe(await request(owner, '?limit=2'), 200);
  assert.deepEqual(list.events.map(event => event.id), [second.id, first.id]);
  assert.deepEqual(list.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });
  assert.equal(safe(await request(owner, '?page=2&limit=2'), 200).events[0].id, earlier.id);
  assert.deepEqual(safe(await request(owner, '?type=packaging'), 200).events.map(event => event.id), [second.id]);
  assert.equal(safe(await request(owner, '/' + first.id), 200).event.id, first.id);
  safe(await request(owner, '/' + first.id, { token: undefined }), 401);
  safe(await request(other, '/' + first.id), 404);
  assert.deepEqual(safe(await request(other), 200).events, []);
  safe(await create(other), 404);
  for (const role of ['retailer', 'certifier', 'organization_admin']) {
    safe(await request(h.seed('manufacturer', role)), 403);
  }
  safe(await request(h.seed('supplier', 'manufacturer')), 403);
  const admin = h.seed('manufacturer', 'manufacturer', { user: { platformRole: 'platform_admin' } });
  safe(await request(owner, '', { token: admin.token }), 403);
});

test('event validation and lookups reject unsafe fields, IDs and out-of-scope evidence', async t => {
  const { h, owner, other, product, path, request, create, voidEvent, seedEvidence } = await setup(t);
  const payloads = [
    { ...input, status: 'voided' }, { ...input, recordedBy: oid() }, { ...input, manufacturerOrganisationId: oid() },
    { ...input, replacesEventId: oid() }, { ...input, visibility: 'public' }, { ...input, type: 'unknown' },
    { ...input, occurredAt: '2999-01-01T00:00:00Z' }, { ...input, occurredAt: '2024-02-30T00:00:00Z' },
    { ...input, occurredAt: '2024-01-01' }, { ...input, notes: { $ne: 'x' } },
    { ...input, country: 'https://example.invalid' }, { ...input, location: 'x'.repeat(121) },
    { ...input, evidenceId: { $ne: null } }, { ...input, constructor: {} },
    JSON.parse('{"__proto__":{"type":"sourcing"}}'),
  ];
  for (const body of payloads) safe(await create(owner, body), 400);
  for (const query of ['?type[$ne]=sourcing', '?limit=101', '?page=01', '?page=1&page=2', '?type=typo']) {
    safe(await request(owner, query), 400);
  }
  safe(await h.requestAs(owner, path.replace(String(product._id), 'invalid')), 400);
  safe(await request(owner, '/invalid'), 400);
  safe(await voidEvent(owner, 'invalid'), 400);
  safe(await create(owner, { ...input, materialSourcingId: oid() }), 404);
  safe(await create(owner, { ...input, supplierRelationshipId: oid() }), 404);
  for (const evidenceId of [
    oid(), seedEvidence(other, other), seedEvidence(owner, owner, h.seedProduct(owner)),
    seedEvidence(owner, owner, product, 'revoked'),
  ]) safe(await create(owner, { ...input, evidenceId }), 404);
  const event = safe(await create(), 201).event;
  safe(await voidEvent(owner, event.id, { reason: 'Good', voidedBy: oid() }), 400);
  safe(await voidEvent(owner, event.id, { reason: ' ', replacement: input }), 400);
  safe(await voidEvent(owner, event.id, { reason: 'Correction', replacement: { ...input, status: 'recorded' } }), 400);
  t.mock.method(SupplyChainEvent.collection, 'findOne', async () => { throw new Error('synthetic-driver-secret'); });
  assert.deepEqual(safe(await request(owner, '/' + event.id), 500), { error: { message: 'Internal server error.' } });
});

test('supplier contributions require matching active sourcing and stay visible on revocation', async t => {
  const { h, owner, supplier, product, request, create, voidEvent, createSourcing, seedEvidence } = await setup(t);
  const sourcing = await createSourcing();
  const evidenceId = seedEvidence(supplier);
  safe(await create(supplier), 400);
  safe(await create(supplier, { ...input, ...sourcing, type: 'manufacturing' }), 403);
  safe(await create(supplier, { ...input, ...sourcing, materialSourcingId: oid() }), 404);
  safe(await create(h.seed('supplier'), { ...input, ...sourcing }), 404);
  safe(await create(supplier, { ...input, ...sourcing, evidenceId: seedEvidence(owner) }), 404);
  const anotherRelationship = h.seedRelationship(owner, h.seed('supplier'), 'active');
  safe(await create(supplier, { ...input, ...sourcing, supplierRelationshipId: String(anotherRelationship._id) }), 404);
  const wrongProduct = h.seedProduct(owner);
  safe(await h.requestAs(supplier, '/products/' + wrongProduct._id + '/supply-chain-events', { body: { ...input, ...sourcing } }), 404);
  const event = safe(await create(supplier, { ...input, ...sourcing, evidenceId }), 201).event;
  safe(await request(owner, '/' + event.id), 200);
  safe(await voidEvent(owner, event.id), 404);
  const ownerEvent = safe(await create(), 201).event;
  safe(await request(supplier, '/' + ownerEvent.id), 404);
  assert.equal(safe(await request(supplier), 200).events.length, 1);
  const corrected = safe(await voidEvent(supplier, event.id, {
    reason: 'Date correction', replacement: { ...input, ...sourcing, occurredAt: '2024-03-16T09:00:00Z' },
  }), 200).replacement;
  safe(await h.requestAs(owner, '/supplier-relationships/' + sourcing.supplierRelationshipId + '/revoke', { method: 'POST' }), 200);
  safe(await create(supplier, { ...input, ...sourcing }), 404);
  safe(await voidEvent(supplier, corrected.id), 404);
  assert.equal(safe(await request(supplier, '/' + corrected.id), 200).event.replacesEventId, event.id);
  assert.ok(h.queries.some(query => query.model === 'SupplierRelationship' && query.operation === 'update' &&
    query.filter.status === 'active' && query.session === h.session));
  assert.ok(h.queries.some(query => query.model === 'Product' && query.operation === 'update' &&
    String(query.filter._id) === String(product._id) && query.session === h.session));
});

test('one concurrent correction wins, and a failed replacement rolls back voiding', async t => {
  const { h, events, owner, other, request, create, voidEvent } = await setup(t);
  const original = safe(await create(), 201).event;
  safe(await voidEvent(other, original.id), 404);
  const body = { reason: 'Wrong time', replacement: { ...input, occurredAt: '2024-03-17T00:00:00Z' } };
  const failure = t.mock.method(SupplyChainEvent.collection, 'insertOne', async () => {
    throw new Error('synthetic-driver-secret');
  });
  safe(await voidEvent(owner, original.id, body), 500);
  assert.equal(safe(await request(owner, '/' + original.id), 200).event.status, 'recorded');
  failure.mock.restore();

  const responses = await Promise.all([voidEvent(owner, original.id, body), voidEvent(owner, original.id, body)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const { event, replacement } = safe(responses.find(response => response.status === 200), 200);
  assert.equal(events.size, 2);
  assert.equal(event.status, 'voided');
  assert.equal(event.occurredAt, original.occurredAt);
  assert.equal(event.voidReason, 'Wrong time');
  assert.equal(event.voidedBy, String(owner.user._id));
  assert.ok(event.voidedAt);
  assert.equal(event.replacementEventId, replacement.id);
  assert.equal(replacement.replacesEventId, event.id);
  assert.equal(replacement.status, 'recorded');
  assert.ok(h.queries.some(query => query.model === 'SupplyChainEvent' && query.operation === 'update' &&
    query.filter.status === 'recorded' && query.filter.__v === 0 && query.session === h.session));
  safe(await voidEvent(owner, original.id), 409);
  const voided = safe(await voidEvent(owner, replacement.id), 200);
  assert.equal(voided.event.status, 'voided');
  assert.equal(voided.replacement, undefined);
  assert.equal(voided.event.replacesEventId, original.id);
});

test('archived timelines remain readable and reject writes', async t => {
  const { h, owner, product, request, create, voidEvent } = await setup(t);
  const event = safe(await create(), 201).event;
  safe(await h.requestAs(owner, '/products/' + product._id, { method: 'PATCH', body: { status: 'archived' } }), 200);
  safe(await create(), 409);
  safe(await voidEvent(owner, event.id), 409);
  safe(await voidEvent(owner, event.id, { reason: 'Too late', replacement: input }), 409);
  assert.equal(safe(await request(owner), 200).events.length, 1);
  assert.equal(safe(await request(owner, '/' + event.id), 200).event.status, 'recorded');
});

test('a supplier create competing with revocation follows the relationship write order', async t => {
  const { h, events, owner, supplier, create, createSourcing } = await setup(t);
  const sourcing = await createSourcing();
  const revoke = () => h.requestAs(owner, '/supplier-relationships/' + sourcing.supplierRelationshipId + '/revoke', { method: 'POST' });
  // Put the competing single-document update on the transaction double's queue to model committed orders.
  const [created, revoked] = await Promise.all([
    create(supplier, { ...input, ...sourcing }),
    mongoose.connection.transaction(revoke),
  ]);
  safe(revoked, 200);
  assert.ok([201, 404].includes(created.status), created.text);
  assert.equal(events.size, created.status === 201 ? 1 : 0);
  assert.equal(h.relationships.get(sourcing.supplierRelationshipId).status, 'revoked');
  safe(await create(supplier, { ...input, ...sourcing }), 404);
});
