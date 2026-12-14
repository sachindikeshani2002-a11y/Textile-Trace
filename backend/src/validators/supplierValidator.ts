import { objectIdInput } from '../middleware/authorize.js';
import { RELATIONSHIP_STATUSES } from '../models/SupplierRelationship.js';
import { validCountry, validText } from '../models/productRules.js';
import { AuthError } from '../services/authError.js';

const invalid = () => new AuthError(400, 'Provide valid supplier fields only.');
export function supplierFields(value: unknown, allowed: readonly string[], required: readonly string[] = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw invalid();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(input, key))) throw invalid();
  return input;
}
function text(value: unknown, max: number) {
  if (!validText(value, 1, max) || !value.trim()) throw invalid();
  return value.trim().replace(/\s+/gu, ' ');
}
export interface SupplierListInput { page: number; limit: number; search?: string; country?: string; status?: typeof RELATIONSHIP_STATUSES[number] }
export function validateSupplierList(value: unknown, directory: boolean | null = false): SupplierListInput {
  // Express query objects may have a null prototype. Values must still be scalar strings.
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const input = value as Record<string, unknown>;
  const allowed = directory ? ['page', 'limit', 'search', 'country'] : directory === null ? ['page', 'limit'] : ['page', 'limit', 'status'];
  if (Object.keys(input).some(key => !allowed.includes(key) || typeof input[key] !== 'string')) throw invalid();
  const integer = (key: string, fallback: number, max: number) => {
    const raw = input[key];
    if (raw === undefined) return fallback;
    if (typeof raw !== 'string' || !/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > max) throw invalid();
    return Number(raw);
  };
  const result: SupplierListInput = { page: integer('page', 1, 10000), limit: integer('limit', 20, 100) };
  if (input.search !== undefined) result.search = text(input.search, 100);
  if (input.country !== undefined) {
    result.country = text(input.country, 100);
    if (!validCountry(result.country)) throw invalid();
  }
  if (input.status !== undefined) {
    if (!(RELATIONSHIP_STATUSES as readonly unknown[]).includes(input.status)) throw invalid();
    result.status = input.status as typeof RELATIONSHIP_STATUSES[number];
  }
  return result;
}
export function validateInvitation(value: unknown) {
  return objectIdInput(supplierFields(value, ['supplierOrganisationId'], ['supplierOrganisationId']).supplierOrganisationId);
}
export function validateEmptyAction(value: unknown) {
  if (value !== undefined) supplierFields(value, []);
}
export function validateSupplierProfile(value: unknown) {
  const input = supplierFields(value, ['name', 'country']);
  if (!Object.keys(input).length) throw invalid();
  const result: { name?: string; country?: string } = {};
  if (Object.hasOwn(input, 'name')) result.name = text(input.name, 200);
  if (Object.hasOwn(input, 'country')) {
    result.country = text(input.country, 100);
    if (!validCountry(result.country)) throw invalid();
  }
  return result;
}
export function validateSourcing(value: unknown) {
  const input = supplierFields(value, ['supplierRelationshipId', 'materialName', 'sourceCountry', 'quantityKg'], ['supplierRelationshipId', 'materialName']);
  const result: { supplierRelationshipId: string; materialName: string; sourceCountry?: string; quantityKg?: number } = {
    supplierRelationshipId: objectIdInput(input.supplierRelationshipId), materialName: text(input.materialName, 80),
  };
  if (Object.hasOwn(input, 'sourceCountry')) {
    result.sourceCountry = text(input.sourceCountry, 100);
    if (!validCountry(result.sourceCountry)) throw invalid();
  }
  if (Object.hasOwn(input, 'quantityKg')) {
    if (typeof input.quantityKg !== 'number' || !Number.isFinite(input.quantityKg) || input.quantityKg <= 0 || input.quantityKg > 1e12) throw invalid();
    result.quantityKg = input.quantityKg;
  }
  return result;
}
