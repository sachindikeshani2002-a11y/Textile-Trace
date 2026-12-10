import type { Request, RequestHandler } from 'express';
import { encodeQR } from 'qr';
import { publicPassportUrl } from '../config/passport.js';
import { objectIdInput, organisationScope } from '../middleware/authorize.js';
import * as service from '../services/passportService.js';
import {
  publicPassportId, validatePassportDraft, validatePassportPreview, validatePassportPublish, validatePassportWithdraw,
} from '../validators/passportValidator.js';

const productId = (req: Request) => objectIdInput(req.params.productId);

export const prepare: RequestHandler = async (req, res) => {
  validatePassportDraft(req.body);
  const { created, passport } = await service.prepareDraft(organisationScope(req), productId(req));
  res.status(created ? 201 : 200).json({ passport });
};

export const management: RequestHandler = async (req, res) => {
  res.json({ passport: await service.getManagementPassport(organisationScope(req), productId(req)) });
};

export const preview: RequestHandler = async (req, res) => {
  const ids = validatePassportPreview(req.body);
  res.json({ preview: await service.previewPassport(organisationScope(req), productId(req), ids) });
};

export const publish: RequestHandler = async (req, res) => {
  const { expectedVersion, certificationIds } = validatePassportPublish(req.body);
  res.json({ passport: await service.publishPassport(organisationScope(req), productId(req), expectedVersion, certificationIds) });
};

export const withdraw: RequestHandler = async (req, res) => {
  const version = validatePassportWithdraw(req.body);
  res.json({ passport: await service.withdrawPassport(organisationScope(req), productId(req), version) });
};

export const publicView = (origin?: string): RequestHandler => async (req, res) => {
  const publicId = publicPassportId(req.params.publicId);
  const passport = await service.getPublicPassport(publicId);
  res.json({ passport: { ...passport, ...(origin ? { url: publicPassportUrl(origin, publicId) } : {}) } });
};

export const qrCode = (origin?: string): RequestHandler => async (req, res) => {
  const publicId = publicPassportId(req.params.publicId);
  await service.requirePublishedPassport(publicId);
  if (!origin) {
    res.status(503).json({ error: { message: 'Public passport QR generation is unavailable.' } });
    return;
  }
  const svg = encodeQR(publicPassportUrl(origin, publicId), 'svg', { scale: 6, border: 4 })
    .replace('>', '><rect width="100%" height="100%" fill="white"/>');
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  res.type('image/svg+xml').send(svg);
};
