import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import mongoose from 'mongoose';
import { User, USER_STATUSES, PLATFORM_ROLES } from '../dist/models/User.js';
import { Organisation, ORGANISATION_TYPES, ORGANISATION_STATUSES } from '../dist/models/Organisation.js';
import { Membership, MEMBERSHIP_ROLES, MEMBERSHIP_STATUSES } from '../dist/models/Membership.js';

// Synthetic encoded fixture only; no hashing, real identities, environment loading, or connections.
const passwordHash = `$2b$12$${'a'.repeat(53)}`;
const validUser = () => ({ fullName: 'Test Person', email: 'person@example.invalid', passwordHash });
const validOrganisation = () => ({
  name: 'Test Textiles', type: 'manufacturer', contactEmail: 'contact@example.invalid',
  country: 'Sri Lanka', address: 'Synthetic test address',
});
const validMembership = () => ({
  userId: new mongoose.Types.ObjectId(), organisationId: new mongoose.Types.ObjectId(), role: 'supplier',
});

async function expectInvalid(document, field) {
  await assert.rejects(document.validate(), error => {
    assert.ok(error.errors?.[field], `Expected a validation error for ${field}`);
    return true;
  });
}

test('valid models have safe defaults and timestamp support', async () => {
  for (const [Model, input] of [[User, validUser()], [Organisation, validOrganisation()], [Membership, validMembership()]]) {
    const document = new Model(input);
    await document.validate();
    assert.equal(document.status, 'pending');
    assert.equal(Model.schema.options.timestamps, true);
    assert.equal(Model.schema.path('createdAt').instance, 'Date');
    assert.equal(Model.schema.path('updatedAt').instance, 'Date');
  }
  const user = new User(validUser());
  assert.equal(user.emailVerified, false);
  assert.equal(user.platformRole, 'user');
});

test('normalizes both email fields and trims descriptive fields', async () => {
  const user = new User({ ...validUser(), fullName: '  Test Person  ', email: '  PERSON@Example.Invalid  ' });
  const organisation = new Organisation({
    ...validOrganisation(), name: '  Test Textiles  ', contactEmail: '  CONTACT@Example.Invalid  ',
    country: '  Sri Lanka  ', address: '  Synthetic test address  ',
  });
  await user.validate();
  await organisation.validate();
  assert.equal(user.email, 'person@example.invalid');
  assert.equal(user.fullName, 'Test Person');
  assert.equal(organisation.contactEmail, 'contact@example.invalid');
  assert.equal(organisation.name, 'Test Textiles');
  assert.equal(organisation.country, 'Sri Lanka');
  assert.equal(organisation.address, 'Synthetic test address');
});

for (const [Model, fixture, fields] of [
  [User, validUser, ['fullName', 'email', 'passwordHash']],
  [Organisation, validOrganisation, ['name', 'type', 'contactEmail', 'country', 'address']],
  [Membership, validMembership, ['userId', 'organisationId', 'role']],
]) {
  for (const field of fields) {
    test(`${Model.modelName} requires ${field}`, async () => {
      for (const value of [undefined, null, '']) {
        await expectInvalid(new Model({ ...fixture(), [field]: value }), field);
      }
    });
  }
}

for (const [Model, fixture, field, allowed] of [
  [User, validUser, 'status', USER_STATUSES],
  [User, validUser, 'platformRole', PLATFORM_ROLES],
  [Organisation, validOrganisation, 'type', ORGANISATION_TYPES],
  [Organisation, validOrganisation, 'status', ORGANISATION_STATUSES],
  [Membership, validMembership, 'role', MEMBERSHIP_ROLES],
  [Membership, validMembership, 'status', MEMBERSHIP_STATUSES],
]) {
  test(`${Model.modelName} validates ${field}`, async () => {
    for (const value of allowed) await new Model({ ...fixture(), [field]: value }).validate();
    for (const value of ['unsupported', '', null]) {
      await expectInvalid(new Model({ ...fixture(), [field]: value }), field);
    }
  });
}

test('rejects invalid emails, blank text, oversized fields and invalid verification flags', async () => {
  for (const [Model, fixture, field] of [[User, validUser, 'email'], [Organisation, validOrganisation, 'contactEmail']]) {
    for (const value of ['missing-at.example', '@example.invalid', 'test@', 'two@@example.invalid', 'test person@example.invalid', 'a'.repeat(255) + '@example.invalid']) {
      await expectInvalid(new Model({ ...fixture(), [field]: value }), field);
    }
  }
  for (const [Model, fixture, field, limit] of [
    [User, validUser, 'fullName', 120], [Organisation, validOrganisation, 'name', 200],
    [Organisation, validOrganisation, 'country', 100], [Organisation, validOrganisation, 'address', 500],
  ]) {
    for (const value of ['   ', 'a'.repeat(limit + 1)]) {
      await expectInvalid(new Model({ ...fixture(), [field]: value }), field);
    }
  }
  for (const value of [null, 'not-a-boolean']) {
    await expectInvalid(new User({ ...validUser(), emailVerified: value }), 'emailVerified');
  }
});

