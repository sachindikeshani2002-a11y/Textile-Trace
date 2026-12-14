import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import mongoose from 'mongoose';
import { User } from '../../dist/models/User.js';
import { Membership } from '../../dist/models/Membership.js';
import { Organisation } from '../../dist/models/Organisation.js';
import { createAuthRoutes } from '../../dist/routes/authRoutes.js';
import { errorHandler } from '../../dist/middleware/errorHandler.js';
import { authResponseHeaders } from '../../dist/middleware/authenticate.js';

// Only the MongoDB driver boundary is replaced. Real routes, validators,
// Mongoose casting/projections, bcrypt, JWTs, and HTTP requests run normally.
export async function authHarness(t, config, options = {}) {
  const users = new Map();
  const memberships = new Map();
  const organisations = new Map();
  const calls = { userReads: 0, membershipReads: 0, inserts: 0, updates: 0 };
  const guard = () => { throw new Error('Database connections are forbidden in authentication tests.'); };
  t.mock.method(mongoose, 'connect', guard);
  t.mock.method(mongoose, 'createConnection', guard);
  t.mock.method(mongoose.connection, 'openUri', guard);

  const equals = (left, right) => left?.toString() === right?.toString();
  function matches(document, filter) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === '$or') return value.some(item => matches(document, item));
      if (value && typeof value === 'object' && '$in' in value) {
        return value.$in.some(item => equals(document[key], item));
      }
      if (value && typeof value === 'object' && '$exists' in value) {
        return (document[key] !== undefined) === value.$exists;
      }
      return equals(document[key], value);
    });
  }
  function project(document, projection = {}) {
    if (!document) return null;
    const includes = Object.entries(projection).filter(([, value]) => value === 1).map(([key]) => key);
    const result = includes.length
      ? Object.fromEntries(['_id', ...includes].filter(key => key in document).map(key => [key, document[key]]))
      : { ...document };
    for (const [key, value] of Object.entries(projection)) if (value === 0) delete result[key];
    return result;
  }

  t.mock.method(User.collection, 'insertOne', async document => {
    calls.inserts++;
    if ([...users.values()].some(user => user.email === document.email)) {
      throw Object.assign(new Error(`E11000 sensitive duplicate: ${document.email} ${document.passwordHash}`), { code: 11000 });
    }
    users.set(document._id.toString(), { ...document });
    return { acknowledged: true, insertedId: document._id };
  });
  t.mock.method(User.collection, 'findOne', async (filter, options = {}) => {
    calls.userReads++;
    return project([...users.values()].find(user => matches(user, filter)), options.projection);
  });
  t.mock.method(User.collection, 'updateOne', async (filter, update) => {
    calls.updates++;
    const user = [...users.values()].find(item => matches(item, filter));
    if (!user) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    assert.deepEqual(update.$inc, { tokenVersion: 1 });
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    Object.assign(user, update.$set);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(Membership.collection, 'find', (filter, options = {}) => {
    calls.membershipReads++;
    assert.equal(filter.status, 'active');
    return { toArray: async () => [...memberships.values()].filter(item => matches(item, filter))
      .map(item => project(item, options.projection)) };
  });
  t.mock.method(Organisation.collection, 'find', (filter, options = {}) => {
    assert.equal(filter.status, 'active');
    return { toArray: async () => [...organisations.values()].filter(item => matches(item, filter))
      .map(item => project(item, options.projection)) };
  });
  for (const [model, records] of [[Organisation, organisations], [Membership, memberships]]) {
    t.mock.method(model.collection, 'findOne', async (filter, options = {}) =>
      project([...records.values()].find(item => matches(item, filter)), options.projection));
  }
  t.mock.method(Membership.collection, 'updateOne', async (filter, update) => {
    const membership = [...memberships.values()].find(item => matches(item, filter));
    if (!membership) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    Object.assign(membership, update.$set);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  const app = options.application ?? express();
  if (!options.application) {
    app.use(authResponseHeaders);
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/v1/auth', createAuthRoutes(config));
    options.configureApp?.(app);
    app.use(errorHandler);
  }
  const request = await startTestHttp(t, app, options.basePath ?? '/api/v1/auth');
  return { request, users, memberships, organisations, calls };
}

export async function startTestHttp(t, app, basePath = '/api/v1') {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}${basePath}`;
  async function request(path, { method, body, token, headers = {}, raw = false } = {}) {
    const response = await fetch(baseUrl + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: raw ? text : JSON.parse(text), text };
  }
  return request;
}
