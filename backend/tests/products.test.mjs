import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
process.env.MONGODB_URI = '';
process.env.MONGODB_DNS_SERVERS = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { productHarness, productInput } = await import('./helpers/productHarness.mjs');
const { readAuthConfig } = await import('../dist/config/auth.js');
const { signAccessToken } = await import('../dist/services/tokenService.js');
const { Product, productSchema } = await import('../dist/models/Product.js');
const config = readAuthConfig();
const tokenFor = fixture => signAccessToken(fixture.user._id.toString(), fixture.user.tokenVersion, config);
async function setup(t, options) {
  const h = await productHarness(t, config);
  const f = h.seed(options);
  const token = tokenFor(f);
  const request = (suffix = '', options = {}) => h.request(f.path + suffix, { token, ...options });
  return { h, f, token, request };
}
function safe(response, status) {
  assert.equal(response.status, status, response.text);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.text, /passwordHash|tokenVersion|__v|\$set|\$inc|private-credential|sensitive SKU|stack|mongodb:/);
}
const recordPath = product => '/' + product._id;

test('create derives owner and audit identities from trusted scope, normalizes SKU, and returns a DTO', async t => {
  const { h, f, request } = await setup(t);
  const response = await request('', { body: { ...productInput(), name: '  Cotton Shirt  ', sku: ' shirt-01 ' } });
  safe(response, 201);
  const product = response.body.product;
  assert.equal(product.name, 'Cotton Shirt');
  assert.equal(product.sku, 'SHIRT-01');
  assert.equal(product.manufacturerOrganisationId, f.organisation._id.toString());
  assert.equal(product.createdBy, f.user._id.toString());
  assert.equal(product.updatedBy, f.user._id.toString());
  assert.equal(product.status, 'draft');
  assert.ok(!Number.isNaN(Date.parse(product.createdAt)));
  assert.equal(response.headers.get('location'), f.path.replace('/organisations', '/api/v1/organisations') + '/' + product.id);
  assert.deepEqual(product.materials, productInput().materials);
  assert.equal(typeof product.materials[0].percentage, 'number');
  assert.equal(h.products.size, 1);
});
test('optional description and images receive safe defaults', async t => {
  const { request } = await setup(t);
  const body = productInput(); delete body.description; delete body.imageUrls;
  const response = await request('', { body });
  safe(response, 201);
  assert.equal(response.body.product.description, '');
  assert.deepEqual(response.body.product.imageUrls, []);
});

