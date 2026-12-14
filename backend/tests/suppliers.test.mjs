import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
process.env.MONGODB_URI = '';
process.env.MONGODB_DNS_SERVERS = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { supplierHarness } = await import('./helpers/supplierHarness.mjs');
const { readAuthConfig, JWT_AUDIENCE, JWT_ISSUER } = await import('../dist/config/auth.js');
const { SupplierRelationship, supplierRelationshipSchema } = await import('../dist/models/SupplierRelationship.js');
const { MaterialSourcing, materialSourcingSchema } = await import('../dist/models/MaterialSourcing.js');
const { Product } = await import('../dist/models/Product.js');
const { Organisation } = await import('../dist/models/Organisation.js');
const { hasOrganisationPermission } = await import('../dist/policies/permissions.js');
const config = readAuthConfig();
const oid = () => new mongoose.Types.ObjectId();
function safe(response, status) {
  assert.equal(response.status, status, response.text);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.text, /passwordHash|tokenVersion|__v|private@example|Confidential|private-credential|mongodb:|stack|materialSourcingLocked|\$set/);
  return response.body;
}
async function setup(t) {
  const h = await supplierHarness(t, config);
  const m = h.seed(), s = h.seed('supplier');
  const p = h.seedProduct(m);
  const invite = () => h.requestAs(m, '/supplier-relationships', { body: { supplierOrganisationId: s.organisation._id.toString() } });
  const sourcePath = '/products/' + p._id + '/material-sourcing';
  const link = (r, extra = {}, f = m) => h.requestAs(f, sourcePath, { body: {
    supplierRelationshipId: r._id.toString(), materialName: p.materials[0].name, ...extra,
  } });
  const action = (f, r, name) => h.requestAs(f, `/${f.organisation.type === 'supplier' ? 'manufacturer' : 'supplier'}-relationships/${r._id}/${name}`, { method: 'POST' });
  return { h, m, s, p, invite, sourcePath, link, action };
}

