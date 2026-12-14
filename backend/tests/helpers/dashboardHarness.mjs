import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { authHarness } from './authHarness.mjs';
import { createAdminDashboardRoutes, createTenantDashboardRoutes } from '../../dist/routes/dashboardRoutes.js';
import { Certification } from '../../dist/models/Certification.js';
import { CertifierAssignment } from '../../dist/models/CertifierAssignment.js';
import { DigitalProductPassport } from '../../dist/models/DigitalProductPassport.js';
import { Evidence } from '../../dist/models/Evidence.js';
import { MaterialSourcing } from '../../dist/models/MaterialSourcing.js';
import { Membership } from '../../dist/models/Membership.js';
import { Organisation } from '../../dist/models/Organisation.js';
import { Product } from '../../dist/models/Product.js';
import { SupplierRelationship } from '../../dist/models/SupplierRelationship.js';
import { SupplyChainEvent } from '../../dist/models/SupplyChainEvent.js';
import { User } from '../../dist/models/User.js';
import { signAccessToken } from '../../dist/services/tokenService.js';

const read = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);
const scalar = value => value instanceof Date ? value.getTime()
  : value instanceof mongoose.Types.ObjectId ? value.toHexString() : value;
const equal = (left, right) => scalar(left) === scalar(right);

// Execute the operators used by these dashboards against synthetic collections.
function evaluate(value, row, variables) {
  if (typeof value === 'string' && value.startsWith('$$')) return read(variables, value.slice(2));
  if (typeof value === 'string' && value.startsWith('$')) return read(row, value.slice(1));
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const operation = Object.keys(value)[0];
  if (!operation?.startsWith('$')) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, evaluate(item, row, variables)]));
  }
  const args = value[operation].map(item => evaluate(item, row, variables));
  switch (operation) {
    case '$eq': return equal(...args);
    case '$lte': return scalar(args[0]) <= scalar(args[1]);
    case '$and': return args.every(Boolean);
    case '$ifNull': return args[0] ?? args[1];
    case '$cond': return args[0] ? args[1] : args[2];
    default: assert.fail('Unsupported test expression ' + operation);
  }
}

function matches(row, filter, variables) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$expr') return evaluate(expected, row, variables);
    if (key === '$or') return expected.some(branch => matches(row, branch, variables));
    const actual = row[key];
    if (expected && Object.getPrototypeOf(expected) === Object.prototype) {
      return Object.entries(expected).every(([operator, operand]) => {
        switch (operator) {
          case '$exists': return Object.hasOwn(row, key) === operand;
          case '$in': return operand.some(value => equal(actual, value));
          case '$gt': return scalar(actual) > scalar(operand);
          case '$lte': return scalar(actual) <= scalar(operand);
          default: assert.fail('Unsupported test predicate ' + operator);
        }
      });
    }
    return equal(actual, expected);
  });
}

export function runPipeline(input, pipeline, records, variables = {}) {
  return pipeline.reduce((rows, stage) => {
    const [operation, options] = Object.entries(stage)[0];
    const evaluateRow = (value, row) => evaluate(value, row, variables);
    switch (operation) {
      case '$match': return rows.filter(row => matches(row, options, variables));
      case '$lookup': return rows.map(row => {
        const foreignRows = records.get(options.from);
        assert.ok(foreignRows, 'Unknown test collection ' + options.from);
        const candidates = [...foreignRows.values()].filter(item => equal(item[options.foreignField], row[options.localField]));
        return { ...row, [options.as]: runPipeline(candidates, options.pipeline, records, evaluateRow(options.let, row)) };
      });
      case '$unwind': {
        const key = options.slice(1);
        return rows.flatMap(row => row[key].map(item => ({ ...row, [key]: item })));
      }
      case '$group': {
        const groups = new Map();
        for (const row of rows) {
          const id = evaluateRow(options._id, row);
          const key = JSON.stringify(id);
          const group = groups.get(key) ?? { _id: id, count: 0 };
          group.count += evaluateRow(options.count.$sum, row);
          groups.set(key, group);
        }
        return [...groups.values()];
      }
      case '$count': return rows.length ? [{ [options]: rows.length }] : [];
      case '$project': return rows.map(row => Object.fromEntries(Object.entries(options)
        .filter(([, value]) => value !== 0)
        .map(([key, value]) => [key, value === 1 ? row[key] : evaluateRow(value, row)])));
      case '$sort': return [...rows].sort((a, b) => {
        for (const [key, order] of Object.entries(options)) {
          if (!equal(a[key], b[key])) return scalar(a[key]) < scalar(b[key]) ? -order : order;
        }
        return 0;
      });
      case '$limit': return rows.slice(0, options);
      default: assert.fail('Unsupported test stage ' + operation);
    }
  }, input);
}

export async function dashboardHarness(t, config) {
  const h = await authHarness(t, config, { basePath: '/api/v1', configureApp(app) {
    app.use('/api/v1/dashboard', createAdminDashboardRoutes(config));
    app.use('/api/v1/organisations/:organisationId/dashboard', createTenantDashboardRoutes(config));
  } });
  const collections = [
    [Organisation, h.organisations], [Membership, h.memberships], [User, h.users],
    ...[Product, SupplierRelationship, MaterialSourcing, Evidence, Certification, CertifierAssignment,
      DigitalProductPassport, SupplyChainEvent].map(model => [model, new Map()]),
  ];
  const records = new Map(collections.map(([model, docs]) => [model.collection.name, docs]));
  const queries = [];
  for (const [model, docs] of collections) {
    t.mock.method(model.collection, 'aggregate', pipeline => {
      queries.push({ model: model.modelName, pipeline });
      return { toArray: async () => runPipeline([...docs.values()], pipeline, records) };
    });
    t.mock.method(model.collection, 'countDocuments', async filter => {
      queries.push({ model: model.modelName, filter });
      return [...docs.values()].filter(row => matches(row, filter)).length;
    });
  }

  function seed(model, values) {
    const row = { _id: new mongoose.Types.ObjectId(), ...values };
    records.get(model.collection.name).set(String(row._id), row);
    return row;
  }
  function organisation(type = 'manufacturer', values = {}) {
    return seed(Organisation, {
      type, status: 'active', name: 'Synthetic ' + type, country: 'Sri Lanka',
      contactEmail: 'confidential@example.invalid', address: 'Private address', ...values,
    });
  }
  function user(values = {}) {
    return seed(User, {
      status: 'active', platformRole: 'user', fullName: 'Synthetic Person', email: 'confidential@example.invalid',
      passwordHash: 'synthetic-password-hash', tokenVersion: 0, ...values,
    });
  }
  function member(actor, org, role = org.type, status = 'active') {
    return seed(Membership, { userId: actor._id, organisationId: org._id, role, status });
  }
  const token = actor => signAccessToken(String(actor._id), actor.tokenVersion, config);
  const tenant = (actor, org, role = org.type, options = {}) =>
    h.request('/organisations/' + org._id + '/dashboard/' + role, { token: token(actor), ...options });
  const platform = (actor, options = {}) => h.request('/dashboard/admin', { token: token(actor), ...options });

  return { ...h, seed, organisation, user, member, token, tenant, platform, queries };
}

export { Product, SupplierRelationship, MaterialSourcing, Evidence, Certification, CertifierAssignment,
  DigitalProductPassport, SupplyChainEvent };