for (const field of ['name', 'sku', 'category', 'materials', 'countryOfManufacture']) {
  test(`creation requires ${field}`, async t => {
    const { h, request } = await setup(t);
    const body = productInput(); delete body[field];
    safe(await request('', { body }), 400);
    assert.equal(h.products.size, 0);
  });
}
const invalidChanges = [
  null, [], 'text', {}, { name: '' }, { name: ' '.repeat(4) }, { name: 'x'.repeat(161) }, { name: 'name\0' }, { name: 7 },
  { description: 'x'.repeat(4001) }, { description: {} }, { description: 'invalid\u0001' },
  { sku: '' }, { sku: 'has spaces' }, { sku: '$where' }, { sku: '.START' }, { sku: 'x'.repeat(65) }, { sku: { $ne: null } },
  { category: 'certificate' }, { category: ['apparel'] },
  { countryOfManufacture: '1' }, { countryOfManufacture: 'x'.repeat(101) }, { countryOfManufacture: { $gt: '' } },
  { materials: [] }, { materials: null }, { materials: 'Cotton' },
  { materials: [{ name: 'Cotton', percentage: '100' }] },
  { materials: [{ name: 'Cotton', percentage: 0 }] },
  { materials: [{ name: 'Cotton', percentage: -1 }] },
  { materials: [{ name: 'Cotton', percentage: 101 }] },
  { materials: [{ name: 'Cotton', percentage: 99 }] },
  { materials: [{ name: 'Cotton', percentage: 50 }, { name: ' cotton ', percentage: 50 }] },
  { materials: [{ name: 'Cotton', percentage: 100, role: 'admin' }] },
  { materials: [{ name: '', percentage: 100 }] },
  { materials: [{ name: 'x'.repeat(81), percentage: 100 }] },
  { materials: [{ name: 'Cotton', percentage: { $gt: 0 } }] },
  { materials: Array.from({ length: 21 }, (_, i) => ({ name: `Material ${i}`, percentage: 100 / 21 })) },
  { imageUrls: 'https://images.example.invalid/test.jpg' }, { imageUrls: ['http://images.example.invalid/test.jpg'] },
  { imageUrls: ['https://operator:secret@images.example.invalid/test.jpg'] }, { imageUrls: ['javascript:alert(1)'] },
  { imageUrls: ['data:image/png;base64,test'] }, { imageUrls: ['file:///private'] },
  { imageUrls: ['https://127.0.0.1/test.jpg'] }, { imageUrls: ['https://[::1]/test.jpg'] },
  { imageUrls: ['https://localhost/test.jpg'] }, { imageUrls: ['https://images.internal/test.jpg'] },
  { imageUrls: ['https://images.example.invalid:8443/test.jpg'] }, { imageUrls: ['https://images.example.invalid/test.jpg#fragment'] },
  { imageUrls: ['https://images.example.invalid/a b.jpg'] },
  { imageUrls: Array.from({ length: 6 }, (_, i) => `https://images.example.invalid/${i}.jpg`) },
  { imageUrls: ['https://images.example.invalid/a.jpg', 'https://images.example.invalid/a.jpg'] },
  { status: 'published' }, { status: { $set: 'archived' } },
];
for (const [index, body] of invalidChanges.entries()) {
  test(`product update rejects invalid input ${index + 1} without writing`, async t => {
    const { h, f, request } = await setup(t);
    const product = h.seedProduct(f);
    safe(await request(recordPath(product), { method: 'PATCH', body }), 400);
    assert.equal(h.queries.filter(item => item.operation === 'update').length, 0);
    assert.equal(h.products.get(product._id.toString()).__v, 0);
  });
}
for (const [field, value] of Object.entries({ createdBy: 'other', updatedBy: 'other', manufacturerOrganisationId: 'other',
  organisationId: 'other', platformRole: 'platform_admin', permissions: ['*'], _id: 'other', __v: 100,
  createdAt: '2000-01-01', updatedAt: '2000-01-01', $set: { status: 'archived' }, $where: 'true',
  constructor: { prototype: { status: 'published' } }, ...JSON.parse('{"__proto__":{"role":"admin"}}') })) {
  test(`create and patch reject prohibited field ${field}`, async t => {
    const { h, f, request } = await setup(t);
    safe(await request('', { body: { ...productInput(), [field]: value } }), 400);
    const product = h.seedProduct(f);
    safe(await request(recordPath(product), { method: 'PATCH', body: { [field]: value } }), 400);
    assert.equal(h.products.size, 1);
    assert.equal(h.products.get(product._id.toString()).__v, 0);
  });
}
test('creation always starts in draft and rejects a client-supplied status', async t => {
  const { request } = await setup(t);
  for (const status of ['draft', 'ready_for_review', 'archived', 'published']) {
    safe(await request('', { body: { ...productInput(), status } }), 400);
  }
});
test('composition accepts documented rounding tolerance and rejects totals outside it', async t => {
  const { request } = await setup(t);
  for (const [index, percentages] of [[33.3, 33.3, 33.3], [60.1, 40], [60.1001, 40]].entries()) {
    const materials = percentages.map((percentage, i) => ({ name: `Fibre ${i}`, percentage }));
    safe(await request('', { body: { ...productInput(), sku: `ROUND-${index}`, materials } }), index < 2 ? 201 : 400);
  }
});
test('SKU uniqueness is normalized and tenant-scoped, with safe conflicts on create and update', async t => {
  const { h, f, request } = await setup(t);
  h.seedProduct(f);
  safe(await request('', { body: { ...productInput(), sku: ' tshirt-001 ' } }), 409);
  const other = h.seed();
  const elsewhere = await h.request(other.path, { token: tokenFor(other), body: productInput() });
  safe(elsewhere, 201);
  const second = h.seedProduct(f, { sku: 'SECOND' });
  safe(await request(recordPath(second), { method: 'PATCH', body: { sku: 'tshirt-001' } }), 409);
  assert.equal(h.products.get(second._id.toString()).sku, 'SECOND');
});

