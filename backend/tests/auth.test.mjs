import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

// Override all sensitive local settings before importing application modules.
process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
process.env.MONGODB_URI = '';
process.env.MONGODB_DNS_SERVERS = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const { authHarness } = await import('./helpers/authHarness.mjs');
const { User } = await import('../dist/models/User.js');
const { readAuthConfig, ACCESS_TOKEN_TTL_SECONDS, JWT_ISSUER, JWT_AUDIENCE } = await import('../dist/config/auth.js');
const { BCRYPT_COST } = await import('../dist/services/authService.js');
const { signAccessToken } = await import('../dist/services/tokenService.js');
const config = readAuthConfig();
const password = 'Synthetic long password 42!';
const fixture = { fullName: 'Synthetic Person', email: 'person@example.invalid', password };
const run = promisify(execFile);
let passwordHash;
before(async () => { passwordHash = await bcrypt.hash(password, BCRYPT_COST); });

function seedUser(harness, overrides = {}) {
  const user = {
    _id: new mongoose.Types.ObjectId(), fullName: fixture.fullName, email: fixture.email,
    passwordHash, status: 'active', platformRole: 'user', emailVerified: false,
    tokenVersion: 0, createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  harness.users.set(user._id.toString(), user);
  return user;
}
const login = (harness, body = { email: fixture.email, password }) => harness.request('/login', { body });
const tokenFor = (user, version = user.tokenVersion ?? 0) => signAccessToken(user._id.toString(), version, config);
function safeResponse(response, { allowToken = false } = {}) {
  assert.doesNotMatch(response.text, /passwordHash|tokenVersion|\$2[aby]\$|\$argon2|synthetic-user:|mongodb:|stack|JWT_SECRET/);
  assert.ok(!response.text.includes(password));
  assert.ok(!response.text.includes(config.secret.toString('hex')));
  if (!allowToken) assert.equal(response.body.accessToken, undefined);
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

test('registration normalizes identity, hashes with salt and safe defaults, and creates no memberships', async t => {
  const h = await authHarness(t, config);
  const response = await h.request('/register', { body: { ...fixture, fullName: '  Synthetic   Person  ', email: '  PERSON@Example.Invalid  ' } });
  assert.equal(response.status, 201);
  assert.deepEqual(Object.keys(response.body), ['user']);
  const user = [...h.users.values()][0];
  assert.equal(user.email, fixture.email);
  assert.equal(user.fullName, fixture.fullName);
  assert.equal(user.status, 'pending');
  assert.equal(user.platformRole, 'user');
  assert.equal(user.emailVerified, false);
  assert.equal(user.tokenVersion, 0);
  assert.equal(user.password, undefined);
  assert.equal(bcrypt.getRounds(user.passwordHash), 12);
  assert.equal(await bcrypt.compare(password, user.passwordHash), true);
  assert.equal(await bcrypt.compare('wrong password', user.passwordHash), false);
  const second = await h.request('/register', { body: { ...fixture, email: 'second@example.invalid' } });
  assert.equal(second.status, 201);
  assert.notEqual([...h.users.values()][1].passwordHash, user.passwordHash);
  assert.equal(h.calls.membershipReads, 0);
  assert.equal(h.memberships.size, 0);
  assert.deepEqual(response.body.user.memberships, []);
  safeResponse(response);
});

const invalidRegistrations = [
  null, [], 'text', {}, { ...fixture, fullName: '   ' }, { ...fixture, fullName: 'x'.repeat(121) },
  { ...fixture, fullName: 'Invalid\0Name' }, { ...fixture, fullName: 123 },
  { ...fixture, email: 'invalid' }, { ...fixture, email: 'two@@example.invalid' },
  { ...fixture, email: 'a'.repeat(255) + '@example.invalid' }, { ...fixture, email: { $ne: null } },
  { ...fixture, password: 'short' }, { ...fixture, password: ' '.repeat(12) },
  { ...fixture, password: 'x'.repeat(73) }, { ...fixture, password: '🙂'.repeat(19) },
  { ...fixture, password: 'long password\0oops' }, { ...fixture, password: 123 },
  { email: fixture.email, password }, { fullName: fixture.fullName, password },
  { fullName: fixture.fullName, email: fixture.email },
];
for (const [index, body] of invalidRegistrations.entries()) {
  test(`registration rejects invalid input ${index + 1} before any database write`, async t => {
    const h = await authHarness(t, config);
    const response = await h.request('/register', { method: 'POST', body });
    assert.equal(response.status, 400);
    assert.equal(h.calls.inserts, 0);
    assert.equal(h.calls.userReads, 0);
    safeResponse(response);
  });
}

for (const [field, value] of Object.entries({
  platformRole: 'platform_admin', role: 'Administrator', organisationRole: 'organization_admin',
  membership: { role: 'organization_admin' }, memberships: ['admin'], isAdmin: true,
  accountStatus: 'active', status: 'active', emailVerified: true, tokenVersion: 100,
  passwordHash: '$2b$12$injected', userId: 'admin', organisationId: 'admin', permissions: ['*'],
  constructor: { prototype: { isAdmin: true } }, ...JSON.parse('{"__proto__":{"isAdmin":true}}'),
})) {
  test(`public registration rejects privilege field ${field}`, async t => {
    const h = await authHarness(t, config);
    const response = await h.request('/register', { body: { ...fixture, [field]: value } });
    assert.equal(response.status, 400);
    assert.equal(h.users.size, 0);
    assert.equal(h.memberships.size, 0);
    safeResponse(response);
  });
}

test('registration catches normalized duplicate-key errors without exposing MongoDB details', async t => {
  const h = await authHarness(t, config);
  seedUser(h);
  const logs = t.mock.method(console, 'error', () => {});
  const response = await h.request('/register', { body: { ...fixture, email: '  PERSON@EXAMPLE.INVALID ' } });
  assert.equal(response.status, 409);
  assert.equal(h.users.size, 1);
  assert.equal(logs.mock.callCount(), 0);
  assert.doesNotMatch(response.text, /E11000|person@example|index|duplicate/);
  safeResponse(response);
});

test('login returns a short-lived identity token and safe authoritative profile', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  const response = await login(h, { email: ' PERSON@EXAMPLE.INVALID ', password });
  assert.equal(response.status, 200);
  assert.equal(response.body.tokenType, 'Bearer');
  assert.equal(response.body.expiresIn, 900);
  assert.equal(response.body.user.platformRole, 'user');
  const claims = jwt.verify(response.body.accessToken, config.secret, { algorithms: ['HS256'], issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
  assert.equal(claims.sub, user._id.toString());
  assert.equal(claims.tokenVersion, 0);
  assert.equal(claims.exp - claims.iat, ACCESS_TOKEN_TTL_SECONDS);
  assert.deepEqual(Object.keys(claims).sort(), ['aud', 'exp', 'iat', 'iss', 'jti', 'sub', 'tokenVersion']);
  safeResponse(response, { allowToken: true });
});

test('wrong passwords, unknown users, and inactive accounts give the same credential error', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  const attempts = [
    await login(h, { email: fixture.email, password: 'Wrong long password' }),
    await login(h, { email: 'unknown@example.invalid', password }),
  ];
  for (const status of ['pending', 'suspended', 'inactive']) {
    user.status = status;
    attempts.push(await login(h));
  }
  for (const response of attempts) {
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: { message: 'Invalid email or password.' } });
    safeResponse(response);
  }
});

