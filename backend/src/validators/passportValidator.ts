import { objectIdInput } from '../middleware/authorize.js';
import { MAX_PUBLIC_CERTIFICATIONS, PUBLIC_PASSPORT_ID } from '../models/DigitalProductPassport.js';
import { AuthError } from '../services/authError.js';

const invalid = () => new AuthError(400, 'Provide valid passport fields only.');
function fields(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw invalid();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !allowed.includes(key))) throw invalid();
  return input;
}

function certificationIds(input: Record<string, unknown>) {
  if (!Object.hasOwn(input, 'certificationIds')) return [];
  const ids = input.certificationIds;
  if (!Array.isArray(ids) || ids.length > MAX_PUBLIC_CERTIFICATIONS) throw invalid();
  const parsed = ids.map(objectIdInput);
  if (new Set(parsed).size !== parsed.length) throw invalid();
  return parsed;
}

function version(input: Record<string, unknown>) {
  const expectedVersion = input.expectedVersion;
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0 || expectedVersion >= Number.MAX_SAFE_INTEGER) throw invalid();
  return expectedVersion;
}

export function validatePassportDraft(value: unknown) {
  if (value !== undefined) fields(value, []);
}

export function validatePassportPreview(value: unknown) {
  return value === undefined ? [] : certificationIds(fields(value, ['certificationIds']));
}

export function validatePassportPublish(value: unknown) {
  const input = fields(value, ['expectedVersion', 'approvePublicFields', 'certificationIds']);
  if (input.approvePublicFields !== true) throw invalid();
  return { expectedVersion: version(input), certificationIds: certificationIds(input) };
}

export function validatePassportWithdraw(value: unknown) {
  return version(fields(value, ['expectedVersion']));
}

export function publicPassportId(value: unknown) {
  if (typeof value !== 'string' || !PUBLIC_PASSPORT_ID.test(value)) throw invalid();
  return value;
}
