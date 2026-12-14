import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, mock, test } from 'node:test';
import dns from 'node:dns';
import { Resolver } from 'node:dns/promises';

process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
process.env.MONGODB_URI = '';
process.env.MONGODB_DNS_SERVERS = '';
const { readMongoConfig, configureMongoDns } = await import('../dist/config/mongoConfig.js');
const { diagnoseMongoError } = await import('../dist/config/mongoErrors.js');
const run = promisify(execFile);
const cwd = new URL('../', import.meta.url);
const secret = 'mongodb://synthetic-user:synthetic-password@example.invalid';

afterEach(() => {
  mock.restoreAll();
  process.env.MONGODB_URI = '';
  process.env.MONGODB_DNS_SERVERS = '';
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
});

for (const [description, error, category] of [
  ['SRV refused', { code: 'ECONNREFUSED', syscall: 'querySrv' }, 'dns'],
  ['TXT timeout', { code: 'ETIMEOUT', syscall: 'queryTxt' }, 'dns'],
  ['OS address lookup', { code: 'EAI_AGAIN' }, 'dns'],
  ['nested host DNS', { reason: { servers: new Map([['hidden', { error: { cause: { code: 'ENOTFOUND' } } }]]) } }, 'dns'],
  ['nested socket refusal', { reason: { servers: new Map([['hidden', { error: { cause: { code: 'ECONNREFUSED', syscall: 'connect' } } }]]) } }, 'tcp'],
  ['socket reset', { code: 'ECONNRESET' }, 'tcp'],
  ['authentication', { code: 18 }, 'authentication'],
  ['bad authentication text', { message: `bad auth: authentication failed ${secret}` }, 'authentication'],
  ['authorization', { code: 13 }, 'authorization'],
  ['certificate', { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }, 'tls'],
  ['TLS alert', { message: `SSL routines:tlsv1 alert internal error ${secret}` }, 'tls'],
  ['server selection', { name: 'MongoServerSelectionError' }, 'timeout'],
  ['socket timeout', { code: 'ETIMEDOUT' }, 'timeout'],
  ['parse failure', { name: 'MongoParseError' }, 'configuration'],
  ['unknown', new Error(secret), 'unknown'],
]) {
  test(`safe diagnostic classifies ${description}`, () => {
    const result = diagnoseMongoError(error);
    assert.equal(result.category, category);
    assert.doesNotMatch(JSON.stringify(result), /synthetic-user|synthetic-password|example\.invalid/);
    if (category === 'timeout' || category === 'tcp') assert.match(result.message, /cannot (?:distinguish|confirm)/);
  });
}

test('diagnostics handle cyclic causes without exposing secrets', () => {
  const error = { message: secret };
  error.cause = error;
  assert.equal(diagnoseMongoError(error).category, 'unknown');
});

for (const uri of [
  'mongodb+srv://synthetic-user:encoded%40password@cluster.mongodb.net/textiletrace',
  'mongodb://synthetic-user:encoded%40password@seed1.mongodb.net:27017,seed2.mongodb.net:27017/textiletrace?replicaSet=example&authSource=admin&tls=true',
]) {
  test(`accepts Atlas ${uri.startsWith('mongodb+srv') ? 'SRV' : 'multi-host standard'} format without connecting`, () => {
    process.env.MONGODB_URI = uri;
    const config = readMongoConfig();
    assert.equal(config.options.dbName, 'textiletrace');
    assert.equal(config.options.tls, true);
    assert.deepEqual(config.servers, []);
  });
}

test('selects textiletrace explicitly and keeps Atlas authentication separate', () => {
  process.env.MONGODB_URI = 'mongodb://synthetic-user:encoded%40password@seed.mongodb.net/other';
  const config = readMongoConfig();
  assert.equal(config.options.dbName, 'textiletrace');
  assert.equal(config.options.authSource, 'admin');
  process.env.MONGODB_URI += '?authSource=explicit';
  assert.equal(readMongoConfig().options.authSource, undefined);
  assert.equal(readMongoConfig().parsed.credentials.source, 'explicit');
});

test('Atlas defaults preserve SCRAM and external authentication mechanisms', () => {
  for (const mechanism of ['SCRAM-SHA-1', 'SCRAM-SHA-256']) {
    process.env.MONGODB_URI = `mongodb://synthetic-user:encoded%40password@seed.mongodb.net/textiletrace?authMechanism=${mechanism}`;
    assert.equal(readMongoConfig().options.authSource, 'admin');
  }
  process.env.MONGODB_URI = 'mongodb://seed.mongodb.net/textiletrace?authMechanism=MONGODB-X509';
  assert.equal(readMongoConfig().options.authSource, undefined);
  assert.equal(readMongoConfig().parsed.credentials.source, '$external');
});

