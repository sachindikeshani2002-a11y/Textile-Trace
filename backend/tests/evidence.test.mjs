import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { supplierHarness } = await import('./helpers/supplierHarness.mjs');
const { readAuthConfig } = await import('../dist/config/auth.js');
const { createEvidenceRoutes } = await import('../dist/routes/evidenceRoutes.js');
const { Evidence } = await import('../dist/models/Evidence.js');
const { Certification } = await import('../dist/models/Certification.js');
const { CertifierAssignment } = await import('../dist/models/CertifierAssignment.js');
const config = readAuthConfig();
const oid = () => new mongoose.Types.ObjectId().toString();
const submission = {
  title: 'Cotton declaration', type: 'material_declaration',
  document: { fileName: 'cotton-declaration.pdf', mediaType: 'application/pdf', sizeBytes: 2048 },
};

function safe(response, status) {
  assert.equal(response.status, status, response.text);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.text, /passwordHash|tokenVersion|__v|storageKey|private@example|synthetic-driver-secret/);
  return response.body;
}

async function setup(t) {
  const evidence = new Map(), certifications = new Map(), assignments = new Map();
  const h = await supplierHarness(t, config, {
    additionalModels: [[Evidence, evidence], [Certification, certifications], [CertifierAssignment, assignments]],
    configureApp(app) {
      app.use('/api/v1/organisations/:organisationId/products/:productId', createEvidenceRoutes(config));
    },
  });
  const manufacturer = h.seed();
  const supplier = h.seed('supplier');
  const certifier = h.seed('certifier');
  const outsider = h.seed();
  const product = h.seedProduct(manufacturer);
  const call = (actor, path = '/evidence', options = {}) =>
    h.requestAs(actor, '/products/' + product._id + path, options);
  const submit = (actor = manufacturer, input = submission) => call(actor, '/evidence', { body: input });
  const action = (actor, id, name, body) => call(actor, '/evidence/' + id + '/' + name, { method: 'POST', body });
  const decide = (id, decision, actor = certifier) => action(actor, id, 'review', { decision, comments: 'Dummy review' });
  const assign = (actor = certifier, owner = manufacturer) => {
    const assignment = new CertifierAssignment({
      productId: product._id, manufacturerOrganisationId: owner.organisation._id, certifierOrganisationId: actor.organisation._id,
      active: true, __v: 0,
    }).toObject();
    assignments.set(String(assignment._id), assignment);
    return assignment;
  };
  const claim = (ids, overrides = {}) => call(manufacturer, '/certifications', { body: {
    issuerOrganisationId: String(certifier.organisation._id), standard: 'Dummy standard',
    certificateIdentifier: 'EXAMPLE-001', evidenceIds: ids,
    issueDate: '2020-01-01', expiryDate: '2099-01-01', ...overrides,
  } });
  const verify = (id, decision = 'verify', actor = certifier) =>
    call(actor, '/certifications/' + id + '/review', { body: { decision } });
  return { h, evidence, certifications, assignments, manufacturer, supplier, certifier, outsider, product, call, submit, action, decide, assign, claim, verify };
}

