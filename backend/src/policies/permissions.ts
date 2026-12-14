import type { MembershipRecord } from '../models/Membership.js';
import type { PLATFORM_ROLES } from '../models/User.js';

export const PLATFORM_PERMISSIONS = ['platform.users.activate', 'platform.organisations.manage', 'platform.dashboard.read'] as const;
export const ORGANISATION_PERMISSIONS = [
  'organisation.memberships.manage', 'manufacturing.manage', 'supply.manage',
  'certification.manage', 'retail.manage', 'supplier.profile.update',
] as const;
export type PlatformPermission = typeof PLATFORM_PERMISSIONS[number];
export type OrganisationPermission = typeof ORGANISATION_PERMISSIONS[number];

// Explicit grants only. Platform roles never inherit organisation permissions.
type PlatformRole = typeof PLATFORM_ROLES[number];
export const PLATFORM_POLICY: Readonly<Record<PlatformRole, readonly PlatformPermission[]>> = Object.freeze({
  user: Object.freeze([]),
  platform_admin: PLATFORM_PERMISSIONS,
});
export const ORGANISATION_POLICY: Readonly<Record<MembershipRecord['role'], readonly OrganisationPermission[]>> = Object.freeze({
  organization_admin: Object.freeze(['organisation.memberships.manage', 'supplier.profile.update'] as const),
  manufacturer: Object.freeze(['manufacturing.manage'] as const),
  supplier: Object.freeze(['supply.manage'] as const),
  certifier: Object.freeze(['certification.manage'] as const),
  retailer: Object.freeze(['retail.manage'] as const),
});
Object.freeze(PLATFORM_PERMISSIONS);
Object.freeze(ORGANISATION_PERMISSIONS);

export function hasPlatformPermission(role: unknown, permission: string): boolean {
  return typeof role === 'string' && Object.hasOwn(PLATFORM_POLICY, role) &&
    (PLATFORM_POLICY[role as PlatformRole] as readonly string[]).includes(permission);
}
export function hasOrganisationPermission(role: string, permission: string): boolean {
  return Object.hasOwn(ORGANISATION_POLICY, role) &&
    (ORGANISATION_POLICY[role as MembershipRecord['role']] as readonly string[]).includes(permission);
}