test('rejects plaintext and malformed hashes; accepts encoded bcrypt and Argon2id', async () => {
  for (const value of ['plaintext-password', 'a'.repeat(100), '$2b$12$bad', '$argon2id$bad']) {
    await expectInvalid(new User({ ...validUser(), passwordHash: value }), 'passwordHash');
  }
  await new User({ ...validUser(), passwordHash: `$argon2id$v=19$m=65536,t=3,p=1$${'A'.repeat(22)}$${'B'.repeat(43)}` }).validate();
  const user = new User({ ...validUser(), password: 'must-not-be-stored' });
  assert.equal(user.get('password'), undefined);
  assert.equal(user.toObject().password, undefined);
});

test('serialization removes the hash even from an explicitly loaded document', () => {
  const user = User.hydrate({ _id: new mongoose.Types.ObjectId(), ...validUser() });
  assert.equal(user.passwordHash, passwordHash);
  assert.equal(user.toObject().passwordHash, undefined);
  assert.equal(user.toJSON().passwordHash, undefined);
  assert.ok(!JSON.stringify(user).includes(passwordHash));
});

test('ordinary hydrated and lean queries send password exclusion to the driver', async () => {
  // Mock only the driver boundary, exercising actual Mongoose query projection.
  const findOne = mock.method(User.collection, 'findOne', async (_filter, options) => {
    if (options.projection.fullName === 1) {
      // An inclusion projection omits all fields other than these (and _id).
      assert.deepEqual(options.projection, { fullName: 1, email: 1 });
    } else {
      assert.equal(options.projection.passwordHash, 0);
    }
    return null;
  });
  const find = mock.method(User.collection, 'find', (_filter, options) => {
    assert.equal(options.projection.passwordHash, 0);
    return { toArray: async () => [] };
  });
  try {
    await User.findOne({ email: 'person@example.invalid' });
    await User.findOne({}).lean();
    await User.findOne({}).select('fullName email');
    await User.find({});
    await User.find({}).lean();
    assert.equal(findOne.mock.callCount(), 3);
    assert.equal(find.mock.callCount(), 2);
  } finally {
    findOne.mock.restore();
    find.mock.restore();
  }
});

test('memberships reject malformed ObjectId references and accept ObjectIds or hex strings', async () => {
  for (const field of ['userId', 'organisationId']) {
    for (const value of ['not-an-object-id', 'abcdefghijkl', 123, {}, []]) {
      await expectInvalid(new Membership({ ...validMembership(), [field]: value }), field);
    }
    const id = new mongoose.Types.ObjectId();
    const membership = new Membership({ ...validMembership(), [field]: id.toHexString() });
    await membership.validate();
    assert.ok(membership[field].equals(id));
  }
  assert.equal(Membership.schema.path('userId').options.ref, 'User');
  assert.equal(Membership.schema.path('organisationId').options.ref, 'Organisation');
});

test('declares unique user email and user/organisation pair indexes', () => {
  assert.ok(User.schema.indexes().some(([keys, options]) => keys.email === 1 && options.unique));
  assert.ok(Membership.schema.indexes().some(([keys, options]) =>
    keys.userId === 1 && keys.organisationId === 1 && Object.keys(keys).length === 2 && options.unique));
  assert.ok(Organisation.schema.indexes().some(([keys]) => keys.type === 1 && keys.status === 1));
});

test('membership roles vary by organisation and platform admins have no implicit memberships', async () => {
  const user = new User({ ...validUser(), platformRole: 'platform_admin' });
  const first = new Membership({ ...validMembership(), userId: user._id, role: 'supplier' });
  const second = new Membership({ ...validMembership(), userId: user._id, role: 'organization_admin' });
  await user.validate();
  await first.validate();
  await second.validate();
  assert.equal(first.role, 'supplier');
  assert.equal(second.role, 'organization_admin');
  assert.ok(!first.organisationId.equals(second.organisationId));
  assert.equal(User.schema.path('organisationId'), undefined);
  await expectInvalid(new Membership({ ...validMembership(), role: 'platform_admin' }), 'role');
});
