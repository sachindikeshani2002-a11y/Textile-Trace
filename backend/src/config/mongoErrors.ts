export type MongoFailure = 'configuration' | 'dns' | 'tcp' | 'authentication' | 'authorization' | 'tls' | 'timeout' | 'unknown';

const guidance: Record<MongoFailure, string> = {
  configuration: 'Invalid MongoDB configuration. Check the Atlas-provided URI, percent-encoded credentials, and connection options locally. Do not share the URI.',
  dns: 'DNS lookup failed. Check the Atlas hostname locally and the network DNS resolver. Try a trusted network or an approved resolver using optional MONGODB_DNS_SERVERS. A standard Atlas URI avoids SRV/TXT lookups but still needs host DNS.',
  tcp: 'TCP connection failed or was reset. Check outbound access to the Atlas seed ports, local firewall/VPN rules, cluster availability, and the Atlas IP access list. Application code cannot unblock network traffic; this error alone cannot confirm an allowlist problem.',
  authentication: 'MongoDB authentication failed. Check the database user (not the Atlas account login), password percent-encoding, and authSource from the Atlas-provided URI. Do not print credentials.',
  authorization: 'MongoDB authorization failed. Check that the database user has the required access to textiletrace; do not grant broader roles as a connectivity workaround.',
  tls: 'TLS handshake or certificate validation failed. Check the system clock, trusted CA configuration, and network TLS inspection. Check Atlas network access as well if the server closes the handshake. Keep TLS and certificate/hostname validation enabled.',
  timeout: 'MongoDB server selection or connection timed out. Possible causes include blocked outbound traffic, an Atlas IP access list mismatch, or an unavailable cluster. A timeout cannot distinguish these causes. Verify the current public egress IP in Atlas Network Access and try a trusted network.',
  unknown: 'MongoDB connection failed. Run npm run db:diagnose from backend and check cluster availability, database user credentials, DNS, and the Atlas IP access list. Raw driver details are suppressed to protect credentials.',
};

export class DatabaseConnectionError extends Error {
  constructor(message: string, readonly category: MongoFailure = 'configuration') {
    super(message);
    this.name = 'DatabaseConnectionError';
  }
}

// Driver errors may hide the useful failure inside a topology's server map.
// Inspect only internally; never interpolate messages, hostnames, or causes into output.
export function diagnoseMongoError(error: unknown): { category: MongoFailure; message: string } {
  if (error instanceof DatabaseConnectionError) return { category: error.category, message: error.message };
  const pending: unknown[] = [error];
  const seen = new Set<object>();
  const found = new Set<MongoFailure>();
  let internalTlsAlert = false;
  while (pending.length && seen.size < 100) {
    const item = pending.shift();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    const e = item as Record<string, unknown>;
    const code = String(e.code ?? '');
    const name = String(e.name ?? '');
    const message = typeof e.message === 'string' ? e.message : '';
    const syscall = String(e.syscall ?? '');
    if (code === 'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR' || /tlsv1 alert internal error|SSL alert number 80/i.test(message)) internalTlsAlert = true;
    if (code === '18' || e.codeName === 'AuthenticationFailed' || /authentication failed|bad auth|auth failed/i.test(message)) found.add('authentication');
    if (code === '13' || e.codeName === 'Unauthorized') found.add('authorization');
    if (/querySrv|queryTxt|queryA|queryAaaa|getaddrinfo|getnameinfo/.test(syscall) ||
        ['ENOTFOUND', 'EAI_AGAIN', 'ENODATA', 'ESERVFAIL', 'EREFUSED', 'ETIMEOUT'].includes(code)) found.add('dns');
    if (/TLS|SSL|CERT_|CERTIFICATE|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code) ||
        /tls|ssl|certificate|hostname.*(?:mismatch|match)/i.test(message)) found.add('tls');
    if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE'].includes(code)) found.add('tcp');
    if (['ETIMEDOUT', 'ENETDOWN'].includes(code) || /ServerSelectionError|NetworkTimeoutError/.test(name)) found.add('timeout');
    if (/MongoParseError|MongoInvalidArgumentError/.test(name)) found.add('configuration');
    pending.push(e.cause, e.reason, e.error);
    if (e.servers instanceof Map) pending.push(...e.servers.values());
    if (Array.isArray(e.errors)) pending.push(...e.errors);
  }
  const category = (['authentication', 'authorization', 'dns', 'tls', 'configuration', 'tcp', 'timeout'] as const)
    .find(value => found.has(value)) ?? 'unknown';
  const detail = category === 'tls' && internalTlsAlert ? 'Remote peer reported an internal TLS alert. ' : '';
  return { category, message: detail + guidance[category] };
}
