import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { encodeQR } from 'qr';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.PUBLIC_PASSPORT_FRONTEND_URL = 'https://passport.example.invalid';
process.env.FRONTEND_URL = 'https://staff.example.invalid';
process.env.JWT_SECRET = randomBytes(32).toString('hex');

const { supplierHarness } = await import('./helpers/supplierHarness.mjs');
const { readAuthConfig } = await import('../dist/config/auth.js');
const { publicPassportOrigin } = await import('../dist/config/passport.js');
const { createPassportManagementRoutes, createPublicPassportRoutes } = await import('../dist/routes/passportRoutes.js');
const { DigitalProductPassport, digitalProductPassportSchema } = await import('../dist/models/DigitalProductPassport.js');
const { Certification } = await import('../dist/models/Certification.js');
const { Product } = await import('../dist/models/Product.js');
const { Evidence } = await import('../dist/models/Evidence.js');
const { SupplyChainEvent } = await import('../dist/models/SupplyChainEvent.js');
const config = readAuthConfig();
const frontend = 'https://passport.example.invalid';
const oid = () => new mongoose.Types.ObjectId();
const approval = expectedVersion => ({ expectedVersion, approvePublicFields: true });

function safe(result, status) {
  assert.equal(result.status, status, result.text);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(result.text, /__v|passwordHash|tokenVersion|private@example|synthetic-driver-secret|storageKey/);
  return result.body;
}

async function setup(t, origin = frontend) {
  const passports = new Map(), certifications = new Map(), evidence = new Map(), events = new Map();
  const h = await supplierHarness(t, config, {
    additionalModels: [[DigitalProductPassport, passports], [Certification, certifications], [Evidence, evidence], [SupplyChainEvent, events]],
    configureApp(app) {
      app.use('/api/v1/passports', createPublicPassportRoutes(origin || undefined));
      app.use('/api/v1/organisations/:organisationId/products/:productId/passport', createPassportManagementRoutes(config));
    },
  });
  const insert = DigitalProductPassport.collection.insertOne;
  t.mock.method(DigitalProductPassport.collection, 'insertOne', async (doc, options) => {
    if ([...passports.values()].some(item => item.publicId === doc.publicId ||
        (String(item.productId) === String(doc.productId) &&
         String(item.manufacturerOrganisationId) === String(doc.manufacturerOrganisationId)))) {
      throw Object.assign(new Error('synthetic-driver-secret'), { code: 11000 });
    }
    return insert(doc, options);
  });
  const owner = h.seed();
  const product = h.seedProduct(owner, { description: 'Private product description', imageUrls: ['https://images.example.invalid/private'] });
  const path = '/products/' + product._id + '/passport';
  const request = (actor = owner, subpath = '', options = {}) => h.requestAs(actor, path + subpath, options);
  const draft = (actor = owner, body = {}) => request(actor, '', { body });
  const publish = (version = 0, ids = [], actor = owner) =>
    request(actor, '/publish', { body: { ...approval(version), certificationIds: ids } });
  const withdraw = (version, actor = owner) => request(actor, '/withdraw', { body: { expectedVersion: version } });
  const publicRequest = (id, options) => h.request('/../passports/' + id, options);
  async function qr(id) {
    // authHarness parses JSON only. Capture the response before its JSON parser sees the SVG.
    const original = globalThis.fetch;
    let result;
    const capture = t.mock.method(globalThis, 'fetch', async (...args) => {
      const response = await original(...args);
      const string = await response.text();
      result = { status: response.status, headers: response.headers, text: string };
      return { status: response.status, headers: response.headers, text: async () => '{}' };
    });
    try { await publicRequest(id + '/qr'); }
    finally { capture.mock.restore(); }
    return result;
  }
  function seedCertification(overrides = {}, manufacturer = owner, targetProduct = product) {
    const issuer = h.seed('certifier', 'certifier', { organisation: { name: 'Example Textile Certifier' } });
    const support = new Evidence({
      productId: targetProduct._id, manufacturerOrganisationId: manufacturer.organisation._id,
      submittedBy: manufacturer.user._id, submittedByOrganisationId: manufacturer.organisation._id,
      title: 'Private evidence title', type: 'audit_report', status: 'approved',
      document: { fileName: 'confidential-audit.pdf', mediaType: 'application/pdf', sizeBytes: 100 },
    }).toObject();
    evidence.set(String(support._id), support);
    const cert = new Certification({
      productId: targetProduct._id, manufacturerOrganisationId: manufacturer.organisation._id,
      issuerOrganisationId: issuer.organisation._id, submittedBy: manufacturer.user._id,
      standard: 'Example Textile Standard', certificateIdentifier: 'EXAMPLE-101',
      evidenceIds: [support._id], issueDate: new Date('2024-01-01'), expiryDate: new Date('2099-01-01'),
      status: 'verified', reviewComments: 'Private certification review', ...overrides,
    }).toObject();
    certifications.set(String(cert._id), cert);
    return { id: String(cert._id), cert, support, issuer };
  }
  return { h, passports, events, certifications, evidence, owner, product, path, request, draft, publish, withdraw, publicRequest, qr, seedCertification };
}

