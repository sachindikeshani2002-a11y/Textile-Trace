import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

export const replicaSetName = 'textile-trace-test';
const unsafe = () => new Error('Use an explicit loopback MongoDB test port without credentials, database name, or URI options.');

export function localMongoSettings(optIn, uri) {
  if (optIn === undefined || optIn === '') return null;
  if (optIn !== '1') throw new Error('Set TEXTILE_TRACE_RUN_MONGODB_TESTS=1 to enable database writes in the local test suite.');
  const match = typeof uri === 'string' && /^mongodb:\/\/(?:127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})\/?$/.exec(uri);
  if (!match || Number(match[1]) > 65535) throw unsafe();
  return { uri, options: { directConnection: true, autoIndex: false, autoCreate: false,
    serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000 } };
}

export const integrationSkip = !process.env.TEXTILE_TRACE_RUN_MONGODB_TESTS
  && 'Opt in with TEXTILE_TRACE_RUN_MONGODB_TESTS=1 and a dedicated loopback replica set.';

export function assertTestReplicaSet(hello) {
  if (hello?.setName !== replicaSetName || hello.isWritablePrimary !== true ||
      hello.hosts?.length !== 1 || hello.passives?.length || hello.arbiters?.length ||
      !/^(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/.test(hello.hosts[0])) {
    throw new Error('A writable single-node loopback replica set named textile-trace-test is required.');
  }
}

export async function withLocalMongo(run) {
  const settings = localMongoSettings(process.env.TEXTILE_TRACE_RUN_MONGODB_TESTS, process.env.TEXTILE_TRACE_TEST_MONGODB_URI);
  assert.ok(settings, 'Explicit database-write opt-in is required.');
  const dbName = 'textile_trace_test_' + randomUUID().replaceAll('-', '');
  try {
    let hello;
    try {
      await mongoose.connect(settings.uri, { ...settings.options, dbName });
      hello = await mongoose.connection.db.admin().command({ hello: 1 });
    } catch {
      throw new Error('Unable to connect to the dedicated local MongoDB test replica set.');
    }
    assertTestReplicaSet(hello);
    assert.equal(mongoose.connection.name, dbName);
    assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0);
    return await run(dbName);
  } finally {
    // Leave the random namespace in the disposable server. No database or collection is dropped.
    await mongoose.disconnect();
  }
}

export async function prepareTestCollections(models) {
  for (const model of models) {
    await model.createCollection();
    await model.createIndexes();
  }
}
