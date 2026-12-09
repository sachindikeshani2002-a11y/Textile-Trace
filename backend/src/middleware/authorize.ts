import type { Request, RequestHandler } from 'express';
import { Types } from 'mongoose';
import { Membership } from '../models/Membership.js';
import type { MembershipRecord } from '../models/Membership.js';
import { Organisation } from '../models/Organisation.js';
import { authenticatedUser } from './authenticate.js';
import { AuthError, invalidSession } from '../services/authError.js';
import { hasOrganisationPermission, hasPlatformPermission } from '../policies/permissions.js';
import type { OrganisationPermission, PlatformPermission } from '../policies/permissions.js';

export const forbidden = () => new AuthError(403, 'Access denied.');

export function objectIdInput(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) {
    throw new AuthError(400, 'Provide a valid resource ID.');
  }
  return value.toLowerCase();
}

// A WeakMap keeps the trusted scope out of request bodies, headers, and mutable params.
const scopes = new WeakMap<Request, Readonly<{
  organisationId: string; userId: string; role: MembershipRecord['role'];
}>>();

function activeUser(req: Request) {
  const user = authenticatedUser(req);
  if (user.status !== 'active') throw invalidSession();
  return user;
}

/** Mount after requireAuthentication. No organisation-membership bypass. */
export function requirePlatformPermission(permission: PlatformPermission): RequestHandler {
  return (req, _res, next) => {
    const user = activeUser(req);
    if (!hasPlatformPermission(user.platformRole, permission)) throw forbidden();
    next();
  };
}

/** Resolve ONLY the named route parameter; IDs select a target, never grant access. */
export function requireOrganisationMembership(param = 'organisationId'): RequestHandler {
  return async (req, _res, next) => {
    scopes.delete(req);
    const user = activeUser(req);
    const organisationId = objectIdInput(req.params[param]);
    const organisation = await Organisation.findOne({ _id: organisationId, status: 'active' });
    if (!organisation) throw forbidden();
    const membership = await Membership.findOne({
      userId: user._id, organisationId, status: 'active',
    });
    if (!membership) throw forbidden();
    scopes.set(req, Object.freeze({ organisationId, userId: user._id.toString(), role: membership.role }));
    next();
  };
}

export function organisationScope(req: Request) {
  const user = activeUser(req);
  const scope = scopes.get(req);
  if (!scope || scope.userId !== user._id.toString()) throw forbidden();
  return scope;
}

/** Includes fresh organisation and membership checks; unknown actions deny by default. */
export function requireOrganisationPermission(permission: OrganisationPermission): RequestHandler[] {
  return [requireOrganisationMembership(), (req, _res, next) => {
    if (!hasOrganisationPermission(organisationScope(req).role, permission)) throw forbidden();
    next();
  }];
}

/** Use in every private resource query, including updates/deletes. Never spread client filters after it. */
export function organisationFilter(req: Request): { organisationId: Types.ObjectId } {
  return { organisationId: new Types.ObjectId(organisationScope(req).organisationId) };
}
