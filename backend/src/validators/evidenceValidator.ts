import { objectIdInput } from '../middleware/authorize.js';
import { DOCUMENT_SIZE_LIMIT, EVIDENCE_TYPES } from '../models/Evidence.js';
import { validText } from '../models/productRules.js';
import { AuthError } from '../services/authError.js';

const invalid = () => new AuthError(400, 'Provide valid evidence or certification fields only.');
function fields(value: unknown, allowed: readonly string[], required = allowed) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw invalid();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(input, key))) throw invalid();
  return input;
}

function text(value: unknown, max: number) {
  if (!validText(value, 1, max) || !value.trim()) throw invalid();
  return value.trim();
}

function documentMetadata(value: unknown) {
  const { fileName, mediaType, sizeBytes } = fields(value, ['fileName', 'mediaType', 'sizeBytes']);
  if (typeof fileName !== 'string' || fileName.length > 120 ||
      !/^[a-z0-9][a-z0-9 _-]*\.pdf$/i.test(fileName) || /[\r\n]/.test(fileName) || mediaType !== 'application/pdf' ||
      typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < 1 || sizeBytes > DOCUMENT_SIZE_LIMIT) throw invalid();
  return { fileName, mediaType, sizeBytes };
}

export function evidenceSubmission(value: unknown) {
  const input = fields(value, ['title', 'type', 'document', 'materialSourcingId', 'supplierRelationshipId'],
    ['title', 'type', 'document']);
  const type = EVIDENCE_TYPES.find(candidate => candidate === input.type);
  if (!type) throw invalid();
  return {
    title: text(input.title, 160), type, document: documentMetadata(input.document),
    materialSourcingId: Object.hasOwn(input, 'materialSourcingId') ? objectIdInput(input.materialSourcingId) : undefined,
    supplierRelationshipId: Object.hasOwn(input, 'supplierRelationshipId') ? objectIdInput(input.supplierRelationshipId) : undefined,
  };
}

export function evidenceUpdate(value: unknown) {
  const input = fields(value, ['title', 'document'], []);
  if (!Object.keys(input).length) throw invalid();
  return {
    ...(Object.hasOwn(input, 'title') ? { title: text(input.title, 160) } : {}),
    ...(Object.hasOwn(input, 'document') ? { document: documentMetadata(input.document) } : {}),
  };
}

function date(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid();
  const result = new Date(value);
  if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value) throw invalid();
  return result;
}

export function certificationClaim(value: unknown) {
  const input = fields(value, ['issuerOrganisationId', 'standard', 'certificateIdentifier', 'evidenceIds', 'issueDate', 'expiryDate']);
  if (!Array.isArray(input.evidenceIds) || input.evidenceIds.length < 1 || input.evidenceIds.length > 20) throw invalid();
  const evidenceIds = input.evidenceIds.map(objectIdInput);
  const issueDate = date(input.issueDate);
  const expiryDate = date(input.expiryDate);
  if (new Set(evidenceIds).size !== evidenceIds.length || issueDate > new Date() || expiryDate <= issueDate || expiryDate <= new Date()) throw invalid();
  return { issuerOrganisationId: objectIdInput(input.issuerOrganisationId), standard: text(input.standard, 120),
    certificateIdentifier: text(input.certificateIdentifier, 120), evidenceIds, issueDate, expiryDate };
}

export function reviewDecision<T extends string>(value: unknown, decisions: readonly T[]) {
  const input = fields(value, ['decision', 'comments'], ['decision']);
  const decision = decisions.find(candidate => candidate === input.decision);
  if (!decision) throw invalid();
  return { decision, comments: Object.hasOwn(input, 'comments') ? text(input.comments, 1000) : undefined };
}
