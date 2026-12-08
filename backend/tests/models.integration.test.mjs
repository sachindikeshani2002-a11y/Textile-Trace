import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { userSchema } from '../dist/models/User.js';
import { organisationSchema } from '../dist/models/Organisation.js';
import { membershipSchema } from '../dist/models/Membership.js';

// Opt-in only. Never load .env, use MONGODB_URI, or connect to Atlas.
const uri = process.env.TEXTILE_TRACE_TEST_MONGODB_URI;

test('MongoDB enforces unique memberships and emails and excludes password hashes', {
  skip: !uri && 'Set TEXTILE_TRACE_TEST_MONGODB_URI to a local MongoDB instance to run integration checks.',
  timeout: 20_000,
}, async () => {
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, 'mongodb:');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname), 'Only loopback MongoDB hosts are allowed.');
  assert.ok(!parsed.username && !parsed.password && !parsed.search && !parsed.hash, 'Test URI must not contain credentials or options.');
  assert.ok(parsed.pathname === '' || parsed.pathname === '/', 'Do not supply an existing database name.');

  const dbName = `textile_trace_test_${randomUUID().replaceAll('-', '')}`;
  const connection = mongoose.createConnection(uri, {
    dbName, autoIndex: false, serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000,
  });
  try {
    await connection.asPromise();
    const User = connection.model('User', userSchema);
    const Organisation = connection.model('Organisation', organisationSchema);
    const Membership = connection.model('Membership', membershipSchema);
    await User.createIndexes();
    await Organisation.createIndexes();
    await Membership.createIndexes();
    const indexes = await Membership.collection.listIndexes().toArray();
    assert.ok(indexes.some(index => index.unique && index.key.userId === 1 && index.key.organisationId === 1));

    const passwordHash = `$2b$12$${'a'.repeat(53)}`;
    const user = await User.create({ fullName: 'Synthetic Person', email: '  PERSON@Example.Invalid ', passwordHash });
    const organisation = await Organisation.create({
      name: 'Synthetic Textiles', type: 'supplier', contactEmail: 'test@example.invalid',
      country: 'Sri Lanka', address: 'Synthetic test address',
    });
    await assert.rejects(User.create({ fullName: 'Duplicate Test', email: 'person@example.invalid', passwordHash }), { code: 11000 });
    const membership = { userId: user._id, organisationId: organisation._id, role: 'supplier' };
    await Membership.create(membership);
    for (const status of ['active', 'pending', 'revoked']) {
      await assert.rejects(Membership.create({ ...membership, status, role: 'organization_admin' }), { code: 11000 });
    }
    // Multiple organisations and multiple users remain valid.
    await Membership.create({ ...membership, organisationId: new mongoose.Types.ObjectId(), role: 'retailer' });
    await Membership.create({ ...membership, userId: new mongoose.Types.ObjectId() });
    assert.equal(await Membership.countDocuments(), 3);

    const ordinary = await User.findById(user._id);
    const lean = await User.findById(user._id).lean();
    assert.equal(ordinary.passwordHash, undefined);
    assert.equal(lean.passwordHash, undefined);
    const explicitlySelected = await User.findById(user._id).select('+passwordHash');
    assert.equal(explicitlySelected.passwordHash, passwordHash);
    assert.equal(explicitlySelected.toJSON().passwordHash, undefined);
    const populated = await Membership.findOne(membership).populate('userId');
    assert.equal(populated.userId.passwordHash, undefined);
    assert.ok(ordinary.createdAt instanceof Date);
    assert.ok(ordinary.updatedAt instanceof Date);
  } finally {
    try {
      // Cleanup is limited to this run's randomly named, isolated test database.
      if (connection.readyState === 1) {
        assert.equal(connection.name, dbName);
        await connection.dropDatabase();
      }
    } finally {
      await connection.close();
    }
  }
});
