import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { authHarness } from './authHarness.mjs';
import { Product } from '../../dist/models/Product.js';
import { createProductRoutes } from '../../dist/routes/productRoutes.js';
import { notFound } from '../../dist/middleware/notFound.js';

export const productInput = () => ({
  name: 'Organic Cotton T-Shirt', sku: 'TSHIRT-001', description: 'Synthetic test garment.',
  category: 'apparel', materials: [{ name: 'Cotton', percentage: 95 }, { name: 'Elastane', percentage: 5 }],
  countryOfManufacture: 'Sri Lanka', imageUrls: ['https://images.example.invalid/cotton-shirt.jpg'],
});

export async function productHarness(t, config) {
  const h = await authHarness(t, config, { basePath: '/api/v1', configureApp(app) {
    app.use('/api/v1/organisations/:organisationId/products', createProductRoutes(config));
    app.use(notFound);
  } });
  const products = new Map();
  const queries = [];
  const clone = value => value ? { ...value, materials: value.materials?.map(item => ({ ...item })), imageUrls: [...(value.imageUrls ?? [])] } : null;
  const equals = (a, b) => a?.toString() === b?.toString();
  const matches = (document, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(item => matches(document, item));
    if (value instanceof RegExp) return value.test(document[key]);
    if (value && typeof value === 'object' && '$in' in value) return value.$in.some(item => equals(document[key], item));
    return equals(document[key], value);
  });
  function capture(operation, filter) {
    assert.ok(filter.manufacturerOrganisationId instanceof mongoose.Types.ObjectId, 'Every product database operation must include a trusted owner ObjectId.');
    queries.push({ operation, filter });
  }
  function unique(candidate, exceptId) {
    if ([...products.values()].some(item => item._id.toString() !== exceptId &&
        equals(item.manufacturerOrganisationId, candidate.manufacturerOrganisationId) && item.sku === candidate.sku)) {
      throw Object.assign(new Error('E11000 mongodb://private-credential@example.invalid sensitive SKU'), { code: 11000 });
    }
  }
  t.mock.method(Product.collection, 'insertOne', async document => {
    capture('insert', document);
    unique(document);
    products.set(document._id.toString(), clone(document));
    return { acknowledged: true, insertedId: document._id };
  });
  t.mock.method(Product.collection, 'findOne', async filter => {
    capture('findOne', filter);
    return clone([...products.values()].find(item => matches(item, filter)));
  });
  t.mock.method(Product.collection, 'find', (filter, options = {}) => {
    capture('find', filter);
    return { toArray: async () => {
      const records = [...products.values()].filter(item => matches(item, filter));
      records.sort((a, b) => {
        for (const [key, direction] of Object.entries(options.sort ?? {})) {
          const left = a[key] instanceof Date ? a[key].getTime() : a[key]?.toString();
          const right = b[key] instanceof Date ? b[key].getTime() : b[key]?.toString();
          if (left !== right) return (left < right ? -1 : 1) * direction;
        }
        return 0;
      });
      return records.slice(options.skip ?? 0, (options.skip ?? 0) + (options.limit ?? records.length)).map(clone);
    } };
  });
  t.mock.method(Product.collection, 'countDocuments', async filter => {
    capture('count', filter);
    return [...products.values()].filter(item => matches(item, filter)).length;
  });
  t.mock.method(Product.collection, 'findOneAndUpdate', async (filter, update, options) => {
    capture('update', filter);
    assert.equal(options.returnDocument, 'after');
    const current = [...products.values()].find(item => matches(item, filter));
    if (!current) return null;
    const candidate = { ...current, ...update.$set, __v: current.__v + update.$inc.__v };
    unique(candidate, current._id.toString());
    products.set(current._id.toString(), clone(candidate));
    return clone(candidate);
  });
  function seed({ role = 'manufacturer', platformRole = 'user', organisationType = 'manufacturer',
    userStatus = 'active', organisationStatus = 'active', membershipStatus = 'active' } = {}) {
    const user = { _id: new mongoose.Types.ObjectId(), fullName: 'Synthetic Person', email: 'person@example.invalid',
      status: userStatus, platformRole, emailVerified: false, tokenVersion: 0 };
    const organisation = { _id: new mongoose.Types.ObjectId(), name: 'Synthetic Textiles', type: organisationType, status: organisationStatus };
    const membership = { _id: new mongoose.Types.ObjectId(), userId: user._id, organisationId: organisation._id, role, status: membershipStatus };
    h.users.set(user._id.toString(), user);
    h.organisations.set(organisation._id.toString(), organisation);
    h.memberships.set(membership._id.toString(), membership);
    return { user, organisation, membership, path: `/organisations/${organisation._id}/products` };
  }
  function seedProduct(fixture, overrides = {}) {
    const product = new Product({ ...productInput(), manufacturerOrganisationId: fixture.organisation._id,
      createdBy: fixture.user._id, updatedBy: fixture.user._id, __v: 0,
      createdAt: new Date(), updatedAt: new Date(), ...overrides }).toObject();
    products.set(product._id.toString(), product);
    return product;
  }
  return { ...h, products, queries, seed, seedProduct };
}