test('draft, preview, publication, withdrawal and revalidation preserve the public identifier', async t => {
  const { h, owner, product, request, draft, publish, withdraw, publicRequest, qr } = await setup(t);
  safe(await request(), 404);
  const preview = safe(await request(owner, '/preview', { body: {} }), 200).preview;
  assert.equal(preview.product.name, product.name);
  safe(await publish(), 404);
  const initial = safe(await draft(), 201).passport;
  assert.match(initial.publicId, /^[a-f0-9]{32}$/);
  assert.equal(initial.status, 'draft');
  assert.equal(initial.version, 0);
  assert.equal(safe(await draft(), 200).passport.publicId, initial.publicId);
  safe(await publicRequest(initial.publicId), 404);
  safe(await qr(initial.publicId), 404);
  safe(await withdraw(0), 409);
  const published = safe(await publish(), 200).passport;
  assert.equal(published.version, 1);
  assert.equal(published.publishedBy, String(owner.user._id));
  assert.ok(published.publishedAt);
  safe(await publish(1), 409);
  const visible = safe(await publicRequest(initial.publicId), 200).passport;
  assert.equal(visible.url, frontend + '/passport/' + initial.publicId);
  const svg = await qr(initial.publicId);
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(svg.headers.get('x-content-type-options'), 'nosniff');
  assert.match(svg.headers.get('content-security-policy'), /sandbox/);
  assert.equal(svg.text, encodeQR(visible.url, 'svg', { scale: 6, border: 4 }).replace('>', '><rect width="100%" height="100%" fill="white"/>'));
  assert.doesNotMatch(svg.text, /script|https?:\/\/(?!www\.w3\.org)|private|eyJ/);
  h.products.get(String(product._id)).name = 'Updated draft name';
  assert.equal(safe(await publicRequest(initial.publicId), 200).passport.product.name, product.name);
  safe(await withdraw(0), 409);
  const withdrawn = safe(await withdraw(1), 200).passport;
  assert.equal(withdrawn.version, 2);
  assert.equal(withdrawn.withdrawnBy, String(owner.user._id));
  safe(await publicRequest(initial.publicId), 404);
  safe(await qr(initial.publicId), 404);
  safe(await withdraw(2), 409);
  safe(await publish(1), 409);
  assert.equal(safe(await publish(2), 200).passport.publicId, initial.publicId);
  const updated = safe(await publicRequest(initial.publicId), 200).passport;
  assert.equal(updated.version, 3);
  assert.equal(updated.url, visible.url);
  assert.equal(updated.product.name, 'Updated draft name');
  assert.equal((await qr(initial.publicId)).text, svg.text);
  h.products.get(String(product._id)).status = 'archived';
  safe(await publicRequest(initial.publicId), 404);
  safe(await qr(initial.publicId), 404);
  safe(await withdraw(3), 200);
  safe(await publish(4), 409);
});

