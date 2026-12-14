import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
process.env.MONGODB_URI = '';
process.env.MONGODB_DNS_SERVERS = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { authHarness } = await import('./helpers/authHarness.mjs');
const { createAdministrationRoutes } = await import('../dist/routes/administrationRoutes.js');
const { requireAuthentication, authResponseHeaders } = await import('../dist/middleware/authenticate.js');
const { requireOrganisationPermission, requireOrganisationMembership, requirePlatformPermission,
  organisationFilter } = await import('../dist/middleware/authorize.js');
const { ORGANISATION_POLICY, PLATFORM_POLICY, hasOrganisationPermission, hasPlatformPermission } =
  await import('../dist/policies/permissions.js');
const { readAuthConfig, JWT_ISSUER, JWT_AUDIENCE } = await import('../dist/config/auth.js');
const { signAccessToken } = await import('../dist/services/tokenService.js');
const { provisionAdministrator } = await import('../dist/services/adminProvisioningService.js');
const { provisioningTarget } = await import('../dist/scripts/provisionAdmin.js');
const { User } = await import('../dist/models/User.js');
const { Membership } = await import('../dist/models/Membership.js');
const config = readAuthConfig();
const objectId = () => new mongoose.Types.ObjectId();
const tokenFor = user => signAccessToken(user._id.toString(), user.tokenVersion ?? 0, config);

async function harness(t) {
  return authHarness(t, config, { basePath: '/api/v1', configureApp(app) {
    app.use('/api/v1', createAdministrationRoutes(config));
    // Test-only routes exercise future-module composition. No business APIs are mounted in the app.
    app.use('/api/v1/probe', authResponseHeaders, requireAuthentication(config));
    app.get('/api/v1/probe/platform', requirePlatformPermission('platform.organisations.manage'), (_req, res) => res.json({ ok: true }));
    app.get('/api/v1/probe/org/:organisationId/member', requireOrganisationMembership(), (_req, res) => res.json({ ok: true }));
    for (const action of ['organisation.memberships.manage', 'manufacturing.manage', 'supply.manage', 'certification.manage', 'retail.manage', 'unknown']) {
      app.get(`/api/v1/probe/org/:organisationId/${action}`, ...requireOrganisationPermission(action),
        (req, res) => res.json({ filter: organisationFilter(req) }));
    }
    app.get('/api/v1/probe/missing', requireOrganisationMembership(), (_req, res) => res.json({ ok: true }));
    app.get('/api/v1/probe/unscoped', (req, res) => res.json(organisationFilter(req)));
    app.get('/api/v1/probe/org/:organisationId/private/:resourceId', ...requireOrganisationPermission('manufacturing.manage'),
      (req, res) => {
        // Stand-in for a future database query containing BOTH resource ID and trusted tenant filter.
        const filter = organisationFilter(req);
        const resource = app.locals.resources?.find(item => item._id === req.params.resourceId &&
          item.organisationId === filter.organisationId.toString());
        res.status(resource ? 200 : 403).json(resource ? { value: resource.value } : { error: { message: 'Access denied.' } });
      });
    app.locals.resources = [];
    app.locals.addResource = resource => app.locals.resources.push(resource);
    // Expose only to the test fixture, never to HTTP clients.
    t.testApp = app;
  } });
}

function seedUser(h, overrides = {}) {
  const user = { _id: objectId(), fullName: 'Synthetic Person', email: `${objectId()}@example.invalid`,
    passwordHash: `$2b$12$${'a'.repeat(53)}`, status: 'active', platformRole: 'user', emailVerified: false,
    tokenVersion: 0, ...overrides };
  h.users.set(user._id.toString(), user);
  return user;
}
function seedOrganisation(h, status = 'active') {
  const organisation = { _id: objectId(), name: 'Synthetic Textiles', type: 'manufacturer', status };
  h.organisations.set(organisation._id.toString(), organisation);
  return organisation;
}
function seedMembership(h, user, organisation, role = 'manufacturer', status = 'active') {
  const membership = { _id: objectId(), userId: user._id, organisationId: organisation._id, role, status };
  h.memberships.set(membership._id.toString(), membership);
  return membership;
}
const orgPath = (org, action) => `/probe/org/${org._id}/${action}`;
function denied(response, status = 403) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.text, /passwordHash|tokenVersion|mongodb|stack|platform_admin|organization_admin/);
  if (status === 403) assert.deepEqual(response.body, { error: { message: 'Access denied.' } });
}

