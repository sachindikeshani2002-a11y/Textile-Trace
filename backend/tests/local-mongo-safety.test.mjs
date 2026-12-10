import assert from 'node:assert/strict';
import test from 'node:test';
import { assertTestReplicaSet, localMongoSettings } from './helpers/localMongo.mjs';

test('MongoDB write-test settings require explicit opt-in and one literal loopback address', () => {
  assert.equal(localMongoSettings(undefined, 'mongodb://application.invalid/db'), null);
  assert.throws(() => localMongoSettings('yes', 'mongodb://127.0.0.1:27018'));
  for (const value of [undefined, 'mongodb+srv://example.invalid', 'mongodb://localhost:27018',
    'mongodb://127.0.0.1', 'mongodb://127.0.0.1:99999', 'mongodb://127.0.0.1:27018?replicaSet=x',
    'mongodb://127.0.0.1:27018/textiletrace', 'mongodb://user:secret@127.0.0.1:27018',
    'mongodb://127.0.0.1:27018,example.invalid:27017', 'mongodb://127.0.0.1:27018/#']) {
    assert.throws(() => localMongoSettings('1', value), /explicit loopback MongoDB test port/);
  }
  assert.equal(localMongoSettings('1', 'mongodb://[::1]:27018').options.directConnection, true);
});

test('database identity guard fails closed for standalone and non-disposable topologies', () => {
  const hello = { setName: 'textile-trace-test', hosts: ['127.0.0.1:27018'], isWritablePrimary: true };
  assert.doesNotThrow(() => assertTestReplicaSet(hello));
  for (const overrides of [{ setName: undefined }, { setName: 'production' }, { isWritablePrimary: false },
    { hosts: ['remote.invalid:27017'] }, { hosts: ['127.0.0.1:27018', '127.0.0.1:27019'] },
    { arbiters: ['remote.invalid:27017'] }, { hosts: undefined }]) {
    assert.throws(() => assertTestReplicaSet({ ...hello, ...overrides }), /single-node loopback replica set/);
  }
});