test('publication is explicit and validates product fields, versions and certification IDs', async t => {
  const { h, owner, product, request, draft, publish, publicRequest } = await setup(t);
  const { publicId } = safe(await draft(), 201).passport;
  const bodies = [
    { expectedVersion: 0 }, { ...approval(0), approvePublicFields: 'true' }, approval('0'), approval(-1),
    { ...approval(0), publicId }, { ...approval(0), publishedBy: String(owner.user._id) },
    { ...approval(0), snapshot: { manufacturer: 'fake' } }, { ...approval(0), status: 'published' },
    { ...approval(0), certificationIds: [{ $ne: null }] }, { ...approval(0), certificationIds: [null] },
    { ...approval(0), certificationIds: Array.from({ length: 21 }, () => String(oid())) },
    { ...approval(0), certificationIds: ['invalid'] },
    JSON.parse('{"expectedVersion":0,"approvePublicFields":true,"__proto__":{"status":"published"}}'),
  ];
  for (const body of bodies) safe(await request(owner, '/publish', { body }), 400);
  const certId = String(oid());
  safe(await request(owner, '/publish', { body: { ...approval(0), certificationIds: [certId, certId] } }), 400);
  safe(await request(owner, '/withdraw', { body: { expectedVersion: { $gt: 0 } } }), 400);
  safe(await draft(owner, { productId: String(oid()) }), 400);
  safe(await request(owner, '/preview', { body: { manufacturerOrganisationId: String(oid()) } }), 400);
  safe(await publicRequest('invalid'), 400);
  safe(await publicRequest(String(oid())), 400);
  safe(await publicRequest('0'.repeat(32)), 404);
  safe(await publicRequest(publicId, { body: {} }), 404);
  for (const [key, value] of Object.entries({ name: '  ', sku: 'bad sku', countryOfManufacture: '', materials: [] })) {
    const stored = h.products.get(String(product._id));
    const previous = stored[key];
    stored[key] = value;
    safe(await publish(), 409);
    h.products.get(String(product._id))[key] = previous;
  }
  safe(await publicRequest(publicId), 404);
  assert.equal(safe(await request(), 200).passport.version, 0);
});