test('supplier directory exposes only active supplier directory fields and uses bounded stable pagination', async t => {
  const { h, m, s } = await setup(t);
  for (let i = 0; i < 4; i++) h.seed('supplier', 'supplier', { organisation: { name: `Supplier ${i}` } });
  h.seed('supplier', 'supplier', { organisation: { status: 'pending' } });
  h.seed('supplier', 'supplier', { organisation: { status: 'suspended' } });
  h.seed('retailer');
  const ids = [];
  for (let page = 1; page <= 3; page++) {
    const body = safe(await h.requestAs(m, `/suppliers?page=${page}&limit=2`), 200);
    assert.deepEqual(body.pagination, { page, limit: 2, total: 5, totalPages: 3 });
    for (const supplier of body.suppliers) {
      assert.deepEqual(Object.keys(supplier).sort(), ['country', 'id', 'name', 'type']); ids.push(supplier.id);
    }
  }
  assert.equal(new Set(ids).size, 5);
  assert.equal(safe(await h.requestAs(m, '/suppliers/' + s.organisation._id), 200).supplier.id, s.organisation._id.toString());
  safe(await h.requestAs(m, '/suppliers/' + m.organisation._id), 404);
  safe(await h.requestAs(m, '/suppliers/' + oid()), 404);
  safe(await h.requestAs(m, '/suppliers', { body: { name: 'Untrusted creation' } }), 404);
});
test('directory search escapes regex and applies only explicit country filters', async t => {
  const { h, m } = await setup(t);
  h.seed('supplier', 'supplier', { organisation: { name: 'Cotton (Organic)', country: 'India' } });
  for (const query of ['search=cotton', 'search=%28Organic%29', 'country=India']) {
    assert.equal(safe(await h.requestAs(m, '/suppliers?' + query), 200).suppliers.length, 1);
  }
  for (const query of ['search=.*', 'search=%5B', 'country=Canada', 'page=999']) {
    assert.equal(safe(await h.requestAs(m, '/suppliers?' + query), 200).suppliers.length, 0);
  }
});
for (const query of ['page=0', 'page=10001', 'page=1.5', 'page=01', 'limit=101', 'limit=0', 'limit=2&limit=3',
  'search=', 'search=' + 'x'.repeat(101), 'search[$ne]=x', 'status=active', 'type=manufacturer', 'country[$ne]=x',
  'country=123', '$where=true', 'constructor=x', 'sort=-passwordHash', 'organisationId=' + oid()]) {
  test(`directory rejects unsafe query ${query.slice(0, 45)}`, async t => {
    const { h, m } = await setup(t);
    safe(await h.requestAs(m, '/suppliers?' + query), 400);
    assert.equal(h.queries.filter(q => q.operation === 'find').length, 0);
  });
}
test('invitations derive initiator/owner, stay pending, and duplicates return a safe conflict', async t => {
  const { h, m, s, invite } = await setup(t);
  const body = safe(await invite(), 201).relationship;
  assert.equal(body.status, 'pending'); assert.equal(body.initiatedBy, m.user._id.toString());
  assert.equal(body.manufacturerOrganisationId, m.organisation._id.toString());
  assert.equal(body.supplierOrganisationId, s.organisation._id.toString());
  safe(await invite(), 409);
  assert.equal(h.relationships.size, 1);
});
test('simultaneous invitations permit exactly one pending record', async t => {
  const { h, invite } = await setup(t);
  const responses = await Promise.all([invite(), invite()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  assert.equal(h.relationships.size, 1);
});
for (const [type, status] of [['manufacturer', 'active'], ['retailer', 'active'], ['certifier', 'active'], ['supplier', 'pending'], ['supplier', 'suspended']]) {
  test(`invitation rejects target ${type}/${status}`, async t => {
    const { h, m } = await setup(t);
    const target = h.seed(type, type, { organisation: { status } });
    safe(await h.requestAs(m, '/supplier-relationships', { body: { supplierOrganisationId: target.organisation._id.toString() } }), 404);
    assert.equal(h.relationships.size, 0);
  });
}
test('self and nonexistent supplier invitations fail', async t => {
  const { h, m } = await setup(t);
  safe(await h.requestAs(m, '/supplier-relationships', { body: { supplierOrganisationId: m.organisation._id.toString() } }), 400);
  safe(await h.requestAs(m, '/supplier-relationships', { body: { supplierOrganisationId: oid().toString() } }), 404);
});
for (const initial of ['pending', 'active', 'rejected', 'revoked']) {
  for (const name of ['accept', 'reject', 'revoke']) {
    test(`supplier transition ${initial}/${name}`, async t => {
      const { h, m, s, action } = await setup(t);
      const r = h.seedRelationship(m, s, initial);
      const allowed = initial === 'pending' || (initial === 'active' && name === 'revoke');
      const body = safe(await action(s, r, name), allowed ? 200 : 409);
      const stored = h.relationships.get(r._id.toString());
      if (allowed) {
        assert.equal(stored.status, { accept: 'active', reject: 'rejected', revoke: 'revoked' }[name]);
        assert.equal(body.relationship[name === 'revoke' ? 'revokedBy' : 'decidedBy'], s.user._id.toString());
        assert.ok(Date.parse(body.relationship[name === 'revoke' ? 'revokedAt' : 'decidedAt']));
      } else assert.equal(stored.status, initial);
    });
  }
}
test('manufacturer can cancel pending or revoke active; terminal history permits a fresh invitation', async t => {
  const { h, m, s, action, invite } = await setup(t);
  for (const status of ['pending', 'active', 'rejected', 'revoked']) {
    h.relationships.clear();
    const r = h.seedRelationship(m, s, status);
    safe(await action(m, r, 'revoke'), ['pending', 'active'].includes(status) ? 200 : 409);
    safe(await invite(), 201);
  }
});
test('supplier decisions require both organisations to remain active and correctly typed', async t => {
  const { h, m, s, action } = await setup(t);
  const r = h.seedRelationship(m, s);
  m.organisation.status = 'suspended'; safe(await action(s, r, 'accept'), 404);
  m.organisation.status = 'active'; m.organisation.type = 'retailer'; safe(await action(s, r, 'reject'), 404);
  assert.equal(h.relationships.get(r._id.toString()).status, 'pending');
});
test('competing accept/reject decisions use participant/status/version predicates and only one wins', async t => {
  const { h, m, s, action } = await setup(t);
  const r = h.seedRelationship(m, s);
  const original = SupplierRelationship.collection.findOneAndUpdate.bind(SupplierRelationship.collection);
  let arrived = 0, release;
  const barrier = new Promise(resolve => { release = resolve; });
  t.mock.method(SupplierRelationship.collection, 'findOneAndUpdate', async (...args) => {
    if (++arrived === 2) release();
    await barrier; return original(...args);
  });
  const responses = await Promise.all([action(s, r, 'accept'), action(s, r, 'reject')]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const writes = h.queries.filter(q => q.model === 'SupplierRelationship' && q.operation === 'update');
  assert.ok(writes.every(q => q.filter.status === 'pending' && q.filter.__v === 0 && q.filter.supplierOrganisationId.equals(s.organisation._id)));
});
test('relationship lists are participant-scoped, filtered, paginated, and serialize no arbitrary persisted fields', async t => {
  const { h, m, s } = await setup(t);
  h.seedRelationship(m, s, 'active').privateField = 'never expose';
  h.seedRelationship(m, s, 'rejected'); h.seedRelationship(h.seed(), h.seed('supplier'));
  for (const [f, path] of [[m, '/supplier-relationships'], [s, '/manufacturer-relationships']]) {
    const body = safe(await h.requestAs(f, path + '?status=active&limit=1'), 200);
    assert.equal(body.relationships.length, 1); assert.equal(body.pagination.total, 1);
    assert.ok(!JSON.stringify(body).includes('privateField'));
    safe(await h.requestAs(f, path + '?status[$ne]=revoked'), 400);
    safe(await h.requestAs(f, path + '?supplierOrganisationId=' + s.organisation._id), 400);
  }
});
test('material linking canonicalizes a composition name, records declaration only, and shares a transaction session', async t => {
  const { h, m, s, p, sourcePath, link } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  const body = safe(await link(r, { materialName: '  cotton ', sourceCountry: 'India', quantityKg: 25 }), 201).sourcing;
  assert.equal(body.materialName, 'Cotton'); assert.equal(body.status, 'declared'); assert.equal(body.quantityKg, 25);
  assert.equal(body.productId, p._id.toString());
  const writes = h.queries.filter(q => q.operation === 'update' || q.operation === 'insert');
  assert.deepEqual(writes.map(q => q.model), ['SupplierRelationship', 'Product', 'MaterialSourcing']);
  assert.ok(writes.every(q => q.session === h.session));
  safe(await link(r), 409);
  const listed = safe(await h.requestAs(m, sourcePath), 200);
  assert.equal(listed.sourcing[0].relationshipStatus, 'active');
  assert.equal(listed.pagination.total, 1);
  assert.equal(h.products.get(p._id.toString()).materialSourcingLocked, true);
});
for (const status of ['pending', 'rejected', 'revoked']) {
  test(`material linking requires approved relationship, rejecting ${status}`, async t => {
    const { h, m, s, link } = await setup(t);
    safe(await link(h.seedRelationship(m, s, status)), 409);
    assert.equal(h.sourcing.size, 0);
  });
}
test('linking rejects foreign product, foreign relationship, missing material, archived/review product, and inactive supplier', async t => {
  const { h, m, s, p, link, sourcePath } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  safe(await link(r, { materialName: 'Not in composition' }), 400);
  const other = h.seed();
  safe(await h.requestAs(other, sourcePath), 404);
  safe(await link(h.seedRelationship(other, s, 'active')), 409);
  const foreignProduct = h.seedProduct(other);
  safe(await h.requestAs(m, `/products/${foreignProduct._id}/material-sourcing`, { body: { supplierRelationshipId: r._id.toString(), materialName: 'Cotton' } }), 404);
  for (const status of ['archived', 'ready_for_review']) {
    h.products.get(p._id.toString()).status = status; safe(await link(r), 409);
  }
  h.products.get(p._id.toString()).status = 'draft'; s.organisation.status = 'suspended'; safe(await link(r), 404);
  assert.equal(h.sourcing.size, 0); assert.equal(h.relationships.get(r._id.toString()).__v, 0);
});
test('transaction failures roll back relationship/product changes and redact database errors', async t => {
  const { h, m, s, p, link } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  t.mock.method(console, 'error', () => {});
  t.mock.method(MaterialSourcing.collection, 'insertOne', async () => { throw new Error('mongodb://private-credential@example.invalid'); });
  safe(await link(r), 500);
  assert.equal(h.products.get(p._id.toString()).__v, 0);
  assert.equal(h.products.get(p._id.toString()).materialSourcingLocked, false);
  assert.equal(h.relationships.get(r._id.toString()).__v, 0);
});
test('concurrent duplicate links create one record and rollback the losing transaction', async t => {
  const { h, m, s, p, link } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  const responses = await Promise.all([link(r), link(r)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  assert.equal(h.sourcing.size, 1); assert.equal(h.products.get(p._id.toString()).__v, 1);
});
test('revocation winning before a concurrent link transaction prevents the link', async t => {
  const { h, m, s, link, action } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  const original = mongoose.connection.transaction.bind(mongoose.connection);
  let entered, release;
  const arrived = new Promise(resolve => { entered = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  t.mock.method(mongoose.connection, 'transaction', async callback => {
    entered(); await barrier; return original(callback);
  });
  const pendingLink = link(r);
  await arrived;
  safe(await action(s, r, 'revoke'), 200);
  release(); safe(await pendingLink, 409);
  assert.equal(h.sourcing.size, 0);
  assert.equal(h.relationships.get(r._id.toString()).status, 'revoked');
});
test('a link winning against a concurrent composition edit makes the stale product update fail', async t => {
  const { h, m, s, p, link } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  const original = Product.collection.findOneAndUpdate.bind(Product.collection);
  let entered, release;
  const arrived = new Promise(resolve => { entered = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  t.mock.method(Product.collection, 'findOneAndUpdate', async (filter, update, options) => {
    if (!options.session) { entered(); await barrier; }
    return original(filter, update, options);
  });
  const edit = h.requestAs(m, '/products/' + p._id, { method: 'PATCH', body: { materials: [{ name: 'Silk', percentage: 100 }] } });
  await arrived;
  safe(await link(r), 201);
  release(); safe(await edit, 409);
  assert.equal(h.products.get(p._id.toString()).materials[0].name, 'Cotton');
  assert.equal(h.sourcing.size, 1);
});
test('active relationships reject duplicate invitations and retain the original acceptance audit', async t => {
  const { h, m, s, invite, action } = await setup(t);
  const r = h.seedRelationship(m, s);
  safe(await action(s, r, 'accept'), 200);
  safe(await invite(), 409);
  assert.equal(h.relationships.get(r._id.toString()).decidedBy.toString(), s.user._id.toString());
});
test('revocation before a link transaction prevents insertion; existing declarations retain historical status', async t => {
  const { h, m, s, link, action, sourcePath } = await setup(t);
  const r = h.seedRelationship(m, s, 'active');
  safe(await link(r), 201); safe(await action(s, r, 'revoke'), 200);
  safe(await link(r), 409);
  assert.equal(safe(await h.requestAs(m, sourcePath), 200).sourcing[0].relationshipStatus, 'revoked');
  assert.equal(h.sourcing.size, 1);
});
test('linked product composition is protected while ordinary product fields retain existing workflow', async t => {
  const { h, m, s, p, link } = await setup(t);
  safe(await link(h.seedRelationship(m, s, 'active')), 201);
  safe(await h.requestAs(m, '/products/' + p._id, { method: 'PATCH', body: { materials: [{ name: 'Silk', percentage: 100 }] } }), 409);
  safe(await h.requestAs(m, '/products/' + p._id, { method: 'PATCH', body: { description: 'Updated description' } }), 200);
  safe(await h.requestAs(m, '/products/' + p._id, { method: 'PATCH', body: { materialSourcingLocked: false } }), 400);
});
test('only own supplier organisation administrator can edit allowlisted profile fields', async t => {
  const { h, s, m } = await setup(t);
  safe(await h.requestAs(s, '/supplier-profile', { method: 'PATCH', body: { name: 'No authority' } }), 403);
  s.membership.role = 'organization_admin';
  const body = safe(await h.requestAs(s, '/supplier-profile', { method: 'PATCH', body: { name: '  Updated Supplier ', country: 'India' } }), 200);
  assert.equal(body.supplier.name, 'Updated Supplier');
  const other = h.seed('supplier', 'organization_admin');
  safe(await h.request(s.path + '/supplier-profile', { token: other.token, method: 'PATCH', body: { name: 'Hijacked' } }), 403);
  m.membership.role = 'organization_admin';
  safe(await h.requestAs(m, '/supplier-profile', { method: 'PATCH', body: { name: 'Wrong type' } }), 403);
  for (const role of ['manufacturer', 'supplier', 'certifier', 'retailer']) assert.equal(hasOrganisationPermission(role, 'supplier.profile.update'), false);
  assert.equal(hasOrganisationPermission('organization_admin', 'supplier.profile.update'), true);
});
for (const body of [{ type: 'manufacturer' }, { status: 'active' }, { contactEmail: 'leak@example.invalid' }, { address: 'private' },
  { name: { $ne: null } }, { $set: { name: 'Injected' } }, { name: '' }, { country: '123' }, {}, null, []]) {
  test(`supplier profile rejects mass assignment/invalid fields ${JSON.stringify(body)}`, async t => {
    const { h, s } = await setup(t); s.membership.role = 'organization_admin';
    safe(await h.requestAs(s, '/supplier-profile', { method: 'PATCH', body }), 400);
    assert.equal(h.queries.filter(q => q.operation === 'update').length, 0);
  });
}
for (const body of [{}, null, [], { supplierOrganisationId: { $ne: null } }, { supplierOrganisationId: 'bad' },
  { supplierOrganisationId: oid().toString(), status: 'active' }, { supplierOrganisationId: oid().toString(), initiatedBy: oid().toString() },
  { supplierOrganisationId: oid().toString(), manufacturerOrganisationId: oid().toString() }, { $where: 'true' },
  JSON.parse('{"__proto__":{"role":"supplier"}}')]) {
  test(`invitation rejects malformed/mass assignment body ${JSON.stringify(body)}`, async t => {
    const { h, m } = await setup(t);
    safe(await h.requestAs(m, '/supplier-relationships', { body }), 400);
    assert.equal(h.relationships.size, 0);
  });
}
for (const extra of [{ materialName: { $ne: null } }, { materialName: '' }, { quantityKg: 0 }, { quantityKg: -1 }, { quantityKg: '5' },
  { quantityKg: 1e13 }, { sourceCountry: '123' }, { status: 'verified' }, { verified: true }, { certificationId: oid().toString() },
  { unit: 'kg' }, { productId: oid().toString() }, { manufacturerOrganisationId: oid().toString() }, { createdBy: oid().toString() },
  { supplierRelationshipId: { $ne: null } }, { $set: { status: 'verified' } }]) {
  test(`sourcing rejects invalid/mass assignment ${JSON.stringify(extra)}`, async t => {
    const { h, m, s, link } = await setup(t);
    safe(await link(h.seedRelationship(m, s, 'active'), extra), 400);
    assert.equal(h.sourcing.size, 0);
  });
}
test('all supplier endpoints require authentication', async t => {
  const { h, m, s, p } = await setup(t);
  const paths = [[m, '/suppliers', 'GET'], [m, '/suppliers/' + s.organisation._id, 'GET'], [s, '/supplier-profile', 'PATCH'],
    [m, '/supplier-relationships', 'GET'], [m, '/supplier-relationships', 'POST'], [s, '/manufacturer-relationships', 'GET'],
    ...['accept', 'reject', 'revoke'].map(a => [s, '/manufacturer-relationships/' + oid() + '/' + a, 'POST']),
    [m, '/supplier-relationships/' + oid() + '/revoke', 'POST'],
    [m, '/products/' + p._id + '/material-sourcing', 'GET'], [m, '/products/' + p._id + '/material-sourcing', 'POST']];
  for (const [f, path, method] of paths) safe(await h.request(f.path + path, { method }), 401);
});
for (const role of ['organization_admin', 'supplier', 'certifier', 'retailer']) {
  test(`${role} cannot use manufacturer supplier/product actions`, async t => {
    const { h, m, s, p, link } = await setup(t); m.membership.role = role;
    const r = h.seedRelationship(m, s, 'active');
    safe(await h.requestAs(m, '/suppliers'), 403);
    safe(await h.requestAs(m, '/supplier-relationships'), 403);
    safe(await link(r), 403);
    safe(await h.requestAs(m, '/products/' + p._id + '/material-sourcing'), 403);
  });
}
test('manufacturers cannot accept as suppliers, and suppliers cannot mutate manufacturer product/sourcing', async t => {
  const { h, m, s, p, action, sourcePath } = await setup(t);
  const r = h.seedRelationship(m, s);
  safe(await h.request(s.path + '/manufacturer-relationships/' + r._id + '/accept', { token: m.token, method: 'POST' }), 403);
  m.membership.role = 'supplier';
  safe(await h.requestAs(m, '/manufacturer-relationships/' + r._id + '/accept', { method: 'POST' }), 403);
  safe(await h.request(m.path + '/products/' + p._id, { token: s.token, method: 'PATCH', body: { name: 'Hijacked' } }), 403);
  safe(await h.request(m.path + sourcePath, { token: s.token }), 403);
  safe(await h.requestAs(s, sourcePath), 403);
  assert.equal(h.relationships.get(r._id.toString()).status, 'pending');
});
test('cross-tenant IDOR is denied even with memberships in multiple organisations', async t => {
  const { h, m, s, action } = await setup(t);
  const r = h.seedRelationship(m, s);
  const otherS = h.seed('supplier'); const otherM = h.seed();
  for (const f of [otherS, otherM]) safe(await action(f, r, 'revoke'), 404);
  const membership = { ...otherS.membership, _id: oid(), userId: s.user._id };
  h.memberships.set(membership._id.toString(), membership);
  safe(await h.request(otherS.path + '/manufacturer-relationships/' + r._id + '/accept', { token: s.token, method: 'POST' }), 404);
  assert.equal(safe(await h.requestAs(otherM, '/supplier-relationships'), 200).relationships.length, 0);
});
for (const [target, field, value, status] of [['membership', 'status', 'pending', 403], ['membership', 'status', 'revoked', 403],
  ['organisation', 'status', 'pending', 403], ['organisation', 'status', 'suspended', 403], ['user', 'status', 'suspended', 401]]) {
  test(`supplier endpoint reloads current ${target}.${field}=${value}`, async t => {
    const { h, m } = await setup(t); m[target][field] = value;
    safe(await h.requestAs(m, '/suppliers'), status);
  });
}
test('platform admin and signed client-selected claims never bypass tenant membership', async t => {
  const { h, m } = await setup(t);
  const outsider = h.seed('supplier', 'supplier', { user: { platformRole: 'platform_admin' } });
  const token = jwt.sign({ tokenVersion: 0, role: 'manufacturer', organisationId: m.organisation._id.toString() }, config.secret,
    { algorithm: 'HS256', subject: outsider.user._id.toString(), issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 900 });
  // Use the regular valid token as well as a signed token with extra claims.
  safe(await h.request(m.path + '/suppliers', { token: outsider.token }), 403);
  safe(await h.request(m.path + '/suppliers', { token }), 403);
});
test('wrong organisation types cannot acquire authority through mismatched membership roles', async t => {
  const { h } = await setup(t);
  const supplierAsManufacturer = h.seed('supplier', 'manufacturer');
  safe(await h.requestAs(supplierAsManufacturer, '/suppliers'), 403);
  const manufacturerAsSupplier = h.seed('manufacturer', 'supplier');
  safe(await h.requestAs(manufacturerAsSupplier, '/manufacturer-relationships'), 403);
});
for (const id of ['bad', 'g'.repeat(24), '%7B%22%24ne%22:null%7D']) {
  test(`invalid supplier, relationship, product and organisation IDs ${id}`, async t => {
    const { h, m, s } = await setup(t);
    safe(await h.requestAs(m, '/suppliers/' + id), 400);
    safe(await h.requestAs(s, '/manufacturer-relationships/' + id + '/accept', { method: 'POST' }), 400);
    safe(await h.requestAs(m, '/products/' + id + '/material-sourcing'), 400);
    safe(await h.request('/' + id + '/suppliers', { token: m.token }), 400);
  });
}
test('action bodies cannot assign status, actor, or organisation; malformed JSON is safe', async t => {
  const { h, m, s } = await setup(t);
  const r = h.seedRelationship(m, s);
  for (const body of [{ status: 'active' }, { decidedBy: m.user._id.toString() }, { organisationId: m.organisation._id.toString() }, []]) {
    safe(await h.requestAs(s, '/manufacturer-relationships/' + r._id + '/accept', { body }), 400);
  }
  safe(await h.requestAs(m, '/supplier-relationships', { method: 'POST', body: 'malformed', headers: { 'Content-Type': 'application/json' } }), 400);
});
test('unexpected supplier persistence errors use a generic safe envelope', async t => {
  const { h, m } = await setup(t);
  t.mock.method(console, 'error', () => {});
  t.mock.method(Organisation.collection, 'countDocuments', async () => { throw new Error('mongodb://private-credential@example.invalid'); });
  assert.deepEqual(safe(await h.requestAs(m, '/suppliers'), 500), { error: { message: 'Internal server error.' } });
});
test('schemas declare required references, defaults, strict writes, self check, and unique indexes', async () => {
  const base = { manufacturerOrganisationId: oid(), supplierOrganisationId: oid(), initiatedBy: oid() };
  const relationship = new SupplierRelationship(base); await relationship.validate(); assert.equal(relationship.status, 'pending');
  await assert.rejects(new SupplierRelationship({ ...base, supplierOrganisationId: base.manufacturerOrganisationId }).validate(), { name: 'ValidationError' });
  for (const field of Object.keys(base)) await assert.rejects(new SupplierRelationship({ ...base, [field]: undefined }).validate(), { name: 'ValidationError' });
  const unique = supplierRelationshipSchema.indexes().find(([, options]) => options.unique);
  assert.deepEqual(unique[0], { manufacturerOrganisationId: 1, supplierOrganisationId: 1 });
  assert.deepEqual(unique[1].partialFilterExpression, { status: { $in: ['pending', 'active'] } });
  const source = { productId: oid(), manufacturerOrganisationId: oid(), supplierRelationshipId: oid(), materialName: 'Cotton', createdBy: oid() };
  const declaration = new MaterialSourcing(source); await declaration.validate(); assert.equal(declaration.status, 'declared');
  for (const overrides of [{ quantityKg: 0 }, { quantityKg: Infinity }, { status: 'verified' }, { sourceCountry: '123' }, { productId: 'bad' }]) {
    await assert.rejects(new MaterialSourcing({ ...source, ...overrides }).validate(), { name: 'ValidationError' });
  }
  for (const field of Object.keys(source)) await assert.rejects(new MaterialSourcing({ ...source, [field]: undefined }).validate(), { name: 'ValidationError' });
  assert.ok(materialSourcingSchema.indexes().some(([keys, options]) => options.unique && keys.productId && keys.supplierRelationshipId && keys.materialName));
  assert.throws(() => new MaterialSourcing({ ...source, certificationId: oid() }), { name: 'StrictModeError' });
});
