import mongoose from 'mongoose';
import dns from 'node:dns';
import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import './env.js';
import { DatabaseConnectionError } from './mongoErrors.js';

export const DATABASE_NAME = 'textiletrace';
export const CONNECT_TIMEOUT_MS = 10_000;

export function readMongoConfig() {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) throw new DatabaseConnectionError('MONGODB_URI is required. Set it in backend/.env or the process environment.');
  if (!/^mongodb(?:\+srv)?:\/\//.test(uri)) {
    throw new DatabaseConnectionError('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new DatabaseConnectionError('Remove NODE_TLS_REJECT_UNAUTHORIZED=0; MongoDB requires certificate validation.');
  }

  // The driver's parser handles multi-host URIs and escaped credentials correctly.
  // Constructing a client parses options but does not open any sockets.
  let parsed: mongoose.mongo.MongoOptions;
  try {
    parsed = new mongoose.mongo.MongoClient(uri).options;
  } catch {
    throw new DatabaseConnectionError('Invalid MONGODB_URI format or options. Copy the Atlas-provided URI and percent-encode credentials locally; never share its value.');
  }
  // The driver normalizes allowInvalidCertificates/Hostnames into Node options.
  if (parsed.tls === false || parsed.tlsInsecure || parsed.rejectUnauthorized === false || parsed.checkServerIdentity) {
    throw new DatabaseConnectionError('MongoDB requires TLS with certificate and hostname validation. Remove insecure TLS options from MONGODB_URI.');
  }
  const dnsServers = (process.env.MONGODB_DNS_SERVERS ?? '').trim();
  const servers = dnsServers ? dnsServers.split(',').map(value => value.trim()) : [];
  if (servers.some(server => !isIP(server))) {
    throw new DatabaseConnectionError('MONGODB_DNS_SERVERS must be a comma-separated list of DNS resolver IP addresses, or empty for system defaults.');
  }
  const options: mongoose.ConnectOptions = {
    dbName: DATABASE_NAME,
    tls: true,
    serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS,
    connectTimeoutMS: CONNECT_TIMEOUT_MS,
  };
  // Atlas SCRAM users authenticate against admin. Preserve explicit authSource
  // and mechanisms such as X.509, which use $external.
  const hosts = parsed.srvHost ? [parsed.srvHost] : parsed.hosts.map(host => host.host);
  const atlas = hosts.length > 0 && hosts.every(host => host?.toLowerCase().endsWith('.mongodb.net'));
  const query = new URLSearchParams(uri.includes('?') ? uri.slice(uri.indexOf('?') + 1) : '');
  const explicitAuthSource = [...query.keys()].some(key => key.toLowerCase() === 'authsource');
  const scram = ['DEFAULT', 'SCRAM-SHA-1', 'SCRAM-SHA-256'].includes(parsed.credentials?.mechanism ?? '');
  if (atlas && scram && !explicitAuthSource) options.authSource = 'admin';
  return { uri, parsed, options, servers };
}

export function configureMongoDns(servers: string[]): LookupFunction | undefined {
  if (!servers.length) return undefined;
  // The MongoDB driver uses dns.promises for SRV/TXT. These defaults are process-wide.
  dns.promises.setServers(servers);
  const resolver = new Resolver({ timeout: 2500, tries: 1 });
  resolver.setServers(servers);
  // dns.setServers does NOT affect dns.lookup. Supply a matching lookup for
  // A/AAAA resolution so standard seed hosts also honor the optional override.
  return (hostname, options, callback) => {
    const family = options.family;
    const queries = [
      ...(family !== 6 ? [resolver.resolve4(hostname).then(values => values.map(address => ({ address, family: 4 })))] : []),
      ...(family !== 4 ? [resolver.resolve6(hostname).then(values => values.map(address => ({ address, family: 6 })))] : []),
    ];
    void Promise.allSettled(queries).then(results => {
      const addresses = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
      if (!addresses.length) {
        // Use a fixed, safe error; do not pass resolver messages to socket logging.
        callback(Object.assign(new Error('MongoDB DNS address lookup failed.'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' }), []);
      } else if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  };
}
