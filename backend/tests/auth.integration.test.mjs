import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import mongoose from 'mongoose';

// Dedicated opt-in loopback database only. Never use MONGODB_URI or Atlas.
const uri = process.env.TEXTILE_TRACE_TEST_MONGODB_URI;
test('real local MongoDB authentication: uniqueness, memberships, legacy counters, and logout', {
  skip: !uri && 'Set TEXTILE_TRACE_TEST_MONGODB_URI to a local MongoDB instance to run integration checks.',
  timeout: 30_000,
}, async () => {
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, 'mongodb:');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname), 'Only loopback MongoDB hosts are allowed.');
  assert.ok(!parsed.username && !parsed.password && !parsed.search && !parsed.hash, 'Test URI must not contain credentials or options.');
  assert.ok(parsed.pathname === '' || parsed.pathname === '/', 'Do not supply an existing database name.');

  process.env.NODE_ENV = 'test';
  process.env.PORT = '5000';
  process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
  process.env.MONGODB_URI = '';
  process.env.MONGODB_DNS_SERVERS = '';
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { default: app } = await import('../dist/app.js');
  const { User } = await import('../dist/models/User.js');
  const { Organisation } = await import('../dist/models/Organisation.js');
  const { Membership } = await import('../dist/models/Membership.js');
  const dbName = `textile_trace_auth_test_${randomUUID().replaceAll('-', '')}`;
  let server;
  try {
    await mongoose.connect(uri, {
      dbName, autoIndex: false, serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000,
    });
    await User.createIndexes();
    await Organisation.createIndexes();
    await Membership.createIndexes();
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/auth`;
    async function request(path, { method, body, token } = {}) {
      const response = await fetch(baseUrl + path, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await response.json();
      assert.doesNotMatch(JSON.stringify(result), /passwordHash|tokenVersion|\$2b\$/);
      return { status: response.status, body: result };
    }
    const input = { fullName: 'Synthetic Local Person', email: 'local@example.invalid', password: 'Synthetic local passphrase 42!' };
    const registered = await request('/register', { body: input });
    assert.equal(registered.status, 201);
    assert.equal(registered.body.user.status, 'pending');
    assert.equal(await Membership.countDocuments(), 0);
    assert.equal((await request('/register', { body: { ...input, email: ' LOCAL@EXAMPLE.INVALID ' } })).status, 409);
    assert.equal((await request('/login', { body: { email: input.email, password: input.password } })).status, 401);
    const userId = registered.body.user.id;
    const stored = await User.collection.findOne({ _id: new mongoose.Types.ObjectId(userId) });
    assert.match(stored.passwordHash, /^\$2b\$12\$/);
    assert.equal(stored.password, undefined);
    // Test-only activation of a synthetic user; no administrative API or real account.
    await User.updateOne({ _id: userId }, { $set: { status: 'active' } }, { runValidators: true });
    const credentials = { email: input.email, password: input.password };
    const first = await request('/login', { body: credentials });
    const second = await request('/login', { body: credentials });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const token = first.body.accessToken;
    const organisation = await Organisation.create({ name: 'Synthetic Local Textiles', type: 'supplier',
      contactEmail: 'contact@example.invalid', country: 'Sri Lanka', address: 'Synthetic address', status: 'active' });
    const membership = await Membership.create({ userId, organisationId: organisation._id, role: 'supplier', status: 'active' });
    const profile = await request('/me', { token });
    assert.equal(profile.status, 200);
    assert.equal(profile.body.user.platformRole, 'user');
    assert.equal(profile.body.user.memberships.length, 1);
    assert.equal(profile.body.user.memberships[0].role, 'supplier');
    await Membership.updateOne({ _id: membership._id }, { $set: { role: 'retailer' } }, { runValidators: true });
    assert.equal((await request('/me', { token })).body.user.memberships[0].role, 'retailer');
    await Organisation.updateOne({ _id: organisation._id }, { $set: { status: 'suspended' } }, { runValidators: true });
    assert.deepEqual((await request('/me', { token })).body.user.memberships, []);
    // Exercise MongoDB's absent-field match and $inc for a legacy User document.
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $unset: { tokenVersion: '' } });
    assert.equal((await request('/logout', { method: 'POST', token })).status, 200);
    const updated = await User.findById(userId).select('+tokenVersion');
    assert.equal(updated.tokenVersion, 1);
    for (const oldToken of [token, second.body.accessToken]) {
      assert.equal((await request('/me', { token: oldToken })).status, 401);
    }
    const fresh = await request('/login', { body: credentials });
    assert.equal(fresh.status, 200);
    assert.equal((await request('/me', { token: fresh.body.accessToken })).status, 200);
    const ordinary = await User.findById(userId).lean();
    assert.equal(ordinary.passwordHash, undefined);
    assert.equal(ordinary.tokenVersion, undefined);
  } finally {
    try {
      if (server?.listening) {
        await new Promise((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
          server.closeIdleConnections();
        });
      }
    } finally {
      try {
        if (mongoose.connection.readyState === 1) {
          assert.equal(mongoose.connection.name, dbName);
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    }
  }
});
