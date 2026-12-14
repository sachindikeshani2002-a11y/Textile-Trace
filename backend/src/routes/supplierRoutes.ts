import { Router } from 'express';
import type { RequestHandler } from 'express';
import { readAuthConfig } from '../config/auth.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { forbidden, organisationFilter, requireOrganisationPermission } from '../middleware/authorize.js';
import { Organisation } from '../models/Organisation.js';
import * as controller from '../controllers/supplierController.js';

const requireType = (type: 'manufacturer' | 'supplier'): RequestHandler => async (req, _res, next) => {
  if (!await Organisation.findOne({ _id: organisationFilter(req).organisationId, type, status: 'active' })) throw forbidden();
  next();
};
export function createSupplierRoutes(config = readAuthConfig()) {
  const router = Router({ mergeParams: true });
  router.use(authResponseHeaders, requireAuthentication(config));
  const manufacturer = [...requireOrganisationPermission('manufacturing.manage'), requireType('manufacturer')];
  const supplier = [...requireOrganisationPermission('supply.manage'), requireType('supplier')];
  router.get('/suppliers', ...manufacturer, controller.directory);
  router.get('/suppliers/:supplierId', ...manufacturer, controller.lookup);
  router.patch('/supplier-profile', ...requireOrganisationPermission('supplier.profile.update'), requireType('supplier'), controller.profile);
  router.post('/supplier-relationships', ...manufacturer, controller.invite);
  router.get('/supplier-relationships', ...manufacturer, controller.relationships('manufacturer'));
  router.post('/supplier-relationships/:relationshipId/revoke', ...manufacturer, controller.transition('manufacturer', 'revoke'));
  router.get('/manufacturer-relationships', ...supplier, controller.relationships('supplier'));
  router.post('/manufacturer-relationships/:relationshipId/accept', ...supplier, controller.transition('supplier', 'accept'));
  router.post('/manufacturer-relationships/:relationshipId/reject', ...supplier, controller.transition('supplier', 'reject'));
  router.post('/manufacturer-relationships/:relationshipId/revoke', ...supplier, controller.transition('supplier', 'revoke'));
  router.post('/products/:productId/material-sourcing', ...manufacturer, controller.link);
  router.get('/products/:productId/material-sourcing', ...manufacturer, controller.sourcing);
  return router;
}