for (const [index, body] of [
  {}, null, [], { email: fixture.email }, { email: { $ne: null }, password },
  { email: fixture.email, password: { $ne: null } }, { email: fixture.email, password: 'x'.repeat(73) },
  { email: fixture.email, password, role: 'Administrator' },
  { email: fixture.email, password, platformRole: 'platform_admin' },
  { email: fixture.email, password, isAdmin: true },
].entries()) {
  test(`login rejects malformed input or extra fields ${index + 1}`, async t => {
    const h = await authHarness(t, config);
    const response = await login(h, body);
    assert.equal(response.status, 400);
    assert.equal(h.calls.userReads, 0);
    safeResponse(response);
  });
}

test('password whitespace is significant and 72 UTF-8 bytes are accepted without truncation', async t => {
  const h = await authHarness(t, config);
  const exactPassword = ' ' + 'é'.repeat(35) + ' ';
  assert.equal(Buffer.byteLength(exactPassword), 72);
  const registration = await h.request('/register', { body: { ...fixture, password: exactPassword } });
  assert.equal(registration.status, 201);
  const user = [...h.users.values()][0];
  user.status = 'active';
  assert.equal((await login(h, { email: fixture.email, password: exactPassword })).status, 200);
  assert.equal((await login(h, { email: fixture.email, password: exactPassword.trim() })).status, 401);
});