test('evidence is private and its metadata and identifiers are strictly validated', async t => {
  const { h, evidence, manufacturer, outsider, product, submit, call } = await setup(t);
  safe(await call(manufacturer, '/evidence', { token: undefined }), 401);
  const admin = h.seed('manufacturer', 'organization_admin', { user: { platformRole: 'platform_admin' } });
  safe(await call(admin), 403);
  safe(await h.request(manufacturer.path + '/products/' + product._id + '/evidence', { token: admin.token }), 403);
  safe(await submit(outsider), 404);
  safe(await h.requestAs(manufacturer, '/products/invalid/evidence'), 400);
  safe(await call(manufacturer, '/evidence/invalid'), 400);
  safe(await call(manufacturer, '/evidence?status[$ne]=revoked'), 400);
  for (const input of [
    { ...submission, status: 'approved' },
    { ...submission, submittedBy: oid() },
    { ...submission, manufacturerOrganisationId: oid() },
    { ...submission, reviewerOrganisationId: oid() },
    { ...submission, materialSourcingId: { $ne: null } },
    { ...submission, title: { $set: 'Fake' } },
    { ...submission, constructor: {} },
    JSON.parse('{"__proto__":{"status":"approved"}}'),
    ...[
      { fileName: '../report.pdf' }, { fileName: 'https://files.invalid/report.pdf' },
      { fileName: 'report.pdf.exe' }, { fileName: 'report.pdf\n' },
      { mediaType: 'text/html' }, { sizeBytes: 10485761 }, { sizeBytes: '12' },
      { storageKey: 'private' }, { data: 'fake-content' },
    ].map(fields => ({ ...submission, document: { ...submission.document, ...fields } })),
  ]) safe(await submit(manufacturer, input), 400);
  const { evidence: item } = safe(await submit(), 201);
  assert.equal(item.status, 'pending_review');
  assert.equal(item.submittedBy, String(manufacturer.user._id));
  assert.deepEqual(item.document, { ...submission.document, availability: 'metadata_only' });
  evidence.get(item.id).document.storageKey = 'synthetic-driver-secret';
  safe(await call(outsider, '/evidence/' + item.id), 404);
  assert.deepEqual(safe(await call(outsider), 200).evidence, []);
  safe(await call(manufacturer, '/evidence/' + item.id), 200);
  assert.equal(safe(await call(manufacturer, '/evidence?page=1&limit=1'), 200).pagination.total, 1);
  t.mock.method(Evidence.collection, 'findOne', async () => { throw new Error('synthetic-driver-secret'); });
  assert.deepEqual(safe(await call(manufacturer, '/evidence/' + item.id), 500), { error: { message: 'Internal server error.' } });
});

test('supplier submissions require matching active relationships and product sourcing', async t => {
  const { h, manufacturer, supplier, outsider, product, submit, call } = await setup(t);
  const relationship = h.seedRelationship(manufacturer, supplier, 'active');
  const { sourcing } = safe(await call(manufacturer, '/material-sourcing', { body: {
    supplierRelationshipId: String(relationship._id), materialName: product.materials[0].name,
  } }), 201);
  const data = { ...submission, materialSourcingId: sourcing.id, supplierRelationshipId: String(relationship._id) };
  safe(await submit(supplier), 400);
  safe(await submit(supplier, { ...data, materialSourcingId: oid() }), 404);
  safe(await submit(h.seed('supplier'), data), 404);
  safe(await submit(outsider, data), 404);
  const { evidence: item } = safe(await submit(supplier, data), 201);
  assert.equal(item.manufacturerOrganisationId, String(manufacturer.organisation._id));
  safe(await call(manufacturer, '/evidence/' + item.id), 200);
  safe(await call(manufacturer, '/evidence/' + item.id, { method: 'PATCH', body: { title: 'Other tenant edit' } }), 404);
  safe(await call(supplier, '/evidence/' + item.id), 200);
  h.relationships.get(String(relationship._id)).status = 'revoked';
  safe(await submit(supplier, data), 404);
});