test('policies deny unknown roles/actions and have no implicit inheritance or prototype grants', () => {
  for (const role of ['Administrator', 'admin', '*', '__proto__', 'constructor', 'toString', 'unknown']) {
    assert.equal(hasPlatformPermission(role, 'platform.users.activate'), false);
    assert.equal(hasOrganisationPermission(role, 'manufacturing.manage'), false);
  }
  assert.equal(hasPlatformPermission('platform_admin', '*'), false);
  assert.equal(hasOrganisationPermission('organization_admin', 'manufacturing.manage'), false);
  assert.ok(Object.isFrozen(ORGANISATION_POLICY));
  assert.ok(Object.isFrozen(PLATFORM_POLICY.platform_admin));
});

for (const [role, grants] of Object.entries(ORGANISATION_POLICY)) {
  for (const action of ['organisation.memberships.manage', 'manufacturing.manage', 'supply.manage', 'certification.manage', 'retail.manage', 'unknown']) {
    test(`${role}: explicit permission ${action}`, async t => {
      const h = await harness(t);
      const user = seedUser(h);
      const org = seedOrganisation(h);
      seedMembership(h, user, org, role);
      const response = await h.request(orgPath(org, action), { token: tokenFor(user) });
      if (grants.includes(action)) {
        assert.equal(response.status, 200);
        assert.deepEqual(response.body.filter, { organisationId: org._id.toString() });
      } else denied(response);
    });
  }
}

test('protected routes require authentication and scope helpers fail closed without a scope', async t => {
  const h = await harness(t);
  const org = seedOrganisation(h);
  for (const path of ['/probe/platform', orgPath(org, 'member'), `/admin/users/${objectId()}/activate`]) {
    const response = await h.request(path, { method: path.includes('/activate') ? 'POST' : 'GET' });
    denied(response, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer');
  }
  const user = seedUser(h);
  denied(await h.request('/probe/unscoped', { token: tokenFor(user) }));
});

test('platform administration reads current database roles and never bypasses organisation membership', async t => {
  const h = await harness(t);
  const user = seedUser(h, { platformRole: 'platform_admin' });
  const token = tokenFor(user);
  assert.equal((await h.request('/probe/platform', { token })).status, 200);
  const org = seedOrganisation(h);
  denied(await h.request(orgPath(org, 'member'), { token }));
  seedMembership(h, user, org, 'supplier');
  assert.equal((await h.request(orgPath(org, 'supply.manage'), { token })).status, 200);
  denied(await h.request(orgPath(org, 'manufacturing.manage'), { token }));
  user.platformRole = 'user';
  denied(await h.request('/probe/platform', { token }));
});

test('organisation administrator gains no platform authority', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  seedMembership(h, user, seedOrganisation(h), 'organization_admin');
  denied(await h.request('/probe/platform', { token: tokenFor(user) }));
});

test('one user has independent roles across tenants; ID edits and client-selected roles cannot grant access', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  const [first, second, third] = [seedOrganisation(h), seedOrganisation(h), seedOrganisation(h)];
  seedMembership(h, user, first, 'manufacturer');
  seedMembership(h, user, second, 'retailer');
  const token = tokenFor(user);
  assert.equal((await h.request(orgPath(first, 'manufacturing.manage'), { token })).status, 200);
  assert.equal((await h.request(orgPath(second, 'retail.manage'), { token })).status, 200);
  denied(await h.request(orgPath(second, 'manufacturing.manage'), { token }));
  denied(await h.request(orgPath(third, 'member'), { token,
    headers: { 'X-Organisation-Id': first._id.toString(), 'X-Role': 'organization_admin' } }));
  denied(await h.request(orgPath(second, 'manufacturing.manage') + '?role=manufacturer&organisationId=' + first._id, { token }));
});