test('public DTO exposes only approved snapshot fields and current certifications', async t => {
  const { h, owner, product, events, certifications, evidence, request, draft, publish, publicRequest, seedCertification } = await setup(t);
  const approved = seedCertification();
  approved.cert.reviewComments = 'Confidential certifier notes';
  approved.support.document.storageKey = 'sensitive';
  const omitted = seedCertification({ standard: 'Unselected certification' });
  const expired = seedCertification({ expiryDate: new Date('2025-01-01') });
  const revoked = seedCertification({ status: 'revoked' });
  const pending = seedCertification({ status: 'pending_review' });
  const other = h.seed();
  const unrelated = seedCertification({}, other, h.seedProduct(other));
  const supplier = h.seed('supplier');
  const relationship = h.seedRelationship(owner, supplier, 'active');
  safe(await h.requestAs(owner, '/products/' + product._id + '/material-sourcing', { body: {
    supplierRelationshipId: String(relationship._id), materialName: product.materials[0].name,
  } }), 201);
  const timeline = new SupplyChainEvent({ productId: product._id, manufacturerOrganisationId: owner.organisation._id,
    recordedBy: owner.user._id, recordedByOrganisationId: owner.organisation._id,
    type: 'sourcing', occurredAt: new Date('2024-01-01'), notes: 'Private timeline notes',
  }).toObject();
  events.set(String(timeline._id), timeline);
  const draftPassport = safe(await draft(), 201).passport;
  for (const cert of [expired, revoked, pending, unrelated]) safe(await publish(0, [cert.id]), 409);
  const preview = safe(await request(owner, '/preview', { body: { certificationIds: [approved.id] } }), 200).preview;
  assert.equal(preview.certifications.length, 1);
  safe(await publish(0, [approved.id]), 200);
  const response = await publicRequest(draftPassport.publicId);
  const passport = safe(response, 200).passport;
  assert.deepEqual(Object.keys(passport).sort(), ['certifications', 'manufacturer', 'product', 'publicId', 'publishedAt', 'url', 'version']);
  assert.deepEqual(Object.keys(passport.product).sort(), ['category', 'countryOfManufacture', 'materials', 'name', 'sku']);
  assert.deepEqual(Object.keys(passport.product.materials[0]).sort(), ['name', 'percentage']);
  assert.deepEqual(Object.keys(passport.manufacturer), ['name']);
  assert.deepEqual(passport.certifications, [{
    issuerName: 'Example Textile Certifier', standard: 'Example Textile Standard', certificateIdentifier: 'EXAMPLE-101',
    issueDate: '2024-01-01T00:00:00.000Z', expiryDate: '2099-01-01T00:00:00.000Z', status: 'verified',
  }]);
  assert.doesNotMatch(response.text, /private|confidential|relation|timeline|review|imageUrls|evidence|token|address|unselected|sourcing/i);
  for (const id of [owner.user._id, owner.organisation._id, product._id, approved.cert._id, approved.support._id, omitted.id]) {
    assert.ok(!response.text.includes(String(id)));
  }
  const storedCertification = certifications.get(approved.id);
  const storedEvidence = evidence.get(String(approved.support._id));
  storedCertification.expiryDate = new Date('2025-01-01');
  assert.deepEqual(safe(await publicRequest(draftPassport.publicId), 200).passport.certifications, []);
  storedCertification.expiryDate = new Date('2099-01-01');
  storedCertification.status = 'revoked';
  assert.deepEqual(safe(await publicRequest(draftPassport.publicId), 200).passport.certifications, []);
  storedCertification.status = 'verified';
  storedEvidence.status = 'revoked';
  assert.deepEqual(safe(await publicRequest(draftPassport.publicId), 200).passport.certifications, []);
  storedEvidence.status = 'approved';
  approved.issuer.organisation.status = 'suspended';
  assert.deepEqual(safe(await publicRequest(draftPassport.publicId), 200).passport.certifications, []);
  owner.organisation.status = 'suspended';
  safe(await publicRequest(draftPassport.publicId), 404);
});

test('management is manufacturer-scoped and public failures have safe responses', async t => {
  const { h, owner, request, draft, publish, withdraw, publicRequest } = await setup(t);
  safe(await request(owner, '', { token: undefined }), 401);
  safe(await request(owner, '/publish', { body: approval(0), token: undefined }), 401);
  safe(await request(owner, '/withdraw', { body: { expectedVersion: 1 }, token: undefined }), 401);
  const outside = h.seed();
  safe(await draft(outside), 404);
  safe(await publish(0, [], outside), 404);
  safe(await withdraw(1, outside), 404);
  for (const type of ['supplier', 'retailer', 'certifier']) safe(await draft(h.seed(type)), 403);
  safe(await draft(h.seed('supplier', 'manufacturer')), 403);
  safe(await draft(h.seed('manufacturer', 'organization_admin')), 403);
  const admin = h.seed('manufacturer', 'organization_admin', { user: { platformRole: 'platform_admin' } });
  safe(await request(owner, '', { token: admin.token }), 403);
  const { publicId } = safe(await draft(), 201).passport;
  safe(await request(outside), 404);
  safe(await h.requestAs(owner, '/products/invalid/passport'), 400);
  owner.membership.status = 'revoked';
  safe(await publish(), 403);
  t.mock.method(DigitalProductPassport.collection, 'findOne', async () => {
    throw new Error('synthetic-driver-secret');
  });
  assert.deepEqual(safe(await publicRequest(publicId), 500), { error: { message: 'Internal server error.' } });
});

