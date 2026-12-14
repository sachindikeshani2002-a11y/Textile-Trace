import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import { readAuthConfig } from '../config/auth.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { forbidden, objectIdInput, organisationScope, requireOrganisationMembership } from '../middleware/authorize.js';
import { Organisation } from '../models/Organisation.js';
import { hasOrganisationPermission } from '../policies/permissions.js';
import * as service from '../services/evidenceService.js';
import { certificationClaim, evidenceSubmission, evidenceUpdate, reviewDecision } from '../validators/evidenceValidator.js';
import { validateEmptyAction, validateSupplierList } from '../validators/supplierValidator.js';

const permissions = {
  manufacturer: 'manufacturing.manage',
  supplier: 'supply.manage',
  certifier: 'certification.manage',
} as const;

async function actor(req: Request, roles: readonly service.EvidenceActor['role'][] = ['manufacturer', 'supplier', 'certifier']) {
  const scope = organisationScope(req);
  const role = roles.find(candidate => hasOrganisationPermission(scope.role, permissions[candidate]));
  if (!role || !await Organisation.exists({ _id: scope.organisationId, type: role, status: 'active' })) throw forbidden();
  return { organisationId: scope.organisationId, userId: scope.userId, role };
}

export function createEvidenceRoutes(config = readAuthConfig()) {
  const router = Router({ mergeParams: true });
  const protect = [authResponseHeaders, requireAuthentication(config), requireOrganisationMembership()];
  const product = (req: Request) => objectIdInput(req.params.productId);
  const id = (req: Request) => objectIdInput(req.params.id);

  router.post('/evidence', ...protect, async (req, res) => {
    const evidence = await service.submitEvidence(await actor(req, ['manufacturer', 'supplier']), product(req), evidenceSubmission(req.body));
    res.status(201).json({ evidence });
  });
  router.get('/evidence', ...protect, async (req, res) => {
    res.json(await service.listEvidence(await actor(req), product(req), validateSupplierList(req.query, null)));
  });
  router.get('/evidence/:id', ...protect, async (req, res) => {
    res.json({ evidence: await service.getEvidence(await actor(req), product(req), id(req)) });
  });
  const change = (action: 'edit' | 'withdraw' | 'request-review'): RequestHandler => async (req, res) => {
    const submitter = await actor(req, ['manufacturer', 'supplier']);
    const input = action === 'edit' ? evidenceUpdate(req.body) : undefined;
    if (action !== 'edit') validateEmptyAction(req.body);
    res.json({ evidence: await service.changeEvidence(submitter, product(req), id(req), action, input) });
  };
  router.patch('/evidence/:id', ...protect, change('edit'));
  router.post('/evidence/:id/withdraw', ...protect, change('withdraw'));
  router.post('/evidence/:id/request-review', ...protect, change('request-review'));
  router.post('/evidence/:id/review', ...protect, async (req, res) => {
    const reviewer = await actor(req, ['certifier']);
    const decision = reviewDecision(req.body, ['approve', 'reject', 'revoke'] as const);
    res.json({ evidence: await service.reviewEvidence(reviewer, product(req), id(req), decision) });
  });

  router.post('/certifications', ...protect, async (req, res) => {
    const certification = await service.createClaim(await actor(req, ['manufacturer']), product(req), certificationClaim(req.body));
    res.status(201).json({ certification });
  });
  router.get('/certifications', ...protect, async (req, res) => {
    res.json(await service.listClaims(await actor(req, ['manufacturer', 'certifier']), product(req), validateSupplierList(req.query, null)));
  });
  router.get('/certifications/:id', ...protect, async (req, res) => {
    res.json({ certification: await service.getClaim(await actor(req, ['manufacturer', 'certifier']), product(req), id(req)) });
  });
  router.post('/certifications/:id/review', ...protect, async (req, res) => {
    const reviewer = await actor(req, ['certifier']);
    const decision = reviewDecision(req.body, ['verify', 'reject', 'revoke'] as const);
    res.json({ certification: await service.reviewClaim(reviewer, product(req), id(req), decision) });
  });
  return router;
}