test('private-resource lookup includes trusted organisation scope even when the user belongs to both tenants', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  const [first, second] = [seedOrganisation(h), seedOrganisation(h)];
  for (const org of [first, second]) seedMembership(h, user, org);
  const resourceId = objectId().toString();
  t.testApp.locals.addResource({ _id: resourceId, organisationId: second._id.toString(), value: 'private' });
  const token = tokenFor(user);
  denied(await h.request(orgPath(first, `private/${resourceId}`), { token }));
  assert.equal((await h.request(orgPath(second, `private/${resourceId}`), { token })).status, 200);
});

for (const status of ['pending', 'revoked']) {
  test(`membership ${status} is denied and revocation takes effect on the next request`, async t => {
    const h = await harness(t);
    const user = seedUser(h);
    const org = seedOrganisation(h);
    const membership = seedMembership(h, user, org);
    const token = tokenFor(user);
    assert.equal((await h.request(orgPath(org, 'member'), { token })).status, 200);
    membership.status = status;
    denied(await h.request(orgPath(org, 'member'), { token }));
  });
}
for (const status of ['pending', 'suspended', 'missing']) {
  test(`organisation ${status} is denied even with an active membership`, async t => {
    const h = await harness(t);
    const user = seedUser(h, { platformRole: 'platform_admin' });
    const org = seedOrganisation(h, status);
    seedMembership(h, user, org, 'organization_admin');
    if (status === 'missing') h.organisations.delete(org._id.toString());
    denied(await h.request(orgPath(org, 'member'), { token: tokenFor(user) }));
  });
}
for (const status of ['pending', 'suspended']) {
  test(`${status} user cannot use any RBAC route`, async t => {
    const h = await harness(t);
    const user = seedUser(h, { platformRole: 'platform_admin' });
    const token = tokenFor(user);
    user.status = status;
    denied(await h.request('/probe/platform', { token }), 401);
  });
}
for (const id of ['invalid', '123', 'a'.repeat(23), 'g'.repeat(24), '%7B%22%24ne%22%3Anull%7D']) {
  test(`malformed organisation ID ${id} is rejected safely`, async t => {
    const h = await harness(t);
    denied(await h.request(`/probe/org/${id}/member`, { token: tokenFor(seedUser(h)) }), 400);
  });
}
test('missing organisation ID rejects and uppercase valid IDs resolve safely', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  denied(await h.request('/probe/missing', { token: tokenFor(user) }), 400);
  const org = seedOrganisation(h);
  seedMembership(h, user, org);
  assert.equal((await h.request(`/probe/org/${org._id.toString().toUpperCase()}/member`, { token: tokenFor(user) })).status, 200);
});

test('role changes and logout invalidate authority without relying on JWT roles', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  const org = seedOrganisation(h);
  const membership = seedMembership(h, user, org);
  const token = tokenFor(user);
  membership.role = 'retailer';
  denied(await h.request(orgPath(org, 'manufacturing.manage'), { token }));
  assert.equal((await h.request('/auth/logout', { method: 'POST', token })).status, 200);
  denied(await h.request(orgPath(org, 'retail.manage'), { token }), 401);
});
test('signed extra JWT role/tenant claims grant no authority; tampering fails verification', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  const org = seedOrganisation(h);
  const forgedClaims = { tokenVersion: 0, platformRole: 'platform_admin', role: 'organization_admin', organisationId: org._id.toString() };
  const token = jwt.sign(forgedClaims, config.secret, { algorithm: 'HS256', subject: user._id.toString(),
    issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: 900 });
  denied(await h.request('/probe/platform', { token }));
  denied(await h.request(orgPath(org, 'member'), { token }));
  const segments = token.split('.');
  segments[1] = Buffer.from(JSON.stringify({ ...jwt.decode(token), platformRole: 'user' })).toString('base64url');
  denied(await h.request('/probe/platform', { token: segments.join('.') }), 401);
});

