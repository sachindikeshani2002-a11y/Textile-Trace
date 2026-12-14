import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { User } from '../dist/models/User.js';
import { Organisation } from '../dist/models/Organisation.js';
import { Membership } from '../dist/models/Membership.js';
import { integrationSkip, prepareTestCollections, withLocalMongo } from './helpers/localMongo.mjs';

test('MongoDB enforces unique memberships and emails and excludes password hashes', {
  skip: integrationSkip, timeout: 20_000,
}, () => withLocalMongo(async () => {
  await prepareTestCollections([User, Organisation, Membership]);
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
}));