test('evidence transitions enforce review requests, assignment, independence and a single final decision', async t => {
  const { h, assignments, manufacturer, outsider, certifier, submit, call, action, decide, assign } = await setup(t);
  const id = safe(await submit(), 201).evidence.id;
  safe(await call(manufacturer, '/evidence/' + id, { method: 'PATCH', body: { title: 'Edited' } }), 200);
  safe(await decide(id, 'approve'), 404);
  const assignment = assign();
  safe(await call(certifier, '/evidence/' + id), 404);
  safe(await decide(id, 'approve'), 404);
  safe(await action(outsider, id, 'request-review'), 404);
  safe(await action(manufacturer, id, 'request-review'), 200);
  assert.equal(safe(await call(certifier), 200).evidence.length, 1);
  safe(await action(manufacturer, id, 'request-review'), 409);
  safe(await call(manufacturer, '/evidence/' + id, { method: 'PATCH', body: { title: 'Locked' } }), 409);
  safe(await decide(id, 'approve', manufacturer), 403);
  const otherCertifier = h.seed('certifier');
  assign(otherCertifier, outsider);
  safe(await decide(id, 'approve', otherCertifier), 404);
  assignments.get(String(assignment._id)).active = false;
  safe(await decide(id, 'approve'), 404);
  assignments.get(String(assignment._id)).active = true;
  const self = h.seed('certifier', 'certifier', { user: { _id: manufacturer.user._id } });
  assign(self);
  safe(await decide(id, 'approve', self), 403);
  const decisions = await Promise.all([decide(id, 'approve'), decide(id, 'reject')]);
  assert.deepEqual(decisions.map(value => value.status).sort(), [200, 409]);
  const reviewed = safe(await call(manufacturer, '/evidence/' + id), 200).evidence;
  assert.equal(reviewed.reviewedBy, String(certifier.user._id));
  assert.ok(reviewed.reviewedAt);
  safe(await action(manufacturer, id, 'withdraw'), 409);
  if (reviewed.status === 'approved') {
    const revoked = safe(await decide(id, 'revoke'), 200).evidence;
    assert.equal(revoked.status, 'revoked');
    assert.equal(revoked.reviewedAt, reviewed.reviewedAt);
    assert.ok(revoked.revokedAt);
  } else {
    assert.equal(reviewed.status, 'rejected');
    safe(await decide(id, 'approve'), 409);
  }
  const rejectedId = safe(await submit(), 201).evidence.id;
  safe(await action(manufacturer, rejectedId, 'request-review'), 200);
  assert.equal(safe(await decide(rejectedId, 'reject'), 200).evidence.status, 'rejected');
  const approvedId = safe(await submit(), 201).evidence.id;
  safe(await action(manufacturer, approvedId, 'request-review'), 200);
  assert.equal(safe(await decide(approvedId, 'approve'), 200).evidence.status, 'approved');
  assert.equal(safe(await decide(approvedId, 'revoke'), 200).evidence.status, 'revoked');
  const withdrawnId = safe(await submit(), 201).evidence.id;
  safe(await action(manufacturer, withdrawnId, 'request-review'), 200);
  assert.equal(safe(await action(manufacturer, withdrawnId, 'withdraw'), 200).evidence.status, 'withdrawn');
  safe(await decide(withdrawnId, 'approve'), 409);
});

test('certification requires an independent assigned issuer and currently approved supporting evidence', async t => {
  const { h, certifications, manufacturer, supplier, certifier, outsider, submit, call, action, decide, assign, claim, verify } = await setup(t);
  const evidenceId = safe(await submit(), 201).evidence.id;
  safe(await claim([oid()]), 404);
  safe(await claim([evidenceId, evidenceId]), 400);
  safe(await claim([{ $ne: null }]), 400);
  safe(await claim([evidenceId], { issueDate: '2020-02-30' }), 400);
  safe(await claim([evidenceId], { status: 'verified' }), 400);
  safe(await claim([evidenceId], { issuerOrganisationId: String(manufacturer.organisation._id) }), 404);
  safe(await call(supplier, '/certifications'), 403);
  const item = safe(await claim([evidenceId]), 201).certification;
  assert.equal(item.status, 'pending_review');
  safe(await call(outsider, '/certifications/' + item.id), 404);
  safe(await verify(item.id, 'verify', manufacturer), 403);
  safe(await verify(item.id), 404);
  assign();
  const claimantAsCertifier = h.seed('certifier', 'certifier', {
    user: { _id: manufacturer.user._id }, organisation: { _id: certifier.organisation._id },
  });
  safe(await verify(item.id, 'reject', claimantAsCertifier), 403);
  const otherCertifier = h.seed('certifier');
  assign(otherCertifier);
  safe(await verify(item.id, 'verify', otherCertifier), 404);
  safe(await verify(item.id), 409);
  safe(await action(manufacturer, evidenceId, 'request-review'), 200);
  safe(await decide(evidenceId, 'approve'), 200);
  const results = await Promise.all([verify(item.id), verify(item.id)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const verified = safe(await call(certifier, '/certifications/' + item.id), 200).certification;
  assert.equal(verified.status, 'verified');
  assert.equal(verified.reviewedBy, String(certifier.user._id));
  assert.ok(verified.reviewedAt);
  assert.equal(safe(await call(manufacturer, '/certifications'), 200).certifications.length, 1);
  const record = certifications.get(item.id);
  record.expiryDate = new Date('2021-01-01');
  assert.equal(safe(await call(certifier, '/certifications/' + item.id), 200).certification.status, 'expired');
  assert.equal(safe(await verify(item.id, 'revoke'), 200).certification.status, 'revoked');
  const pending = safe(await claim([evidenceId]), 201).certification;
  safe(await decide(evidenceId, 'revoke'), 200);
  safe(await verify(pending.id), 409);
  assert.equal(safe(await verify(pending.id, 'reject'), 200).certification.status, 'rejected');
  safe(await verify(pending.id, 'revoke'), 409);
});
