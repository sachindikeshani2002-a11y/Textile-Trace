import { Router } from 'express';
import type { RequestHandler } from 'express';
import { readAuthConfig } from '../config/auth.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { forbidden, organisationFilter, requireOrganisationPermission, requirePlatformPermission } from '../middleware/authorize.js';
import { Organisation } from '../models/Organisation.js';
import { AuthError } from '../services/authError.js';
import * as service from '../services/dashboardService.js';

const rejectFilters: RequestHandler = (req, _res, next) => {
  if (Object.keys(req.query).length || req.body !== undefined) throw new AuthError(400, 'Dashboard endpoints accept no filters.');
  next();
};

export function createAdminDashboardRoutes(config = readAuthConfig()) {
  const router = Router();
  router.get('/admin', authResponseHeaders, requireAuthentication(config),
    requirePlatformPermission('platform.dashboard.read'), rejectFilters, async (_req, res) => {
      res.json(await service.adminDashboard());
    });
  return router;
}

const tenantRoutes = {
  manufacturer: { permission: 'manufacturing.manage', load: service.manufacturerDashboard },
  supplier: { permission: 'supply.manage', load: service.supplierDashboard },
  certifier: { permission: 'certification.manage', load: service.certifierDashboard },
  retailer: { permission: 'retail.manage', load: service.retailerDashboard },
} as const;

export function createTenantDashboardRoutes(config = readAuthConfig()) {
  const router = Router({ mergeParams: true });
  for (const role of Object.keys(tenantRoutes) as (keyof typeof tenantRoutes)[]) {
    const { permission, load } = tenantRoutes[role];
    router.get('/' + role, authResponseHeaders, requireAuthentication(config),
      ...requireOrganisationPermission(permission), rejectFilters, async (req, res) => {
        const { organisationId } = organisationFilter(req);
        // Retailer profile loading includes the same active organisation type check.
        if (role !== 'retailer' &&
            !await Organisation.exists({ _id: organisationId, type: role, status: 'active' })) throw forbidden();
        res.json(await load(organisationId));
      });
  }
  return router;
}