test('listing paginates deterministically, defaults to active lifecycle states, and excludes other tenants', async t => {
  const { h, f, request } = await setup(t);
  const createdAt = new Date('2026-01-01');
  for (let i = 0; i < 5; i++) h.seedProduct(f, { sku: `SKU-${i}`, name: `Product ${i}`, createdAt });
  h.seedProduct(f, { sku: 'ARCHIVED', status: 'archived' });
  h.seedProduct(h.seed(), { sku: 'FOREIGN' });
  const pages = [];
  for (let page = 1; page <= 3; page++) {
    const response = await request(`?page=${page}&limit=2`);
    safe(response, 200);
    assert.deepEqual(response.body.pagination, { page, limit: 2, total: 5, totalPages: 3 });
    pages.push(...response.body.products.map(item => item.id));
  }
  assert.equal(new Set(pages).size, 5);
  assert.equal((await request('?status=archived')).body.products[0].sku, 'ARCHIVED');
  assert.equal((await request('?status=all')).body.pagination.total, 6);
  assert.deepEqual((await request('?page=99')).body.products, []);
});
test('list supports allowlisted category/status/SKU filters, literal search, and stable sorts', async t => {
  const { h, f, request } = await setup(t);
  h.seedProduct(f, { name: 'Cotton (Organic)', sku: 'AAA', category: 'fabric' });
  h.seedProduct(f, { name: 'Polyester', sku: 'BBB', status: 'ready_for_review', category: 'yarn' });
  assert.equal((await request('?search=cotton')).body.products.length, 1);
  assert.equal((await request('?search=bbb')).body.products[0].sku, 'BBB');
  assert.equal((await request('?search=%28Organic%29')).body.products.length, 1);
  assert.equal((await request('?search=.*')).body.products.length, 0);
  assert.equal((await request('?search=%5B')).body.products.length, 0);
  assert.equal((await request('?category=yarn&status=ready_for_review')).body.products[0].sku, 'BBB');
  assert.equal((await request('?sku=aaa')).body.products[0].name, 'Cotton (Organic)');
  for (const sort of ['newest', 'oldest', 'name', 'sku']) safe(await request(`?sort=${sort}`), 200);
});
for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=10001', 'page=1e2', 'page=01', 'limit=0', 'limit=101',
  'limit=Infinity', 'limit=2&limit=3', 'page[$gt]=0', 'search[$ne]=x', 'search=', 'search=' + 'a'.repeat(101),
  'status=published', 'category=invalid', 'sort=__proto__', 'sort=-passwordHash', 'sku[$ne]=x', 'sku=has%20spaces',
  'manufacturerOrganisationId=other', '$where=true', 'permissions=*']) {
  test(`list rejects unsafe or invalid query ${query.slice(0, 50)}`, async t => {
    const { h, request } = await setup(t);
    safe(await request('?' + query), 400);
    assert.equal(h.queries.length, 0);
  });
}
test('retrieval returns only allowlisted fields and updates preserve ownership, creator, and creation time', async t => {
  const { h, f, request } = await setup(t);
  const product = h.seedProduct(f);
  product.privateInternalField = 'never serialize';
  const initial = await request(recordPath(product));
  safe(initial, 200);
  assert.ok(!initial.text.includes('privateInternalField'));
  const secondUser = { ...f.user, _id: new mongoose.Types.ObjectId() };
  h.users.set(secondUser._id.toString(), secondUser);
  const membership = { ...f.membership, _id: new mongoose.Types.ObjectId(), userId: secondUser._id };
  h.memberships.set(membership._id.toString(), membership);
  const response = await request(recordPath(product), { method: 'PATCH', token: tokenFor({ user: secondUser }),
    body: { name: 'Updated Shirt', materials: [{ name: 'Cotton', percentage: 100 }], imageUrls: [], description: '' } });
  safe(response, 200);
  assert.equal(response.body.product.updatedBy, secondUser._id.toString());
  assert.equal(response.body.product.createdBy, f.user._id.toString());
  assert.equal(response.body.product.createdAt, initial.body.product.createdAt);
  assert.equal(response.body.product.manufacturerOrganisationId, f.organisation._id.toString());
  assert.equal(h.products.get(product._id.toString()).__v, 1);
});
for (const from of ['draft', 'ready_for_review', 'archived']) {
  for (const to of ['draft', 'ready_for_review', 'archived']) {
    test(`lifecycle ${from} → ${to}`, async t => {
      const { h, f, request } = await setup(t);
      const product = h.seedProduct(f, { status: from });
      const allowed = from !== 'archived'; // Both nonterminal states can reach themselves or either other state.
      const response = await request(recordPath(product), { method: 'PATCH', body: { status: to } });
      safe(response, allowed ? 200 : 409);
      assert.equal(h.products.get(product._id.toString()).status, allowed ? to : from);
    });
  }
}
test('review content must return to draft; archived products are immutable and retain their SKU', async t => {
  const { h, f, request } = await setup(t);
  const product = h.seedProduct(f, { status: 'ready_for_review' });
  safe(await request(recordPath(product), { method: 'PATCH', body: { name: 'Hidden edit' } }), 409);
  safe(await request(recordPath(product), { method: 'PATCH', body: { status: 'draft', name: 'Draft edit' } }), 200);
  safe(await request(recordPath(product), { method: 'PATCH', body: { status: 'archived' } }), 200);
  safe(await request(recordPath(product), { method: 'PATCH', body: { description: 'Hidden edit' } }), 409);
  safe(await request('', { body: productInput() }), 409);
  safe(await request(recordPath(product)), 200);
  safe(await request(recordPath(product), { method: 'DELETE' }), 404);
  assert.equal(h.products.size, 1);
});
test('concurrent product updates use owner/status/version predicates and return a conflict instead of lost updates', async t => {
  const { h, f, request } = await setup(t);
  const product = h.seedProduct(f);
  const original = Product.collection.findOneAndUpdate.bind(Product.collection);
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let arrived = 0;
  t.mock.method(Product.collection, 'findOneAndUpdate', async (...args) => {
    if (++arrived === 2) release();
    await barrier;
    return original(...args);
  });
  const responses = await Promise.all([
    request(recordPath(product), { method: 'PATCH', body: { status: 'archived' } }),
    request(recordPath(product), { method: 'PATCH', body: { name: 'Concurrent edit' } }),
  ]);
  assert.deepEqual(responses.map(item => item.status).sort(), [200, 409]);
  assert.equal(h.products.get(product._id.toString()).__v, 1);
  for (const { filter } of h.queries.filter(item => item.operation === 'update')) {
    assert.equal(filter.__v, 0);
    assert.equal(filter.status, 'draft');
    assert.equal(filter.manufacturerOrganisationId.toString(), f.organisation._id.toString());
  }
});

