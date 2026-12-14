import { Router } from 'express';
import type { Request } from 'express';
import { readAuthConfig } from '../config/auth.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { forbidden, objectIdInput, organisationScope, requireOrganisationMembership } from '../middleware/authorize.js';
import { Organisation } from '../models/Organisation.js';
import { hasOrganisationPermission } from '../policies/permissions.js';
import * as service from '../services/supplyChainEventService.js';
import { validateEvent, validateEventList, validateEventVoid } from '../validators/supplyChainEventValidator.js';

async function actor(req: Request): Promise<service.EventActor> {
  const scope = organisationScope(req);
  const role = hasOrganisationPermission(scope.role, 'manufacturing.manage') ? 'manufacturer'
    : hasOrganisationPermission(scope.role, 'supply.manage') ? 'supplier' : undefined;
  if (!role || !await Organisation.exists({ _id: scope.organisationId, type: role, status: 'active' })) throw forbidden();
  return { organisationId: scope.organisationId, userId: scope.userId, role };
}

export function createSupplyChainEventRoutes(config = readAuthConfig()) {
  const router = Router({ mergeParams: true });
  router.use(authResponseHeaders, requireAuthentication(config), requireOrganisationMembership());
  const product = (req: Request) => objectIdInput(req.params.productId);
  const id = (req: Request) => objectIdInput(req.params.id);

  router.post('/', async (req, res) => {
    const event = await service.createEvent(await actor(req), product(req), validateEvent(req.body));
    res.status(201).json({ event });
  });
  router.get('/', async (req, res) => {
    res.json(await service.listEvents(await actor(req), product(req), validateEventList(req.query)));
  });
  router.get('/:id', async (req, res) => {
    res.json({ event: await service.getEvent(await actor(req), product(req), id(req)) });
  });
  router.post('/:id/void', async (req, res) => {
    res.json(await service.voidEvent(await actor(req), product(req), id(req), validateEventVoid(req.body)));
  });
  return router;
}
