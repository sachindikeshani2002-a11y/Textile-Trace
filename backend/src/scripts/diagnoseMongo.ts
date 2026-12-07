import dns from 'node:dns/promises';
import { connect as connectTcp, isIP } from 'node:net';
import { connect as connectTls } from 'node:tls';
import type { ConnectionOptions } from 'node:tls';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { configureMongoDns, DATABASE_NAME, readMongoConfig } from '../config/mongoConfig.js';
import { diagnoseMongoError } from '../config/mongoErrors.js';

const STEP_TIMEOUT_MS = 5000;
const watchdog = setTimeout(() => {
  console.error('FAIL [timeout]: Diagnostic exceeded 45 seconds; network/DNS operations did not finish. Try a trusted network and verify Atlas Network Access.');
  process.exit(1);
}, 45_000);
watchdog.unref();

function report(stage: string, error: unknown): void {
  const diagnostic = diagnoseMongoError(error);
  console.error(`FAIL ${stage} [${diagnostic.category}]: ${diagnostic.message}`);
}

async function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(), { code: 'ETIMEOUT' })), STEP_TIMEOUT_MS);
    })]);
  } finally { clearTimeout(timer); }
}

function probe(address: string, host: string, port: number, tlsOptions?: ConnectionOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = tlsOptions
      ? connectTls({ ...tlsOptions, host: address, port, servername: host, rejectUnauthorized: true })
      : connectTcp({ host: address, port });
    const timer = setTimeout(() => {
      socket.destroy(Object.assign(new Error(), { code: 'ETIMEDOUT' }));
    }, STEP_TIMEOUT_MS);
    socket.once(tlsOptions ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve();
    });
    socket.once('error', error => {
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    });
  });
}

let client: mongoose.mongo.MongoClient | undefined;
try {
  const config = readMongoConfig();
  const lookup = configureMongoDns(config.servers);
  console.log(`PASS configuration: ${config.parsed.srvHost ? 'SRV' : 'standard'} URI accepted; database=${DATABASE_NAME}; TLS and certificate/hostname validation enabled.`);
  console.log(`DNS mode: ${config.servers.length ? 'optional configured resolvers (SRV/TXT and host addresses)' : 'system defaults'}. Process environment takes precedence over backend/.env.`);
  if (config.parsed.dbName !== DATABASE_NAME) console.log('NOTE: URI database differs or is omitted; application explicitly selects textiletrace.');
  const resolver = new dns.Resolver({ timeout: 2500, tries: 1 });
  if (config.servers.length) resolver.setServers(config.servers);
  let seeds = config.parsed.hosts.map(host => ({ host: host.host, port: host.port }));
  if (config.parsed.srvHost) {
    const srvHost = config.parsed.srvHost;
    const records = await bounded(resolver.resolveSrv(`_${config.parsed.srvServiceName}._tcp.${srvHost}`));
    if (!records.length) throw Object.assign(new Error(), { code: 'ENODATA' });
    const parent = srvHost.split('.').slice(srvHost.split('.').length < 3 ? 0 : 1).join('.');
    if (records.some(record => !record.name.replace(/\.$/, '').endsWith(`.${parent}`))) {
      throw new Error('Invalid SRV domain');
    }
    seeds = records.map(record => ({ host: record.name.replace(/\.$/, ''), port: record.port }));
    console.log(`PASS SRV DNS: ${seeds.length} seed(s) discovered.`);
    try {
      await bounded(resolver.resolveTxt(srvHost));
      console.log('PASS TXT DNS (values suppressed).');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENODATA' || code === 'ENOTFOUND') console.log('NOTE: No optional TXT record; driver defaults apply.');
      else throw error;
    }
  } else console.log('SKIP SRV/TXT: standard URI uses seed host address lookups.');

  // Match explicit CA/client-certificate files when present, while retaining validation.
  const parsed = config.parsed;
  const pem = parsed.tlsCertificateKeyFile ? readFileSync(parsed.tlsCertificateKeyFile) : undefined;
  const tlsOptions: ConnectionOptions = {
    ca: parsed.tlsCAFile ? readFileSync(parsed.tlsCAFile) : parsed.ca,
    cert: pem ?? parsed.cert,
    key: pem ?? parsed.key,
    passphrase: parsed.passphrase,
  };
  const results = await Promise.all(seeds.map(async (seed, index) => {
    const label = `seed ${index + 1}`;
    let stage = 'DNS';
    try {
      if (!seed.host) throw Object.assign(new Error(), { name: 'MongoParseError' });
      const host = seed.host;
      const port = seed.port ?? 27017;
      let addresses: string[];
      if (isIP(host)) addresses = [host];
      else if (config.servers.length) {
        const answers = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
        addresses = answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : []);
        if (!addresses.length) throw Object.assign(new Error(), { code: 'ENOTFOUND' });
      } else addresses = (await bounded(dns.lookup(host, { all: true }))).map(answer => answer.address);
      console.log(`PASS ${label} DNS (addresses suppressed).`);
      stage = 'TCP';
      // A host can publish multiple families; one reachable address is sufficient.
      const attempts = await Promise.allSettled(addresses.map(async address => {
        await probe(address, host, port);
        return address;
      }));
      const reachable = attempts.find(result => result.status === 'fulfilled');
      if (!reachable || reachable.status !== 'fulfilled') {
        throw attempts.find(result => result.status === 'rejected')?.reason;
      }
      console.log(`PASS ${label} TCP.`);
      stage = 'TLS';
      await probe(reachable.value, host, port, tlsOptions);
      console.log(`PASS ${label} TLS (certificate and hostname verified).`);
      return true;
    } catch (error) {
      report(`${label} ${stage}`, error);
      return false;
    }
  }));
  if (!results.some(Boolean)) {
    console.error('No seed passed DNS/TCP/TLS. Authentication and database ping were not attempted. These checks cannot confirm an Atlas IP allowlist mismatch; verify the current public egress IP in Atlas Network Access.');
    process.exitCode = 1;
  } else {
    client = new mongoose.mongo.MongoClient(config.uri, { ...config.options, ...(lookup ? { lookup } : {}) });
    await client.connect();
    await client.db(DATABASE_NAME).command({ ping: 1 }, { timeoutMS: STEP_TIMEOUT_MS });
    console.log('PASS MongoDB connection and read-only ping: textiletrace. No collections, indexes, or records were created.');
    console.log('A ping confirms connectivity; it does not verify application read/write roles.');
    if (results.some(result => !result)) {
      console.error('Some seed probes failed even though the database ping succeeded. Resolve those network failures for replica-set availability.');
      process.exitCode = 1;
    }
  }
} catch (error) {
  report('MongoDB diagnostic', error);
  process.exitCode = 1;
} finally {
  try { await client?.close(); }
  catch {
    console.error('Unable to close the diagnostic connection cleanly.');
    process.exitCode = 1;
  }
  clearTimeout(watchdog);
}
