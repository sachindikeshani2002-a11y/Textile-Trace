import { Router } from 'express';
import { readAuthConfig } from '../config/auth.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { forbidden, organisationFilter, requireOrganisationPermission } from '../middleware/authorize.js';
import { Organisation } from '../models/Organisation.js';
import { create, list, retrieve, update } from '../controllers/productController.js';

export function createProductRoutes(config = readAuthConfig()) {
  const router = Router({ mergeParams: true });
  router.use(authResponseHeaders, requireAuthentication(config), ...requireOrganisationPermission('manufacturing.manage'));
  router.use(async (req, _res, next) => {
    // A manufacturer membership role alone cannot make a supplier/retailer organisation a product owner.
    const owner = await Organisation.findOne({
      _id: organisationFilter(req).organisationId, type: 'manufacturer', status: 'active',
    });
    if (!owner) throw forbidden();
    next();
  });
  router.post('/', create);
  router.get('/', list);
  router.get('/:productId', retrieve);
  router.patch('/:productId', update);
  return router;
}