test('/me requires authentication, reads current roles, and returns only active memberships of active organisations', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  const token = tokenFor(user);
  const other = seedUser(h, { email: 'other@example.invalid' });
  const organisation = { _id: new mongoose.Types.ObjectId(), name: 'Synthetic Textiles', type: 'supplier', status: 'active', contactEmail: 'secret@example.invalid', address: 'private address' };
  h.organisations.set(organisation._id.toString(), organisation);
  const membership = { _id: new mongoose.Types.ObjectId(), userId: user._id, organisationId: organisation._id, role: 'supplier', status: 'active' };
  h.memberships.set(membership._id.toString(), membership);
  for (const status of ['pending', 'revoked']) {
    const id = new mongoose.Types.ObjectId();
    h.memberships.set(id.toString(), { ...membership, _id: id, status });
  }
  const otherId = new mongoose.Types.ObjectId();
  h.memberships.set(otherId.toString(), { ...membership, _id: otherId, userId: other._id });
  for (const status of ['pending', 'suspended']) {
    const org = { ...organisation, _id: new mongoose.Types.ObjectId(), status };
    h.organisations.set(org._id.toString(), org);
    const id = new mongoose.Types.ObjectId();
    h.memberships.set(id.toString(), { ...membership, _id: id, organisationId: org._id });
  }
  const missingId = new mongoose.Types.ObjectId();
  h.memberships.set(missingId.toString(), { ...membership, _id: missingId, organisationId: new mongoose.Types.ObjectId() });
  let response = await h.request('/me?role=Administrator&userId=' + other._id, { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.user.id, user._id.toString());
  assert.equal(response.body.user.platformRole, 'user');
  assert.deepEqual(response.body.user.memberships, [{ id: membership._id.toString(), organisationId: organisation._id.toString(), organisationName: organisation.name, organisationType: organisation.type, role: 'supplier', status: 'active' }]);
  assert.doesNotMatch(response.text, /contactEmail|private address|secret@example/);
  safeResponse(response);
  // Trusted DB changes take effect immediately without reissuing the token.
  user.platformRole = 'platform_admin';
  membership.role = 'retailer';
  response = await h.request('/me', { token });
  assert.equal(response.body.user.platformRole, 'platform_admin');
  assert.equal(response.body.user.memberships[0].role, 'retailer');
  membership.status = 'revoked';
  assert.deepEqual((await h.request('/me', { token })).body.user.memberships, []);
});

test('missing or malformed authorization cannot reach the database', async t => {
  const h = await authHarness(t, config);
  for (const authorization of [undefined, '', 'Basic abc', 'Bearer bad', 'Bearer a.b.c', 'Bearer a.b.c extra']) {
    const response = await h.request('/me', { headers: authorization === undefined ? {} : { Authorization: authorization } });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    safeResponse(response);
  }
  assert.equal(h.calls.userReads, 0);
  assert.equal((await h.request('/logout', { method: 'POST' })).status, 401);
});