test('all four product endpoints require authentication', async t => {
  const { h, f } = await setup(t);
  for (const [suffix, method, body] of [['', 'GET'], ['', 'POST', productInput()],
    ['/' + new mongoose.Types.ObjectId(), 'GET'], ['/' + new mongoose.Types.ObjectId(), 'PATCH', { name: 'Edit' }]]) {
    safe(await h.request(f.path + suffix, { method, body }), 401);
  }
  assert.equal(h.queries.length, 0);
});
for (const role of ['organization_admin', 'supplier', 'certifier', 'retailer']) {
  test(`${role} has no implicit product read/write permissions`, async t => {
    const { h, f, request } = await setup(t, { role });
    const product = h.seedProduct(f);
    for (const [suffix, method, body] of [['', 'GET'], ['', 'POST', productInput()],
      [recordPath(product), 'GET'], [recordPath(product), 'PATCH', { name: 'Edit' }]]) {
      safe(await request(suffix, { method, body }), 403);
    }
    assert.equal(h.queries.length, 0);
  });
}
for (const organisationType of ['supplier', 'certifier', 'retailer']) {
  test(`manufacturer membership cannot make a ${organisationType} organisation own products`, async t => {
    const { h, request } = await setup(t, { organisationType });
    safe(await request('', { body: productInput() }), 403);
    safe(await request(), 403);
    assert.equal(h.queries.length, 0);
  });
}
test('platform admin without a manufacturer membership has no product bypass', async t => {
  const { h, f, request } = await setup(t, { platformRole: 'platform_admin' });
  f.membership.status = 'revoked';
  safe(await request(), 403);
  safe(await request('', { body: productInput() }), 403);
  assert.equal(h.queries.length, 0);
});
for (const [field, status, expected] of [['membershipStatus', 'pending', 403], ['membershipStatus', 'revoked', 403],
  ['organisationStatus', 'pending', 403], ['organisationStatus', 'suspended', 403],
  ['userStatus', 'pending', 401], ['userStatus', 'suspended', 401]]) {
  test(`product access rejects ${field}=${status}`, async t => {
    const { h, request } = await setup(t, { [field]: status });
    safe(await request(), expected);
    safe(await request('', { body: productInput() }), expected);
    assert.equal(h.queries.length, 0);
  });
}
test('cross-tenant reads/writes are denied even for a user with manufacturer roles in both organisations', async t => {
  const { h, f, token, request } = await setup(t);
  const other = h.seed();
  const foreign = h.seedProduct(other);
  safe(await request(recordPath(foreign)), 404);
  safe(await request(recordPath(foreign), { method: 'PATCH', body: { name: 'Stolen' } }), 404);
  safe(await h.request(other.path, { token }), 403);
  const membership = { ...other.membership, _id: new mongoose.Types.ObjectId(), userId: f.user._id };
  h.memberships.set(membership._id.toString(), membership);
  safe(await request(recordPath(foreign)), 404);
  safe(await request(recordPath(foreign), { method: 'PATCH', body: { status: 'archived' } }), 404);
  safe(await h.request(other.path + recordPath(foreign), { token }), 200);
  assert.equal(h.products.get(foreign._id.toString()).name, productInput().name);
  assert.equal(h.products.get(foreign._id.toString()).status, 'draft');
});
for (const id of ['bad-id', 'a'.repeat(23), 'g'.repeat(24), '%7B%22%24ne%22%3Anull%7D']) {
  test(`invalid product ID ${id} cannot reach product persistence`, async t => {
    const { h, request } = await setup(t);
    safe(await request('/' + id), 400);
    safe(await request('/' + id, { method: 'PATCH', body: { name: 'Edit' } }), 400);
    assert.equal(h.queries.length, 0);
  });
}
test('unknown product IDs return a generic 404 and malformed organisation IDs are rejected', async t => {
  const { h, token, request } = await setup(t);
  safe(await request('/' + new mongoose.Types.ObjectId()), 404);
  safe(await h.request('/organisations/invalid/products', { token }), 400);
});
test('driver errors are redacted and validation errors use the existing safe envelope', async t => {
  const { request } = await setup(t);
  const log = t.mock.method(console, 'error', () => {});
  t.mock.method(Product.collection, 'insertOne', async () => { throw new Error('mongodb://private-credential@example.invalid'); });
  const response = await request('', { body: productInput() });
  safe(response, 500);
  assert.deepEqual(response.body, { error: { message: 'Internal server error.' } });
  assert.deepEqual(log.mock.calls.map(item => item.arguments), [['Unhandled request error.']]);
});

