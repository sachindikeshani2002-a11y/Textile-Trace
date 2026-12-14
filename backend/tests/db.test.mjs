import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { afterEach, mock, test } from 'node:test';
import { promisify } from 'node:util';
import mongoose from 'mongoose';

// Never use local Atlas credentials in automated tests.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.PORT = '5000';
process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
process.env.MONGODB_URI = '';
process.env.MONGODB_DNS_SERVERS = '';
const { connectDatabase, disconnectDatabase, DatabaseConnectionError } = await import('../dist/config/db.js');
const run = promisify(execFile);
const cwd = new URL('../', import.meta.url);

afterEach(() => {
  mock.restoreAll();
  process.env.MONGODB_URI = '';
  process.env.MONGODB_DNS_SERVERS = '';
});

for (const uri of [undefined, '', '   ']) {
  test(`rejects ${uri === undefined ? 'missing' : JSON.stringify(uri)} MONGODB_URI before connecting`, async () => {
    if (uri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = uri;
    const connect = mock.method(mongoose, 'connect', async () => mongoose);
    await assert.rejects(connectDatabase, { name: 'DatabaseConnectionError', message: /MONGODB_URI is required/ });
    assert.equal(connect.mock.callCount(), 0);
  });
}

test('rejects unsupported URI schemes without exposing the value', async () => {
  process.env.MONGODB_URI = 'https://synthetic-user:synthetic-password@example.invalid';
  const connect = mock.method(mongoose, 'connect', async () => mongoose);
  await assert.rejects(connectDatabase, {
    message: 'MONGODB_URI must start with mongodb:// or mongodb+srv://.',
  });
  assert.equal(connect.mock.callCount(), 0);
});

for (const scheme of ['mongodb', 'mongodb+srv']) {
  test(`awaits ${scheme} connection with a bounded server selection timeout`, async () => {
    const uri = `${scheme}://example.invalid/textile_trace`;
    process.env.MONGODB_URI = ` ${uri} `;
    let resolveConnection;
    const connect = mock.method(mongoose, 'connect', () => new Promise(resolve => {
      resolveConnection = resolve;
    }));
    let completed = false;
    const connecting = connectDatabase().then(() => { completed = true; });
    await Promise.resolve();
    assert.equal(completed, false);
    assert.deepEqual(connect.mock.calls[0].arguments, [uri, {
      dbName: 'textiletrace', tls: true, serverSelectionTimeoutMS: 10_000, connectTimeoutMS: 10_000,
    }]);
    resolveConnection(mongoose);
    await connecting;
    assert.equal(completed, true);
  });
}

test('replaces driver errors with safe, actionable messages', async () => {
  const uri = 'mongodb://synthetic-user:synthetic-password@example.invalid/textile_trace';
  process.env.MONGODB_URI = uri;
  mock.method(mongoose, 'connect', async () => { throw new Error(`Driver failed: ${uri}`); });
  await assert.rejects(connectDatabase, error => {
    assert.ok(error instanceof DatabaseConnectionError);
    assert.match(error.message, /database user credentials.*DNS.*Atlas IP access list/);
    assert.doesNotMatch(error.stack, /synthetic-user|synthetic-password|example\.invalid/);
    assert.equal(error.cause, undefined);
    return true;
  });
});

test('connection error events log only a safe message', () => {
  const log = mock.method(console, 'error', () => {});
  mongoose.connection.emit('error', new Error('mongodb://synthetic-user:synthetic-password@example.invalid'));
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments[0], /MongoDB \[unknown\]/);
  assert.doesNotMatch(log.mock.calls[0].arguments[0], /synthetic-user|synthetic-password|example\.invalid/);
});

test('DNS lookup failures explain the resolver problem without exposing the hostname', async () => {
  process.env.MONGODB_URI = 'mongodb+srv://example.invalid/textile_trace';
  mock.method(mongoose, 'connect', async () => {
    throw Object.assign(new Error('querySrv ECONNREFUSED example.invalid'), {
      syscall: 'querySrv', code: 'ECONNREFUSED', hostname: 'example.invalid',
    });
  });
  await assert.rejects(connectDatabase, error => {
    assert.ok(error instanceof DatabaseConnectionError);
    assert.match(error.message, /DNS lookup failed.*network DNS resolver/);
    assert.doesNotMatch(error.stack, /example\.invalid/);
    assert.equal(error.cause, undefined);
    return true;
  });
});

