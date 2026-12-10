import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import { integrationSkip, prepareTestCollections, withLocalMongo } from './helpers/localMongo.mjs';
import { exerciseBackendWorkflow, workflowOrigin } from './helpers/backendWorkflow.mjs';
import { startTestHttp } from './helpers/authHarness.mjs';

test('real isolated MongoDB runs the mounted API workflow, concurrent writes, indexes and rollback', {
  skip: integrationSkip, timeout: 60_000,
}, t => withLocalMongo(async () => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = '';
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.PUBLIC_PASSPORT_FRONTEND_URL = workflowOrigin;
  const { default: app } = await import('../dist/app.js');
  const { readAuthConfig } = await import('../dist/config/auth.js');
  const { signAccessToken } = await import('../dist/services/tokenService.js');
  const names = ['User', 'Organisation', 'Membership', 'Product', 'SupplierRelationship', 'MaterialSourcing',
    'Evidence', 'Certification', 'CertifierAssignment', 'SupplyChainEvent', 'DigitalProductPassport'];
  const models = await Promise.all(names.map(async name => (await import('../dist/models/' + name + '.js'))[name]));
  const [User, Organisation, Membership, Product, SupplierRelationship, MaterialSourcing, , ,
    CertifierAssignment, SupplyChainEvent, DigitalProductPassport] = models;
  await prepareTestCollections(models);

  const indexes = await Promise.all([Membership, SupplierRelationship, MaterialSourcing, CertifierAssignment,
    DigitalProductPassport].map(model => model.collection.listIndexes().toArray()));
  assert.deepEqual(indexes.map(rows => rows.filter(index => index.unique).length), [1, 1, 1, 1, 2]);

  const config = readAuthConfig();
  async function organisation(type) {
    return Organisation.create({ type, status: 'active', name: 'Synthetic ' + type, country: 'Sri Lanka',
      contactEmail: type + '@example.invalid', address: 'Synthetic test address' });
  }
  async function actor(name, org, platformRole = 'user') {
    const user = await User.create({ fullName: 'Synthetic ' + name, email: name + '@example.invalid',
      passwordHash: '$2b$12$' + 'a'.repeat(53), status: 'active', platformRole });
    if (org) await Membership.create({ userId: user._id, organisationId: org._id, role: org.type, status: 'active' });
    return { organisation: org, token: signAccessToken(String(user._id), 0, config) };
  }
  const administrator = await actor('administrator', undefined, 'platform_admin');
  const manufacturer = { organisation: await organisation('manufacturer') };
  const supplier = await actor('supplier', await organisation('supplier'));
  const reviewer = await actor('reviewer', await organisation('certifier'));
  const request = await startTestHttp(t, app);
  const { product, event } = await exerciseBackendWorkflow(request, {
    administrator, manufacturer, supplier, reviewer,
    enrol: (userId, organisationId) => Membership.create({ userId, organisationId, role: 'manufacturer', status: 'active' }),
    assign: (productId, manufacturerOrganisationId, certifierOrganisationId) =>
      CertifierAssignment.create({ productId, manufacturerOrganisationId, certifierOrganisationId, active: true }),
    productRevision: async id => (await Product.findById(id).select('__v')).__v,
  });

  const passport = await DigitalProductPassport.findOne({ productId: product.id });
  await assert.rejects(DigitalProductPassport.create({
    productId: product.id, manufacturerOrganisationId: manufacturer.organisation._id, publicId: randomBytes(16).toString('hex'),
  }), { code: 11000 });
  await assert.rejects(DigitalProductPassport.create({
    productId: new mongoose.Types.ObjectId(), manufacturerOrganisationId: manufacturer.organisation._id, publicId: passport.publicId,
  }), { code: 11000 });

  const before = await SupplyChainEvent.findById(event.id).lean();
  const abort = new Error('Synthetic rollback marker');
  await assert.rejects(mongoose.connection.transaction(async session => {
    await SupplyChainEvent.updateOne({ _id: event.id }, { $set: { voidReason: 'Uncommitted test value' } }, { session });
    throw abort;
  }), error => error === abort);
  assert.equal((await SupplyChainEvent.findById(event.id)).voidReason, before.voidReason);
}));
