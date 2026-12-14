import type { Request, RequestHandler } from 'express';
import type { AuthConfig } from '../config/auth.js';
import { User } from '../models/User.js';
import type { UserRecord } from '../models/User.js';
import { invalidSession } from '../services/authError.js';
import type { AuthUser } from '../services/authService.js';
import { verifyAccessToken } from '../services/tokenService.js';

declare global {
  namespace Express {
    interface Request {
      authenticatedUser?: AuthUser;
    }
  }
}

export const authResponseHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
};

export function requireAuthentication(config: AuthConfig): RequestHandler {
  return async (req, res, next) => {
    res.setHeader('WWW-Authenticate', 'Bearer');
    const authorization = req.headers.authorization;
    const match = authorization && /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(authorization);
    if (!match || authorization.length > 4096) throw invalidSession();
    const claims = verifyAccessToken(match[1], config);
    const user = await User.findById(claims.userId)
      .select<UserRecord & { tokenVersion: number }>('+tokenVersion');
    if (!user || user.status !== 'active' || user.tokenVersion !== claims.tokenVersion) {
      throw invalidSession();
    }
    req.authenticatedUser = user;
    res.removeHeader('WWW-Authenticate');
    next();
  };
}

export function authenticatedUser(req: Request): AuthUser {
  if (!req.authenticatedUser) throw invalidSession();
  return req.authenticatedUser;
}