test('disconnect awaits Mongoose cleanup', async () => {
  const disconnect = mock.method(mongoose, 'disconnect', async () => {});
  await disconnectDatabase();
  assert.equal(disconnect.mock.callCount(), 1);
});

for (const [description, uri, message] of [
  ['missing URI', '', /MONGODB_URI is required/],
  ['unsupported URI', 'https://synthetic-user:synthetic-password@example.invalid', /must start with mongodb/],
  ['driver parse failure', 'mongodb://synthetic-user:synthetic-password@[invalid/textile_trace', /Invalid MONGODB_URI/],
]) {
  test(`startup exits non-zero without accepting requests on ${description}`, async () => {
    await assert.rejects(run(process.execPath, ['dist/server.js'], {
      cwd,
      env: { ...process.env, MONGODB_URI: uri },
      timeout: 20_000,
    }), error => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, message);
      assert.doesNotMatch(error.stdout, /listening on port/);
      assert.doesNotMatch(error.stdout + error.stderr, /synthetic-user|synthetic-password|example\.invalid|\[invalid/);
      return true;
    });
  });
}

test('startup awaits the database and cleans up after a listener failure', async () => {
  const script = `
    import assert from 'node:assert/strict';
    import { Server } from 'node:http';
    import { setTimeout } from 'node:timers/promises';
    import mongoose from 'mongoose';
    import { User } from './dist/models/User.js';
    import { Product } from './dist/models/Product.js';
    import { SupplierRelationship } from './dist/models/SupplierRelationship.js';
    import { MaterialSourcing } from './dist/models/MaterialSourcing.js';
    import { DigitalProductPassport } from './dist/models/DigitalProductPassport.js';
    import { Membership } from './dist/models/Membership.js';
    import { CertifierAssignment } from './dist/models/CertifierAssignment.js';
    let connected = false;
    let indexesReady = false;
    let productIndexesReady = false;
    let relationshipIndexesReady = false;
    let sourcingIndexesReady = false;
    let passportIndexesReady = false;
    let membershipIndexesReady = false;
    let assignmentIndexesReady = false;
    SupplierRelationship.init = async () => { assert.equal(connected, true); relationshipIndexesReady = true; };
    MaterialSourcing.init = async () => { assert.equal(connected, true); sourcingIndexesReady = true; };
    DigitalProductPassport.init = async () => { assert.equal(connected, true); passportIndexesReady = true; };
    Membership.init = async () => { assert.equal(connected, true); membershipIndexesReady = true; };
    CertifierAssignment.init = async () => { assert.equal(connected, true); assignmentIndexesReady = true; };
    Product.init = async () => { assert.equal(connected, true); productIndexesReady = true; };
    User.init = async () => {
      assert.equal(connected, true);
      await setTimeout(30);
      indexesReady = true;
    };
    mongoose.connect = async () => { await setTimeout(30); connected = true; };
    mongoose.disconnect = async () => { console.log('Database cleanup completed.'); };
    Server.prototype.listen = function () {
      assert.equal(connected, true);
      assert.equal(indexesReady, true);
      assert.equal(productIndexesReady, true);
      assert.equal(relationshipIndexesReady, true);
      assert.equal(sourcingIndexesReady, true);
      assert.equal(passportIndexesReady, true);
      assert.equal(membershipIndexesReady, true);
      assert.equal(assignmentIndexesReady, true);
      console.log('Listener opened after database connection.');
      process.nextTick(() => this.emit('error', Object.assign(new Error('synthetic error'), { code: 'EADDRINUSE' })));
      return this;
    };
    await import('./dist/server.js');
  `;
  await assert.rejects(run(process.execPath, ['--input-type=module', '--eval', script], {
    cwd,
    env: { ...process.env, MONGODB_URI: 'mongodb://example.invalid/textile_trace' },
    timeout: 10_000,
  }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /Listener opened after database connection/);
    assert.match(error.stdout, /Database cleanup completed/);
    assert.match(error.stderr, /Port 5000 is already in use/);
    return true;
  });
});