const badTokens = {
  expired: (user, now) => jwt.sign({ sub: user._id.toString(), tokenVersion: 0, iat: now - 100, exp: now - 1 }, config.secret, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  wrongSignature: user => signAccessToken(user._id.toString(), 0, { secret: randomBytes(32) }),
  wrongAlgorithm: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, config.secret, { algorithm: 'HS384', expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  unsigned: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, '', { algorithm: 'none' }),
  wrongIssuer: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, config.secret, { expiresIn: 900, issuer: 'evil', audience: JWT_AUDIENCE }),
  wrongAudience: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: 'evil' }),
  missingExpiry: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, config.secret, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  missingVersion: user => jwt.sign({ sub: user._id.toString() }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  invalidSubject: () => jwt.sign({ sub: 'platform_admin', tokenVersion: 0 }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  invalidVersion: user => jwt.sign({ sub: user._id.toString(), tokenVersion: '0' }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  negativeVersion: user => jwt.sign({ sub: user._id.toString(), tokenVersion: -1 }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  overlongLifetime: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, config.secret, { expiresIn: 901, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  futureIssued: (user, now) => jwt.sign({ sub: user._id.toString(), tokenVersion: 0, iat: now + 60 }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  futureNotBefore: user => jwt.sign({ sub: user._id.toString(), tokenVersion: 0 }, config.secret, { expiresIn: 900, notBefore: 30, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }),
  tamperedRole: user => {
    const token = tokenFor(user).split('.');
    const payload = JSON.parse(Buffer.from(token[1], 'base64url').toString());
    token[1] = Buffer.from(JSON.stringify({ ...payload, platformRole: 'platform_admin', sub: new mongoose.Types.ObjectId().toString() })).toString('base64url');
    return token.join('.');
  },
};
for (const [description, makeToken] of Object.entries(badTokens)) {
  test(`JWT validation rejects ${description}`, async t => {
    const h = await authHarness(t, config);
    const user = seedUser(h);
    const response = await h.request('/me', { token: makeToken(user, Math.floor(Date.now() / 1000)) });
    assert.equal(response.status, 401);
    assert.equal(h.calls.userReads, 0);
    safeResponse(response);
  });
}

test('signed role claims are ignored in favor of MongoDB', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  const token = jwt.sign({ sub: user._id.toString(), tokenVersion: 0, platformRole: 'platform_admin', memberships: [{ role: 'organization_admin' }] }, config.secret, { expiresIn: 900, issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
  const response = await h.request('/me', { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.user.platformRole, 'user');
  assert.deepEqual(response.body.user.memberships, []);
});

test('suspension, deactivation, deletion, and version changes invalidate existing tokens immediately', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  const token = tokenFor(user);
  for (const status of ['pending', 'suspended', 'inactive']) {
    user.status = status;
    assert.equal((await h.request('/me', { token })).status, 401);
  }
  user.status = 'active';
  user.tokenVersion++;
  assert.equal((await h.request('/me', { token })).status, 401);
  h.users.clear();
  assert.equal((await h.request('/me', { token })).status, 401);
});

test('logout increments the database version and invalidates all earlier sessions but permits fresh login', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  const other = seedUser(h, { email: 'other@example.invalid' });
  const first = await login(h);
  const second = await login(h);
  assert.notEqual(first.body.accessToken, second.body.accessToken);
  assert.equal((await h.request('/me', { token: second.body.accessToken })).status, 200);
  const response = await h.request('/logout', { method: 'POST', token: first.body.accessToken, body: { userId: other._id.toString(), tokenVersion: 900 } });
  assert.equal(response.status, 200);
  assert.equal(response.body.message, 'Logged out of all sessions.');
  assert.equal(user.tokenVersion, 1);
  assert.equal(other.tokenVersion, 0);
  assert.equal(h.calls.updates, 1);
  for (const token of [first.body.accessToken, second.body.accessToken]) {
    assert.equal((await h.request('/me', { token })).status, 401);
    assert.equal((await h.request('/logout', { method: 'POST', token })).status, 401);
  }
  const fresh = await login(h);
  assert.equal((await h.request('/me', { token: fresh.body.accessToken })).status, 200);
  safeResponse(response);
});

test('legacy documents without tokenVersion can authenticate and logout safely', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  delete user.tokenVersion;
  const response = await login(h);
  assert.equal(response.status, 200);
  assert.equal((await h.request('/logout', { method: 'POST', token: response.body.accessToken })).status, 200);
  assert.equal(user.tokenVersion, 1);
  assert.equal((await h.request('/me', { token: response.body.accessToken })).status, 401);
});

test('a failed logout database update cannot claim success', async t => {
  const h = await authHarness(t, config);
  const user = seedUser(h);
  t.mock.method(User.collection, 'updateOne', async () => ({ modifiedCount: 0 }));
  const response = await h.request('/logout', { method: 'POST', token: tokenFor(user) });
  assert.equal(response.status, 401);
  assert.equal(user.tokenVersion, 0);
});

test('login limits ten attempts per IP in fifteen minutes and cannot be bypassed with forwarded headers', async t => {
  const h = await authHarness(t, config);
  for (let attempt = 0; attempt < 10; attempt++) {
    // Validation failures count, before any hashing or database operation.
    assert.equal((await login(h, {})).status, 400);
  }
  // Forwarded headers are ignored; express-rate-limit may log a proxy configuration warning.
  const log = t.mock.method(console, 'error', () => {});
  const response = await h.request('/login', { body: {}, headers: { 'X-Forwarded-For': '198.51.100.1' } });
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.match(response.headers.get('ratelimit'), /r=0/);
  assert.equal(h.calls.userReads, 0);
  assert.equal(log.mock.callCount(), 0);
  safeResponse(response);
  // Login counters do not block the protected profile route.
  const user = seedUser(h);
  assert.equal((await h.request('/me', { token: tokenFor(user) })).status, 200);
});

test('registration has an independent limit of five attempts per IP', async t => {
  const h = await authHarness(t, config);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await h.request('/register', { body: {} })).status, 400);
  }
  assert.equal((await h.request('/register', { body: {} })).status, 429);
  assert.equal((await login(h, {})).status, 400);
});

test('unexpected persistence errors expose no submitted values, credentials, or tokens in responses or logs', async t => {
  const h = await authHarness(t, config);
  seedUser(h);
  const secretError = new Error(`failure ${password} ${passwordHash} ${config.secret.toString('hex')} mongodb://synthetic-user:synthetic-password@example.invalid`);
  const logs = t.mock.method(console, 'error', () => {});
  t.mock.method(User.collection, 'findOne', async () => { throw secretError; });
  const response = await login(h);
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { error: { message: 'Internal server error.' } });
  assert.deepEqual(logs.mock.calls.map(call => call.arguments), [['Unhandled request error.']]);
  safeResponse(response);
});

