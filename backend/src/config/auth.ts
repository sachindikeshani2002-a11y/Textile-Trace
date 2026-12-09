import './env.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const JWT_ISSUER = 'textile-trace-backend';
export const JWT_AUDIENCE = 'textile-trace-api';

export function readAuthConfig() {
  const secret = process.env.JWT_SECRET ?? '';
  // Require a 256-bit key encoded as hex; reject obvious repeated placeholders.
  if (!/^[a-f0-9]{64}$/i.test(secret) || new Set(secret.toLowerCase()).size < 8 ||
      /^(.{1,32})\1+$/.test(secret)) {
    throw new Error('JWT_SECRET must contain 64 hexadecimal characters generated from 32 cryptographically random bytes.');
  }
  return Object.freeze({ secret: Buffer.from(secret, 'hex') });
}

export type AuthConfig = ReturnType<typeof readAuthConfig>;