function managementFixture(h) {
  const admin = seedUser(h);
  const target = seedUser(h);
  const org = seedOrganisation(h);
  const own = seedMembership(h, admin, org, 'organization_admin');
  const membership = seedMembership(h, target, org, 'supplier', 'pending');
  return { admin, target, org, own, membership,
    path: `/organisations/${org._id}/memberships/${membership._id}`, token: tokenFor(admin) };
}
test('organisation admin updates ordinary membership without changing global user authority or activation', async t => {
  const h = await harness(t);
  const f = managementFixture(h);
  f.target.status = 'pending';
  assert.equal((await h.request(f.path, { method: 'PATCH', token: f.token, body: { role: 'manufacturer', status: 'active' } })).status, 200);
  assert.equal(f.membership.role, 'manufacturer');
  assert.equal(f.membership.status, 'active');
  assert.equal(f.target.status, 'pending');
  assert.equal(f.target.platformRole, 'user');
});
for (const attempt of ['self', 'promote', 'existing-admin', 'other-tenant', 'platform-only', 'ordinary-role', 'missing']) {
  test(`membership management rejects ${attempt} escalation`, async t => {
    const h = await harness(t);
    const f = managementFixture(h);
    let path = f.path;
    let body = { status: 'active' };
    if (attempt === 'self') path = `/organisations/${f.org._id}/memberships/${f.own._id}`;
    if (attempt === 'promote') body = { role: 'organization_admin' };
    if (attempt === 'existing-admin') f.membership.role = 'organization_admin';
    if (attempt === 'other-tenant') f.membership.organisationId = seedOrganisation(h)._id;
    if (attempt === 'platform-only') { f.admin.platformRole = 'platform_admin'; f.own.status = 'revoked'; }
    if (attempt === 'ordinary-role') f.own.role = 'supplier';
    if (attempt === 'missing') path = `/organisations/${f.org._id}/memberships/${objectId()}`;
    denied(await h.request(path, { method: 'PATCH', token: f.token, body }));
    assert.equal(f.membership.status, 'pending');
  });
}
for (const body of [null, [], {}, { role: 'platform_admin' }, { status: 'suspended' },
  { userId: 'other' }, { organisationId: 'other', role: 'supplier' }, { platformRole: 'platform_admin' }, { role: { $ne: null } }]) {
  test(`membership input allowlist rejects ${JSON.stringify(body)}`, async t => {
    const h = await harness(t);
    const f = managementFixture(h);
    denied(await h.request(f.path, { method: 'PATCH', token: f.token, body }), 400);
    assert.equal(f.membership.status, 'pending');
  });
}
test('membership concurrent promotion cannot be overwritten', async t => {
  const h = await harness(t);
  const f = managementFixture(h);
  const original = Membership.collection.updateOne.bind(Membership.collection);
  t.mock.method(Membership.collection, 'updateOne', async (filter, update) => {
    f.membership.role = 'organization_admin';
    return original(filter, update);
  });
  denied(await h.request(f.path, { method: 'PATCH', token: f.token, body: { status: 'active' } }));
  assert.equal(f.membership.status, 'pending');
});

test('only platform admins activate pending ordinary accounts; activation never grants roles or verifies email', async t => {
  const h = await harness(t);
  const admin = seedUser(h, { platformRole: 'platform_admin' });
  const user = seedUser(h, { status: 'pending' });
  const oldToken = tokenFor(user);
  const path = `/admin/users/${user._id}/activate`;
  denied(await h.request(path, { method: 'POST' }), 401);
  const ordinary = seedUser(h);
  seedMembership(h, ordinary, seedOrganisation(h), 'organization_admin');
  denied(await h.request(path, { method: 'POST', token: tokenFor(ordinary) }));
  assert.equal((await h.request(path, { method: 'POST', token: tokenFor(admin) })).status, 200);
  assert.equal(user.status, 'active');
  assert.equal(user.platformRole, 'user');
  assert.equal(user.emailVerified, false);
  assert.equal(user.tokenVersion, 1);
  denied(await h.request('/probe/platform', { token: oldToken }), 401);
  denied(await h.request(path, { method: 'POST', token: tokenFor(admin) }));
});
for (const status of ['active', 'suspended', 'missing']) {
  test(`activation cannot overwrite ${status} account`, async t => {
    const h = await harness(t);
    const admin = seedUser(h, { platformRole: 'platform_admin' });
    const target = seedUser(h, { status });
    if (status === 'missing') h.users.delete(target._id.toString());
    denied(await h.request(`/admin/users/${target._id}/activate`, { method: 'POST', token: tokenFor(admin) }));
    assert.equal(target.status, status);
  });
}
test('activation rejects privilege fields and malformed IDs; legacy pending accounts activate safely', async t => {
  const h = await harness(t);
  const admin = seedUser(h, { platformRole: 'platform_admin' });
  const target = seedUser(h, { status: 'pending' });
  delete target.tokenVersion;
  const options = { method: 'POST', token: tokenFor(admin) };
  denied(await h.request(`/admin/users/${target._id}/activate`, { ...options, body: { platformRole: 'platform_admin' } }), 400);
  denied(await h.request('/admin/users/invalid/activate', options), 400);
  assert.equal((await h.request(`/admin/users/${target._id}/activate`, options)).status, 200);
  assert.equal(target.tokenVersion, 1);
});