test('default user serialization strips hashes and token versions even after explicit internal selection', () => {
  const user = User.hydrate({ _id: new mongoose.Types.ObjectId(), fullName: fixture.fullName,
    email: fixture.email, passwordHash, tokenVersion: 9 });
  for (const serialized of [user.toJSON(), user.toObject()]) {
    assert.equal(serialized.passwordHash, undefined);
    assert.equal(serialized.tokenVersion, undefined);
    assert.equal(serialized.password, undefined);
  }
  assert.equal(User.schema.path('tokenVersion').options.select, false);
});

test('tokenVersion validation rejects invalid session counters', async () => {
  for (const tokenVersion of [-1, 1.1, Number.MAX_SAFE_INTEGER + 1, null]) {
    const user = new User({ fullName: fixture.fullName, email: fixture.email, passwordHash, tokenVersion });
    await assert.rejects(user.validate(), error => Boolean(error.errors?.tokenVersion));
  }
});

for (const secret of ['', 'short', '<replace-with-64-random-hex-characters>', 'a'.repeat(64), '0123456789abcdef'.repeat(4), 'z'.repeat(64)]) {
  test(`startup rejects missing or weak JWT configuration (${secret.length} characters) before opening a database`, async () => {
    await assert.rejects(run(process.execPath, ['dist/server.js'], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, JWT_SECRET: secret, MONGODB_URI: '' }, timeout: 10_000,
    }), error => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /JWT_SECRET must contain 64 hexadecimal characters/);
      assert.doesNotMatch(error.stdout + error.stderr, /MongoDB connected|listening on port|synthetic-password/);
      return true;
    });
  });
}
