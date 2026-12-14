import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { readAuthConfig } from '../config/auth.js';
import * as controller from '../controllers/passportController.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { forbidden, organisationFilter, requireOrganisationPermission } from '../middleware/authorize.js';
import { Organisation } from '../models/Organisation.js';

export function createPassportManagementRoutes(config = readAuthConfig()) {
  const router = Router({ mergeParams: true });
  router.use(authResponseHeaders, requireAuthentication(config), ...requireOrganisationPermission('manufacturing.manage'));
  router.use(async (req, _res, next) => {
    if (!await Organisation.exists({ _id: organisationFilter(req).organisationId, type: 'manufacturer', status: 'active' })) {
      throw forbidden();
    }
    next();
  });
  router.post('/', controller.prepare);
  router.get('/', controller.management);
  router.post('/preview', controller.preview);
  router.post('/publish', controller.publish);
  router.post('/withdraw', controller.withdraw);
  return router;
}

export function createPublicPassportRoutes(origin?: string) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    next();
  });
  router.use(rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { message: 'Too many passport requests. Try again later.' } },
  }));
  router.get('/:publicId', controller.publicView(origin));
  router.get('/:publicId/qr', controller.qrCode(origin));
  return router;
}