test('Product schema declares tenant indexes, immutable references, and validates compositions independently of HTTP', async () => {
  const owner = new mongoose.Types.ObjectId();
  const user = new mongoose.Types.ObjectId();
  const base = { ...productInput(), manufacturerOrganisationId: owner, createdBy: user, updatedBy: user };
  const valid = new Product(base);
  await valid.validate();
  assert.equal(valid.status, 'draft');
  assert.equal(productSchema.path('manufacturerOrganisationId').options.immutable, true);
  assert.equal(productSchema.path('createdBy').options.immutable, true);
  assert.ok(productSchema.indexes().some(([keys, options]) => options.unique && keys.manufacturerOrganisationId === 1 && keys.sku === 1 && Object.keys(keys).length === 2));
  for (const overrides of [{ manufacturerOrganisationId: 'invalid' }, { createdBy: 'invalid' }, { updatedBy: 'invalid' },
    { status: 'published' }, { category: 'unknown' }, { materials: [] },
    { materials: [{ name: 'Cotton', percentage: 99 }] }, { materials: [{ name: 'Cotton', percentage: -1 }] },
    { imageUrls: ['javascript:bad'] }, { countryOfManufacture: '123' }]) {
    await assert.rejects(new Product({ ...base, ...overrides }).validate(), { name: 'ValidationError' });
  }
  assert.throws(() => new Product({ ...base, rogue: true }), { name: 'StrictModeError' });
});
