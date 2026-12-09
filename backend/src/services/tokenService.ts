import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { ACCESS_TOKEN_TTL_SECONDS, JWT_AUDIENCE, JWT_ISSUER } from '../config/auth.js';
import type { AuthConfig } from '../config/auth.js';
import { invalidSession } from './authError.js';

export function signAccessToken(userId: string, tokenVersion: number, config: AuthConfig): string {
  return jwt.sign({ tokenVersion }, config.secret, {
    algorithm: 'HS256', subject: userId, expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    issuer: JWT_ISSUER, audience: JWT_AUDIENCE, jwtid: randomUUID(),
  });
}

export function verifyAccessToken(token: string, config: AuthConfig) {
  try {
    const claims = jwt.verify(token, config.secret, {
      algorithms: ['HS256'], issuer: JWT_ISSUER, audience: JWT_AUDIENCE,
      maxAge: ACCESS_TOKEN_TTL_SECONDS,
    });
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims === 'string' || typeof claims.sub !== 'string' ||
        !/^[a-f0-9]{24}$/i.test(claims.sub) ||
        !Number.isSafeInteger(claims.tokenVersion) || claims.tokenVersion < 0 ||
        !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
        claims.iat! > now || claims.exp! <= claims.iat! ||
        claims.exp! - claims.iat! > ACCESS_TOKEN_TTL_SECONDS) {
      throw invalidSession();
    }
    return { userId: claims.sub, tokenVersion: claims.tokenVersion as number };
  } catch {
    throw invalidSession();
  }
}
