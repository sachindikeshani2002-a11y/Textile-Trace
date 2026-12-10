import type { Request, RequestHandler } from 'express';
import { Types } from 'mongoose';
import { organisationScope } from '../middleware/authorize.js';
import * as service from '../services/supplierService.js';
import { validateEmptyAction, validateInvitation, validateSourcing, validateSupplierList, validateSupplierProfile } from '../validators/supplierValidator.js';

function actor(req: Request, type: 'manufacturer' | 'supplier'): service.SupplierActor {
  const scope = organisationScope(req);
  return { organisationId: new Types.ObjectId(scope.organisationId), userId: new Types.ObjectId(scope.userId), type };
}
export const directory: RequestHandler = async (req, res) => { res.json(await service.listSuppliers(validateSupplierList(req.query, true))); };
export const lookup: RequestHandler = async (req, res) => { res.json({ supplier: await service.getSupplier(req.params.supplierId) }); };
export const profile: RequestHandler = async (req, res) => {
  res.json({ supplier: await service.updateSupplierProfile(actor(req, 'supplier'), validateSupplierProfile(req.body)) });
};
export const invite: RequestHandler = async (req, res) => {
  res.status(201).json({ relationship: await service.inviteSupplier(actor(req, 'manufacturer'), validateInvitation(req.body)) });
};
export const relationships = (type: 'manufacturer' | 'supplier'): RequestHandler => async (req, res) => {
  res.json(await service.listRelationships(actor(req, type), validateSupplierList(req.query)));
};
export const transition = (type: 'manufacturer' | 'supplier', action: 'accept' | 'reject' | 'revoke'): RequestHandler => async (req, res) => {
  validateEmptyAction(req.body);
  res.json({ relationship: await service.transitionRelationship(actor(req, type), req.params.relationshipId, action) });
};
export const link: RequestHandler = async (req, res) => {
  res.status(201).json({ sourcing: await service.linkMaterial(actor(req, 'manufacturer'), req.params.productId, validateSourcing(req.body)) });
};
export const sourcing: RequestHandler = async (req, res) => {
  res.json(await service.listMaterialSourcing(actor(req, 'manufacturer'), req.params.productId, validateSupplierList(req.query, null)));
};
