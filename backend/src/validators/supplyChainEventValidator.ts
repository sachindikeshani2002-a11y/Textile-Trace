import { objectIdInput } from '../middleware/authorize.js';
import { EVENT_TYPES } from '../models/SupplyChainEvent.js';
import { validCountry, validText } from '../models/productRules.js';
import { AuthError } from '../services/authError.js';

const invalid = () => new AuthError(400, 'Provide valid supply chain event fields only.');
function fields(value: unknown, allowed: readonly string[], required: readonly string[]) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw invalid();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(input, key))) throw invalid();
  return input;
}

function optionalId(input: Record<string, unknown>, key: string) {
  return Object.hasOwn(input, key) ? objectIdInput(input[key]) : undefined;
}

function text(value: unknown, max: number, multiline = false) {
  if (!validText(value, 1, max, multiline) || !value.trim()) throw invalid();
  return value.trim();
}

function occurredAt(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) throw invalid();
  const normalized = value.length === 20 ? value.slice(0, -1) + '.000Z' : value;
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== normalized || timestamp > new Date()) throw invalid();
  return timestamp;
}

export function validateEvent(value: unknown) {
  const input = fields(value, ['type', 'occurredAt', 'country', 'location', 'notes', 'supplierRelationshipId',
    'materialSourcingId', 'evidenceId'], ['type', 'occurredAt']);
  const type = EVENT_TYPES.find(type => type === input.type);
  if (!type) throw invalid();
  const country = Object.hasOwn(input, 'country') ? text(input.country, 100) : undefined;
  if (country !== undefined && !validCountry(country)) throw invalid();
  return {
    type, occurredAt: occurredAt(input.occurredAt), country,
    location: Object.hasOwn(input, 'location') ? text(input.location, 120) : undefined,
    notes: Object.hasOwn(input, 'notes') ? text(input.notes, 1000, true) : undefined,
    supplierRelationshipId: optionalId(input, 'supplierRelationshipId'),
    materialSourcingId: optionalId(input, 'materialSourcingId'),
    evidenceId: optionalId(input, 'evidenceId'),
  };
}

export function validateEventVoid(value: unknown) {
  const input = fields(value, ['reason', 'replacement'], ['reason']);
  return {
    reason: text(input.reason, 500, true),
    replacement: Object.hasOwn(input, 'replacement') ? validateEvent(input.replacement) : undefined,
  };
}

export function validateEventList(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !['page', 'limit', 'type'].includes(key) || typeof input[key] !== 'string')) throw invalid();
  const integer = (key: string, fallback: number, max: number) => {
    const raw = input[key];
    if (raw === undefined) return fallback;
    if (typeof raw !== 'string' || !/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > max) throw invalid();
    return Number(raw);
  };
  const type = EVENT_TYPES.find(type => type === input.type);
  if (input.type !== undefined && !type) throw invalid();
  return { page: integer('page', 1, 10000), limit: integer('limit', 20, 100), type };
}
