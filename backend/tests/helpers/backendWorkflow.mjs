import assert from 'node:assert/strict';
import { productInput } from './productHarness.mjs';
import { encodeQR } from 'qr';

export const workflowOrigin = 'https://workflow.example.invalid';

function expect(result, status) {
  assert.equal(result.status, status, result.text);
  assert.doesNotMatch(result.text, /passwordHash|tokenVersion|immaterial-secret|mongodb:\/\//);
  return result.body;
}

function post(request, path, token, body = {}) {
  return request(path, { token, body });
}
const credentials = { email: 'workflow@example.invalid', password: 'Synthetic workflow passphrase 42!' };

export async function exerciseBackendWorkflow(request, fixtures) {
  const { administrator, manufacturer, supplier, reviewer } = fixtures;
  const auth = '/auth';
  const registered = expect(await post(request, auth + '/register', undefined, {
    ...credentials, fullName: 'Workflow Manufacturer',
  }), 201).user;
  assert.equal(registered.status, 'pending');
  expect(await post(request, auth + '/login', undefined, credentials), 401);
  const activate = '/admin/users/' + registered.id + '/activate';
  expect(await post(request, activate, supplier.token), 403);
  expect(await post(request, activate, administrator.token), 200);

  const token = expect(await post(request, auth + '/login', undefined, credentials), 200).accessToken;
  const makerPath = '/organisations/' + manufacturer.organisation._id;
  const supplierPath = '/organisations/' + supplier.organisation._id;
  const reviewerPath = '/organisations/' + reviewer.organisation._id;
  expect(await post(request, makerPath + '/products', token, productInput()), 403);
  await fixtures.enrol(registered.id, manufacturer.organisation._id);
  const profile = expect(await request(auth + '/me', { token }), 200).user;
  assert.deepEqual(profile.memberships.map(entry => entry.role), ['manufacturer']);
  expect(await post(request, makerPath + '/products', supplier.token, productInput()), 403);
  expect(await post(request, makerPath + '/products', administrator.token, productInput()), 403);
  const { product } = expect(await post(request, makerPath + '/products', token, productInput()), 201);
  const productPath = '/products/' + product.id;
  const makerProduct = makerPath + productPath;
  const supplierProduct = supplierPath + productPath;
  const reviewerProduct = reviewerPath + productPath;
  expect(await request(makerProduct, { token: supplier.token, method: 'PATCH', body: { name: 'Blocked edit' } }), 403);

  const invite = () => post(request, makerPath + '/supplier-relationships', token, {
    supplierOrganisationId: String(supplier.organisation._id),
  });
  const invitations = await Promise.all([invite(), invite()]);
  assert.deepEqual(invitations.map(result => result.status).sort(), [201, 409]);
  const relationship = invitations.find(result => result.status === 201).body.relationship;
  const acceptance = supplierPath + '/manufacturer-relationships/' + relationship.id + '/accept';
  expect(await post(request, acceptance, token), 403);
  const accepted = expect(await post(request, acceptance, supplier.token), 200).relationship;
  assert.equal(accepted.status, 'active');
  const revisionBefore = await fixtures.productRevision(product.id);
  const source = () => post(request, makerProduct + '/material-sourcing', token, {
    supplierRelationshipId: relationship.id, materialName: product.materials[0].name,
  });
  const sourcingResults = await Promise.all([source(), source()]);
  assert.deepEqual(sourcingResults.map(result => result.status).sort(), [201, 409]);
  assert.equal(await fixtures.productRevision(product.id), revisionBefore + 1);
  const sourcing = sourcingResults.find(result => result.status === 201).body.sourcing;
  const links = { supplierRelationshipId: relationship.id, materialSourcingId: sourcing.id };
  const evidence = expect(await post(request, supplierProduct + '/evidence', supplier.token, {
    ...links, type: 'material_declaration', title: 'Synthetic fibre declaration',
    document: { fileName: 'workflow-evidence.pdf', mediaType: 'application/pdf', sizeBytes: 250 },
  }), 201).evidence;
  assert.equal(evidence.status, 'pending_review');
  expect(await post(request, supplierProduct + '/evidence/' + evidence.id + '/request-review', supplier.token), 200);
  const evidenceDecision = reviewerProduct + '/evidence/' + evidence.id + '/review';
  expect(await post(request, evidenceDecision, reviewer.token, { decision: 'approve' }), 404);
  await fixtures.assign(product.id, manufacturer.organisation._id, reviewer.organisation._id);
  assert.equal(expect(await post(request, evidenceDecision, reviewer.token, { decision: 'approve' }), 200).evidence.status, 'approved');

  const claim = expect(await post(request, makerProduct + '/certifications', token, {
    issuerOrganisationId: String(reviewer.organisation._id), standard: 'Synthetic Textile Standard',
    certificateIdentifier: 'WORKFLOW-001', evidenceIds: [evidence.id], issueDate: '2024-01-01', expiryDate: '2099-01-01',
  }), 201).certification;
  const claimDecision = reviewerProduct + '/certifications/' + claim.id + '/review';
  expect(await post(request, makerProduct + '/certifications/' + claim.id + '/review', token, { decision: 'verify' }), 403);
  assert.equal(expect(await post(request, claimDecision, reviewer.token, { decision: 'verify' }), 200).certification.status, 'verified');

  const eventInput = { ...links, evidenceId: evidence.id, type: 'sourcing', occurredAt: '2025-03-15T09:00:00Z' };
  const event = expect(await post(request, supplierProduct + '/supply-chain-events', supplier.token, eventInput), 201).event;
  assert.equal(expect(await request(makerProduct + '/supply-chain-events/' + event.id, { token }), 200).event.id, event.id);
  const correction = () => post(request, supplierProduct + '/supply-chain-events/' + event.id + '/void', supplier.token, {
    reason: 'Corrected timestamp', replacement: { ...eventInput, occurredAt: '2025-03-16T09:00:00Z' },
  });
  const corrections = await Promise.all([correction(), correction()]);
  assert.deepEqual(corrections.map(result => result.status).sort(), [200, 409]);
  const corrected = corrections.find(result => result.status === 200).body;
  assert.equal(corrected.event.replacementEventId, corrected.replacement.id);
  assert.equal(corrected.replacement.replacesEventId, event.id);
  const timeline = expect(await request(makerProduct + '/supply-chain-events', { token }), 200);
  assert.deepEqual(timeline.events.map(item => item.id), [corrected.replacement.id, event.id]);

  const passportPath = makerProduct + '/passport';
  const passport = expect(await post(request, passportPath, token), 201).passport;
  const publicPath = '/passports/' + passport.publicId;
  expect(await request(publicPath), 404);
  const publish = () => post(request, passportPath + '/publish', token, {
    expectedVersion: 0, approvePublicFields: true, certificationIds: [claim.id],
  });
  const publications = await Promise.all([publish(), publish()]);
  assert.deepEqual(publications.map(result => result.status).sort(), [200, 409]);
  const publicResponse = await request(publicPath);
  const published = expect(publicResponse, 200).passport;
  assert.equal(published.publicId, passport.publicId);
  assert.deepEqual(published.certifications.map(item => item.status), ['verified']);
  assert.doesNotMatch(publicResponse.text, /workflow-evidence|sourcing|storageKey|reviewComments/);
  assert.ok(!publicResponse.text.includes(product.id));
  const qr = await request(publicPath + '/qr', { raw: true });
  assert.equal(qr.status, 200);
  assert.match(qr.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(qr.text, encodeQR(workflowOrigin + '/passport/' + passport.publicId, 'svg', { scale: 6, border: 4 })
    .replace('>', '><rect width="100%" height="100%" fill="white"/>'));

  const makerMetrics = expect(await request(makerPath + '/dashboard/manufacturer', { token }), 200).metrics;
  assert.equal(makerMetrics.products.total, 1);
  assert.equal(makerMetrics.verifiedCertifications, 1);
  assert.equal(makerMetrics.passports.published, 1);
  const supplierMetrics = expect(await request(supplierPath + '/dashboard/supplier', { token: supplier.token }), 200).metrics;
  assert.equal(supplierMetrics.materialSourcingRecords, 1);
  assert.equal(supplierMetrics.submittedSupplyChainEvents, 2);
  const certifierMetrics = expect(await request(reviewerPath + '/dashboard/certifier', { token: reviewer.token }), 200).metrics;
  assert.equal(certifierMetrics.certifications.verified, 1);
  assert.equal(expect(await request('/dashboard/admin', { token: administrator.token }), 200).metrics.products.total, 1);
  expect(await request('/dashboard/admin', { token }), 403);

  expect(await post(request, claimDecision, reviewer.token, { decision: 'revoke' }), 200);
  assert.deepEqual(expect(await request(publicPath), 200).passport.certifications, []);
  expect(await post(request, makerPath + '/supplier-relationships/' + relationship.id + '/revoke', token), 200);
  expect(await post(request, supplierProduct + '/supply-chain-events', supplier.token, eventInput), 404);
  expect(await post(request, passportPath + '/withdraw', token, { expectedVersion: 1 }), 200);
  expect(await request(publicPath), 404);
  expect(await request(publicPath + '/qr'), 404);
  expect(await post(request, auth + '/logout', token), 200);
  expect(await request(auth + '/me', { token }), 401);
  expect(await request(makerPath + '/dashboard/manufacturer', { token }), 401);
  return { product, event };
}