test('activation rejects invalid session counters and cannot overwrite a concurrent suspension', async t => {
  const h = await harness(t);
  const admin = seedUser(h, { platformRole: 'platform_admin' });
  for (const tokenVersion of [-1, 0.5, Number.MAX_SAFE_INTEGER]) {
    const target = seedUser(h, { status: 'pending', tokenVersion });
    denied(await h.request(`/admin/users/${target._id}/activate`, { method: 'POST', token: tokenFor(admin) }));
    assert.equal(target.status, 'pending');
  }
  const target = seedUser(h, { status: 'pending' });
  const original = User.collection.updateOne.bind(User.collection);
  t.mock.method(User.collection, 'updateOne', async (filter, update) => {
    target.status = 'suspended';
    return original(filter, update);
  });
  denied(await h.request(`/admin/users/${target._id}/activate`, { method: 'POST', token: tokenFor(admin) }));
  assert.equal(target.status, 'suspended');
  assert.equal(target.tokenVersion, 0);
});

test('database authorization errors fail closed and redact driver details', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  const org = seedOrganisation(h);
  seedMembership(h, user, org);
  const log = t.mock.method(console, 'error', () => {});
  t.mock.method(Membership.collection, 'findOne', async () => { throw new Error('mongodb://private-credential@example.invalid'); });
  const response = await h.request(orgPath(org, 'manufacturing.manage'), { token: tokenFor(user) });
  denied(response, 500);
  assert.deepEqual(response.body, { error: { message: 'Internal server error.' } });
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['Unhandled request error.']]);
});

test('operator provisioning promotes an existing pending account, invalidates sessions, and is idempotent', async t => {
  const h = await harness(t);
  const user = seedUser(h, { status: 'pending' });
  const oldToken = tokenFor(user);
  assert.equal(await provisionAdministrator(user._id.toString()), 'provisioned');
  assert.equal(user.status, 'active');
  assert.equal(user.platformRole, 'platform_admin');
  assert.equal(user.emailVerified, false);
  assert.equal(user.tokenVersion, 1);
  denied(await h.request('/probe/platform', { token: oldToken }), 401);
  assert.equal((await h.request('/probe/platform', { token: tokenFor(user) })).status, 200);
  assert.equal(await provisionAdministrator(user._id.toString()), 'unchanged');
  assert.equal(user.tokenVersion, 1);
  assert.equal(h.calls.inserts, 0);
  assert.equal(h.memberships.size, 0);
});
test('operator provisioning handles active and legacy users without credentials or account creation', async t => {
  const h = await harness(t);
  const user = seedUser(h);
  delete user.tokenVersion;
  assert.equal(await provisionAdministrator(user._id.toString()), 'provisioned');
  assert.equal(user.tokenVersion, 1);
  assert.equal(user.platformRole, 'platform_admin');
});
test('operator provisioning rejects suspended/missing users and concurrent suspension', async t => {
  const h = await harness(t);
  const suspended = seedUser(h, { status: 'suspended' });
  await assert.rejects(provisionAdministrator(suspended._id.toString()), { status: 403 });
  await assert.rejects(provisionAdministrator(objectId().toString()), { status: 403 });
  await assert.rejects(provisionAdministrator('invalid'), { status: 400 });
  const user = seedUser(h, { status: 'pending' });
  const original = User.collection.updateOne.bind(User.collection);
  t.mock.method(User.collection, 'updateOne', async (filter, update) => {
    user.status = 'suspended';
    return original(filter, update);
  });
  await assert.rejects(provisionAdministrator(user._id.toString()), { status: 403 });
  assert.equal(user.platformRole, 'user');
  assert.equal(user.tokenVersion, 0);
});
test('provisioning requires explicit process opt-in and a strict target before database access', async () => {
  const id = objectId().toString();
  const environment = { TEXTILE_TRACE_ALLOW_ADMIN_PROVISIONING: 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS' };
  assert.equal(provisioningTarget(['--user-id', id], environment), id);
  for (const [args, env] of [[['--user-id', id], {}], [['--user-id', 'invalid'], environment],
    [[], environment], [['--user-id', id, '--role', 'platform_admin'], environment]]) {
    assert.throws(() => provisioningTarget(args, env));
  }
  const run = promisify(execFile);
  await assert.rejects(run(process.execPath, ['dist/scripts/provisionAdmin.js', '--user-id', id], {
    cwd: new URL('..', import.meta.url), timeout: 5000,
    env: { ...process.env, TEXTILE_TRACE_ALLOW_ADMIN_PROVISIONING: '', MONGODB_URI: 'must-never-be-loaded-or-printed' },
  }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Administrator provisioning failed/);
    assert.doesNotMatch(error.stderr + error.stdout, /must-never|MongoDB|connected|mongodb:/);
    return true;
  });
});

