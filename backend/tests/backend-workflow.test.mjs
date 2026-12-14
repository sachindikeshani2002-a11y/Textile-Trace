import { randomBytes } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import { exerciseBackendWorkflow, workflowOrigin } from './helpers/backendWorkflow.mjs';
import { runPipeline } from './helpers/dashboardHarness.mjs';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.PUBLIC_PASSPORT_FRONTEND_URL = workflowOrigin;

const { default: application } = await import('../dist/app.js');
const { readAuthConfig } = await import('../dist/config/auth.js');
const { supplierHarness } = await import('./helpers/supplierHarness.mjs');
const { Product } = await import('../dist/models/Product.js');
const { Organisation } = await import('../dist/models/Organisation.js');
const { User } = await import('../dist/models/User.js');
const { SupplierRelationship } = await import('../dist/models/SupplierRelationship.js');
const { MaterialSourcing } = await import('../dist/models/MaterialSourcing.js');
const { Evidence } = await import('../dist/models/Evidence.js');
const { Certification } = await import('../dist/models/Certification.js');
const { CertifierAssignment } = await import('../dist/models/CertifierAssignment.js');
const { SupplyChainEvent } = await import('../dist/models/SupplyChainEvent.js');
const { DigitalProductPassport } = await import('../dist/models/DigitalProductPassport.js');

test('mounted backend API completes the manufacturer, supplier, certifier and public passport workflow', async t => {
  const assignments = new Map();
  const additionalModels = [[CertifierAssignment, assignments], ...[Evidence, Certification, SupplyChainEvent,
    DigitalProductPassport].map(model => [model, new Map()])];
  const h = await supplierHarness(t, readAuthConfig(), { application, basePath: '/api/v1', additionalModels });
  const collections = [[Product, h.products], [Organisation, h.organisations], [User, h.users],
    [SupplierRelationship, h.relationships], [MaterialSourcing, h.sourcing], ...additionalModels];
  const records = new Map(collections.map(([model, docs]) => [model.collection.name, docs]));
  for (const [model, rows] of collections) {
    t.mock.method(model.collection, 'aggregate', pipeline => ({
      toArray: async () => runPipeline([...rows.values()], pipeline, records),
    }));
  }
  // The platform product count is intentionally unscoped. Tenant counts still use the existing scoped double.
  const productCount = Product.collection.countDocuments;
  t.mock.method(Product.collection, 'countDocuments', async filter =>
    Object.keys(filter).length === 0 ? h.products.size : productCount(filter));
  const administrator = h.seed('manufacturer', 'manufacturer', { user: { platformRole: 'platform_admin' } });
  const manufacturer = h.seed();
  const supplier = h.seed('supplier');
  const reviewer = h.seed('certifier');
  await exerciseBackendWorkflow(h.request, {
    administrator, manufacturer, supplier, reviewer,
    enrol(userId, organisationId) {
      const _id = new mongoose.Types.ObjectId();
      h.memberships.set(String(_id), { _id, userId: new mongoose.Types.ObjectId(userId), organisationId,
        role: 'manufacturer', status: 'active' });
    },
    assign(productId, manufacturerOrganisationId, certifierOrganisationId) {
      const assignment = new CertifierAssignment({ productId, manufacturerOrganisationId, certifierOrganisationId,
        active: true, __v: 0 }).toObject();
      assignments.set(String(assignment._id), assignment);
    },
    productRevision(productId) { return h.products.get(productId).__v; },
  });
});