for (const model of ['User', 'Product', 'SupplierRelationship', 'MaterialSourcing', 'DigitalProductPassport', 'Membership', 'CertifierAssignment']) {
test(`startup refuses to listen when the unique ${model} index cannot initialize`, async () => {
  const script = `
    import { Server } from 'node:http';
    import mongoose from 'mongoose';
    import { User } from './dist/models/User.js';
    import { Product } from './dist/models/Product.js';
    import { SupplierRelationship } from './dist/models/SupplierRelationship.js';
    import { MaterialSourcing } from './dist/models/MaterialSourcing.js';
    import { DigitalProductPassport } from './dist/models/DigitalProductPassport.js';
    import { Membership } from './dist/models/Membership.js';
    import { CertifierAssignment } from './dist/models/CertifierAssignment.js';
    mongoose.connect = async () => {};
    mongoose.disconnect = async () => { console.log('Database cleanup completed.'); };
    User.init = async () => {};
    Product.init = async () => {};
    SupplierRelationship.init = async () => {};
    MaterialSourcing.init = async () => {};
    DigitalProductPassport.init = async () => {};
    Membership.init = async () => {};
    CertifierAssignment.init = async () => {};
    ${model}.init = async () => { throw new Error('sensitive index failure'); };
    Server.prototype.listen = function () { throw new Error('Listener must not open.'); };
    await import('./dist/server.js');
  `;
  await assert.rejects(run(process.execPath, ['--input-type=module', '--eval', script], {
    cwd, env: { ...process.env, MONGODB_URI: 'mongodb://example.invalid/textile_trace' }, timeout: 10_000,
  }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Unable to start Textile Trace Backend\./);
    assert.match(error.stdout, /Database cleanup completed/);
    assert.doesNotMatch(error.stdout + error.stderr, /sensitive index failure|Listener must not open|listening on port/);
    return true;
  });
});
}

test('successful startup serves health and disconnects on shutdown', async () => {
  const script = `
    import assert from 'node:assert/strict';
    import { Server } from 'node:http';
    import mongoose from 'mongoose';
    import { User } from './dist/models/User.js';
    import { Product } from './dist/models/Product.js';
    import { SupplierRelationship } from './dist/models/SupplierRelationship.js';
    import { MaterialSourcing } from './dist/models/MaterialSourcing.js';
    import { DigitalProductPassport } from './dist/models/DigitalProductPassport.js';
    import { Membership } from './dist/models/Membership.js';
    import { CertifierAssignment } from './dist/models/CertifierAssignment.js';
    let connected = false;
    User.init = async () => { assert.equal(connected, true); };
    Product.init = async () => { assert.equal(connected, true); };
    SupplierRelationship.init = async () => { assert.equal(connected, true); };
    MaterialSourcing.init = async () => { assert.equal(connected, true); };
    DigitalProductPassport.init = async () => { assert.equal(connected, true); };
    Membership.init = async () => { assert.equal(connected, true); };
    CertifierAssignment.init = async () => { assert.equal(connected, true); };
    mongoose.connect = async () => { connected = true; };
    mongoose.disconnect = async () => { console.log('Database cleanup completed.'); };
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (_port, callback) {
      assert.equal(connected, true);
      this.once('listening', async () => {
        try {
          const response = await fetch('http://127.0.0.1:' + this.address().port + '/api/v1/health');
          assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), { status: 'ok', service: 'Textile Trace Backend' });
          console.log('Health endpoint passed after database startup.');
        } catch {
          console.error('Health endpoint failed.');
          process.exitCode = 1;
        } finally {
          process.emit('SIGTERM');
        }
      });
      return listen.call(this, 0, '127.0.0.1', callback);
    };
    await import('./dist/server.js');
  `;
  const { stdout, stderr } = await run(process.execPath, ['--input-type=module', '--eval', script], {
    cwd,
    env: { ...process.env, MONGODB_URI: 'mongodb://example.invalid/textile_trace' },
    timeout: 10_000,
  });
  assert.equal(stderr, '');
  assert.match(stdout, /MongoDB connected\.[\s\S]*listening on port/);
  assert.match(stdout, /Health endpoint passed after database startup/);
  assert.match(stdout, /Database cleanup completed/);
});