for (const fail of [false, true]) {
  test(`local provisioning command ${fail ? 'failure' : 'success'} uses secure config and closes the mocked connection`, async () => {
    // Separate process contains all global configuration and guarantees no real connection.
    const script = `
      import assert from 'node:assert/strict';
      import mongoose from 'mongoose';
      const { User } = await import('./dist/models/User.js');
      const { runProvisioning } = await import('./dist/scripts/provisionAdmin.js');
      const id = new mongoose.Types.ObjectId();
      const user = { _id: id, status: 'pending', platformRole: 'user', tokenVersion: 0 };
      let connected = false;
      let disconnected = false;
      mongoose.connection.openUri = () => { throw new Error('Real database connections forbidden.'); };
      mongoose.createConnection = () => { throw new Error('Real database connections forbidden.'); };
      mongoose.connect = async (_uri, options) => {
        assert.equal(mongoose.get('autoIndex'), false);
        assert.equal(mongoose.get('autoCreate'), false);
        assert.equal(options.tls, true);
        assert.equal(options.dbName, 'textiletrace');
        connected = true;
        return mongoose;
      };
      mongoose.disconnect = async () => { disconnected = true; };
      User.collection.findOne = async () => ({ ...user });
      User.collection.updateOne = async (filter, update) => {
        assert.equal(connected, true);
        assert.equal(filter.status, 'pending');
        assert.equal(filter.platformRole, 'user');
        if (${fail}) throw new Error('private-driver-credential');
        Object.assign(user, update.$set);
        user.tokenVersion += update.$inc.tokenVersion;
        return { matchedCount: 1, modifiedCount: 1 };
      };
      await runProvisioning(['--user-id', id.toString()]);
      assert.equal(disconnected, true);
      assert.equal(user.platformRole, ${fail ? "'user'" : "'platform_admin'"});
      assert.equal(process.exitCode ?? 0, ${fail ? 1 : 0});
    `;
    const operation = promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], {
      cwd: new URL('..', import.meta.url), timeout: 10_000,
      env: { ...process.env, MONGODB_URI: 'mongodb://example.invalid/textiletrace',
        TEXTILE_TRACE_ALLOW_ADMIN_PROVISIONING: 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS' },
    });
    if (fail) await assert.rejects(operation, error => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Administrator provisioning failed/);
      assert.doesNotMatch(error.stderr + error.stdout, /private-driver|example.invalid|mongodb:/);
      return true;
    });
    else {
      const { stdout, stderr } = await operation;
      assert.match(stdout, /Administrator provisioned; previous sessions invalidated/);
      assert.equal(stderr, '');
    }
  });
}
test('no public endpoint can provision an administrator or accept admin registration fields', async t => {
  const h = await harness(t);
  const response = await h.request('/auth/register', { body: { fullName: 'Synthetic Person', email: 'public@example.invalid',
    password: 'Synthetic long password 42!', platformRole: 'platform_admin' } });
  denied(response, 400);
  assert.equal(h.calls.inserts, 0);
  denied(await h.request(`/admin/users/${objectId()}/activate`, { method: 'POST', body: { platformRole: 'platform_admin' } }), 401);
});