test('competing drafts and transitions prevent duplicate passports or lost state', async t => {
  const { h, passports, draft, publish, withdraw, publicRequest } = await setup(t);
  assert.ok(digitalProductPassportSchema.indexes().some(([keys, options]) => keys.publicId === 1 && options.unique));
  assert.ok(digitalProductPassportSchema.indexes().some(([keys, options]) =>
    keys.productId === 1 && keys.manufacturerOrganisationId === 1 && options.unique));
  const drafts = await Promise.all([draft(), draft()]);
  assert.deepEqual(drafts.map(item => item.status).sort(), [200, 201]);
  assert.equal(drafts[0].body.passport.publicId, drafts[1].body.passport.publicId);
  assert.equal(passports.size, 1);
  const published = await Promise.all([publish(), publish()]);
  assert.deepEqual(published.map(item => item.status).sort(), [200, 409]);
  const [withdrawn, conflictingPublish] = await Promise.all([withdraw(1), publish(1)]);
  safe(withdrawn, 200);
  safe(conflictingPublish, 409);
  safe(await publicRequest(drafts[0].body.passport.publicId), 404);
  assert.ok(h.queries.some(entry => entry.model === 'DigitalProductPassport' && entry.operation === 'update' &&
    entry.filter.status === 'draft' && entry.filter.version === 0 && entry.session === h.session));
});

test('QR origin validation rejects ambiguous URLs and allows only development loopback HTTP', () => {
  assert.equal(publicPassportOrigin(' https://PASSPORT.example.invalid:443/ ', 'production'), frontend);
  assert.equal(publicPassportOrigin('http://localhost:5173/', 'development'), 'http://localhost:5173');
  assert.equal(publicPassportOrigin('http://[::1]:5173/', 'development'), 'http://[::1]:5173');
  assert.equal(publicPassportOrigin(undefined, 'production'), undefined);
  for (const input of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://public.example.invalid',
    '/passport', '//example.invalid', 'https://user:pass@example.invalid', 'https://example.invalid?',
    'https://example.invalid/#', 'https://example.invalid/path', 'https://%65xample.invalid',
    'https://example.invalid\\@localhost', 'javascript:alert(1)']) {
    assert.throws(() => publicPassportOrigin(input, 'production'), /^Error: PUBLIC_PASSPORT_FRONTEND_URL/);
  }
  assert.throws(() => publicPassportOrigin('http://localhost.example.invalid', 'development'));
  assert.throws(() => publicPassportOrigin('http://localhost:5173', 'test'));
});

test('unconfigured QR fails safely and shared public rate limits protect both endpoints', async t => {
  const { draft, publish, publicRequest, qr } = await setup(t, '');
  const { publicId } = safe(await draft(), 201).passport;
  safe(await publish(), 200);
  assert.equal(safe(await publicRequest(publicId), 200).passport.url, undefined);
  safe(await qr(publicId), 503);
  for (let i = 0; i < 118; i++) safe(await publicRequest('invalid'), 400);
  const limited = await qr(publicId);
  safe(limited, 429);
  assert.ok(limited.headers.get('retry-after'));
});

test('configured passport frontend CORS access is limited to public passport routes', async t => {
  const { default: app } = await import('../dist/app.js');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const preflight = (path, origin) => fetch(base + path, {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
  });
  const publicResponse = await preflight('/api/v1/passports/' + '0'.repeat(32), frontend);
  assert.equal(publicResponse.status, 204);
  assert.equal(publicResponse.headers.get('access-control-allow-origin'), frontend);
  assert.equal((await preflight('/api/v1/auth/me', frontend)).status, 403);
  assert.equal((await preflight('/api/v1/passports-extra/other', frontend)).status, 403);
  assert.equal((await preflight('/api/v1/auth/me', 'https://staff.example.invalid')).status, 204);
});

test('QR lookup denies a passport withdrawn while its product is being checked', async t => {
  const { passports, draft, publish, qr } = await setup(t);
  const { publicId } = safe(await draft(), 201).passport;
  safe(await publish(), 200);
  const lookup = Product.collection.findOne;
  t.mock.method(Product.collection, 'findOne', async (...args) => {
    const result = await lookup(...args);
    const row = [...passports.values()][0];
    row.status = 'withdrawn';
    row.version++;
    return result;
  });
  safe(await qr(publicId), 404);
});