for (const option of ['tls=false', 'ssl=false', 'tlsInsecure=true', 'tlsAllowInvalidCertificates=true', 'tlsAllowInvalidHostnames=true']) {
  test(`rejects unsafe ${option}`, () => {
    process.env.MONGODB_URI = `mongodb://example.invalid/textiletrace?${option}`;
    assert.throws(readMongoConfig, /requires TLS/);
  });
}

test('rejects process-wide certificate validation bypass', () => {
  process.env.MONGODB_URI = 'mongodb://example.invalid/textiletrace';
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  assert.throws(readMongoConfig, /requires certificate validation/);
});

test('rejects malformed and unescaped credential values without logging them', () => {
  for (const uri of [secret.replace('synthetic-password', 'bad@password'), 'mongodb://user:bad%escape@example.invalid', 'mongodb+srv://example.invalid:27017/textiletrace']) {
    process.env.MONGODB_URI = uri;
    assert.throws(readMongoConfig, error => {
      assert.match(error.message, /Invalid MONGODB_URI/);
      assert.doesNotMatch(error.stack, /synthetic-user|synthetic-password|bad@|example\.invalid/);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('DNS overrides are optional, validated, and never echoed', () => {
  process.env.MONGODB_URI = 'mongodb://example.invalid/textiletrace';
  assert.equal(configureMongoDns([]), undefined);
  process.env.MONGODB_DNS_SERVERS = 'synthetic-secret.invalid';
  assert.throws(readMongoConfig, error => {
    assert.match(error.message, /resolver IP addresses/);
    assert.doesNotMatch(error.message, /synthetic-secret/);
    return true;
  });
});

test('DNS override applies to driver SRV/TXT and A/AAAA socket lookups', async () => {
  const servers = ['192.0.2.53']; // RFC 5737 documentation address; never contacted.
  const defaults = mock.method(dns.promises, 'setServers', () => {});
  const custom = mock.method(Resolver.prototype, 'setServers', () => {});
  mock.method(Resolver.prototype, 'resolve4', async () => ['192.0.2.10']);
  mock.method(Resolver.prototype, 'resolve6', async () => ['2001:db8::10']);
  const lookup = configureMongoDns(servers);
  assert.deepEqual(defaults.mock.calls[0].arguments, [servers]);
  assert.deepEqual(custom.mock.calls[0].arguments, [servers]);
  const all = await new Promise((resolve, reject) => lookup('example.invalid', { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses)));
  assert.deepEqual(all, [{ address: '192.0.2.10', family: 4 }, { address: '2001:db8::10', family: 6 }]);
  const ipv6 = await new Promise((resolve, reject) => lookup('example.invalid', { family: 6 }, (error, address, family) => error ? reject(error) : resolve({ address, family })));
  assert.deepEqual(ipv6, { address: '2001:db8::10', family: 6 });
});

test('backend/.env loading works from repository root without overriding injected settings', async () => {
  const { stdout, stderr } = await run(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    const require = createRequire(new URL('./backend/package.json', import.meta.url));
    const dotenv = require('dotenv');
    dotenv.config = options => {
      assert.ok(options.path.replaceAll('\\\\', '/').endsWith('/backend/.env'));
      assert.equal(options.quiet, true);
      assert.notEqual(options.override, true);
      return {};
    };
    await import('./backend/dist/config/env.js');
    assert.equal(process.env.MONGODB_URI, 'injected synthetic setting');
    console.log('Environment loading passed.');
  `], { cwd: new URL('../../', import.meta.url), env: { ...process.env, MONGODB_URI: 'injected synthetic setting' }, timeout: 10_000 });
  assert.equal(stderr, '');
  assert.match(stdout, /Environment loading passed/);
});

test('diagnostic exits non-zero on invalid settings without printing secrets', async () => {
  await assert.rejects(run(process.execPath, ['dist/scripts/diagnoseMongo.js'], {
    cwd, env: { ...process.env, MONGODB_URI: secret.replace('mongodb:', 'https:') }, timeout: 10_000,
  }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /must start with mongodb/);
    assert.doesNotMatch(error.stdout + error.stderr, /synthetic-user|synthetic-password|example\.invalid/);
    return true;
  });
});
