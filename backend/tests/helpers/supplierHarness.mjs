import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { authHarness } from './authHarness.mjs';
import { productInput } from './productHarness.mjs';
import { createProductRoutes } from '../../dist/routes/productRoutes.js';
import { createSupplierRoutes } from '../../dist/routes/supplierRoutes.js';
import { Product } from '../../dist/models/Product.js';
import { Organisation } from '../../dist/models/Organisation.js';
import { SupplierRelationship } from '../../dist/models/SupplierRelationship.js';
import { MaterialSourcing } from '../../dist/models/MaterialSourcing.js';
import { signAccessToken } from '../../dist/services/tokenService.js';
import { notFound } from '../../dist/middleware/notFound.js';

// No database connection. Actual middleware, services, Mongoose casting/validation, and HTTP run.
// This transaction double verifies session propagation/rollback, not MongoDB's storage engine.
export async function supplierHarness(t, config, options = {}) {
  const h = await authHarness(t, config, { basePath: options.basePath ?? '/api/v1/organisations', application: options.application, configureApp(app) {
    options.configureApp?.(app);
    app.use('/api/v1/organisations/:organisationId/products', createProductRoutes(config));
    app.use('/api/v1/organisations/:organisationId', createSupplierRoutes(config));
    app.use(notFound);
  } });
  const relationships = new Map(), sourcing = new Map(), products = new Map(), queries = [];
  const equals = (a, b) => a?.toString() === b?.toString();
  const clone = value => value ? { ...value, ...(value.materials ? { materials: value.materials.map(item => ({ ...item })) } : {}) } : null;
  const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => {
    if (value instanceof RegExp) return value.test(doc[key]);
    if (value && typeof value === 'object' && '$in' in value) return value.$in.some(item => equals(doc[key], item));
    if (value && typeof value === 'object' && '$exists' in value) return (doc[key] !== undefined) === value.$exists;
    if (value && typeof value === 'object' && '$ne' in value) return !equals(doc[key], value.$ne);
    if (value && typeof value === 'object' && '$gt' in value) return doc[key] > value.$gt;
    return equals(doc[key], value);
  });
  const project = (doc, projection = {}) => {
    if (!doc) return null;
    const includes = Object.keys(projection).filter(key => projection[key] === 1);
    return includes.length ? Object.fromEntries(['_id', ...includes].filter(key => key in doc).map(key => [key, doc[key]])) : clone(doc);
  };
  const duplicate = () => { throw Object.assign(new Error('mongodb://private-credential@example.invalid'), { code: 11000 }); };
  function unique(Model, map, doc, exceptId) {
    for (const other of map.values()) {
      if (equals(other._id, exceptId)) continue;
      if (Model === SupplierRelationship && ['pending', 'active'].includes(doc.status) && ['pending', 'active'].includes(other.status) &&
          equals(doc.manufacturerOrganisationId, other.manufacturerOrganisationId) && equals(doc.supplierOrganisationId, other.supplierOrganisationId)) duplicate();
      if (Model === MaterialSourcing && equals(doc.productId, other.productId) &&
          equals(doc.supplierRelationshipId, other.supplierRelationshipId) && doc.materialName === other.materialName) duplicate();
    }
  }
  for (const [Model, map] of [[Organisation, h.organisations], [SupplierRelationship, relationships], [MaterialSourcing, sourcing], [Product, products], ...(options.additionalModels ?? [])]) {
    function capture(operation, filter, options = {}) {
      if (Model === Product || Model === MaterialSourcing) assert.ok(filter.manufacturerOrganisationId, 'Product/sourcing operations must include owner.');
      if (Model === SupplierRelationship) assert.ok(filter.manufacturerOrganisationId || filter.supplierOrganisationId, 'Relationships must be participant-scoped.');
      queries.push({ model: Model.modelName, operation, filter, session: options.session });
    }
    t.mock.method(Model.collection, 'findOne', async (filter, options = {}) => {
      capture('findOne', filter, options);
      return project([...map.values()].find(doc => matches(doc, filter)), options.projection);
    });
    t.mock.method(Model.collection, 'find', (filter, options = {}) => {
      capture('find', filter, options);
      return { toArray: async () => {
        const docs = [...map.values()].filter(doc => matches(doc, filter));
        docs.sort((a, b) => {
          for (const [key, direction] of Object.entries(options.sort ?? {})) {
            const left = a[key] instanceof Date ? a[key].getTime() : a[key]?.toString();
            const right = b[key] instanceof Date ? b[key].getTime() : b[key]?.toString();
            if (left !== right) return (left < right ? -1 : 1) * direction;
          }
          return 0;
        });
        return docs.slice(options.skip ?? 0, (options.skip ?? 0) + (options.limit ?? docs.length)).map(doc => project(doc, options.projection));
      } };
    });
    t.mock.method(Model.collection, 'countDocuments', async filter => {
      capture('count', filter);
      return [...map.values()].filter(doc => matches(doc, filter)).length;
    });
    t.mock.method(Model.collection, 'insertOne', async (doc, options = {}) => {
      capture('insert', doc, options);
      unique(Model, map, doc);
      map.set(doc._id.toString(), clone(doc));
      return { acknowledged: true, insertedId: doc._id };
    });
    t.mock.method(Model.collection, 'findOneAndUpdate', async (filter, update, options) => {
      capture('update', filter, options);
      assert.equal(options.returnDocument, 'after');
      const current = [...map.values()].find(doc => matches(doc, filter));
      if (!current) return null;
      const candidate = { ...current, ...update.$set };
      for (const [key, amount] of Object.entries(update.$inc ?? {})) candidate[key] = (candidate[key] ?? 0) + amount;
      unique(Model, map, candidate, current._id);
      map.set(current._id.toString(), clone(candidate));
      return project(candidate, options.projection);
    });
  }
  let tail = Promise.resolve();
  const session = new class SyntheticSession { syntheticSession = true; }();
  t.mock.method(mongoose.connection, 'transaction', async callback => {
    const previous = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    await previous;
    const maps = [relationships, sourcing, products, ...(options.additionalModels ?? []).map(([, records]) => records)];
    const snapshots = maps.map(map => [...map.entries()].map(([key, value]) => [key, clone(value)]));
    try { return await callback(session); } catch (error) {
      maps.forEach((map, index) => { map.clear(); snapshots[index].forEach(([key, value]) => map.set(key, value)); });
      throw error;
    } finally { release(); }
  });
  function seed(type = 'manufacturer', role = type, overrides = {}) {
    const user = { _id: new mongoose.Types.ObjectId(), fullName: 'Synthetic Person', email: 'private@example.invalid',
      status: 'active', platformRole: 'user', tokenVersion: 0, ...overrides.user };
    const organisation = { _id: new mongoose.Types.ObjectId(), name: 'Synthetic ' + type, type, status: 'active',
      country: 'Sri Lanka', contactEmail: 'private@example.invalid', address: 'Confidential address', ...overrides.organisation };
    const membership = { _id: new mongoose.Types.ObjectId(), userId: user._id, organisationId: organisation._id, role, status: 'active', ...overrides.membership };
    h.users.set(user._id.toString(), user); h.organisations.set(organisation._id.toString(), organisation);
    h.memberships.set(membership._id.toString(), membership);
    return { user, organisation, membership, path: '/' + organisation._id,
      token: signAccessToken(user._id.toString(), user.tokenVersion, config) };
  }
  const request = (f, suffix, options = {}) => h.request(f.path + suffix, { token: f.token, ...options });
  function seedRelationship(manufacturer, supplier, status = 'pending') {
    const doc = new SupplierRelationship({ manufacturerOrganisationId: manufacturer.organisation._id,
      supplierOrganisationId: supplier.organisation._id, initiatedBy: manufacturer.user._id, status,
      __v: 0, createdAt: new Date(), updatedAt: new Date() }).toObject();
    relationships.set(doc._id.toString(), doc); return doc;
  }
  function seedProduct(f, overrides = {}) {
    const doc = new Product({ ...productInput(), manufacturerOrganisationId: f.organisation._id,
      createdBy: f.user._id, updatedBy: f.user._id, __v: 0, createdAt: new Date(), updatedAt: new Date(), ...overrides }).toObject();
    products.set(doc._id.toString(), doc); return doc;
  }
  return { ...h, requestAs: request, seed, seedRelationship, seedProduct, relationships, sourcing, products, queries, session };
}
