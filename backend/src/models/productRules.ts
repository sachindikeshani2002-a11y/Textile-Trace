export const PRODUCT_CATEGORIES = ['apparel', 'fabric', 'yarn', 'home_textile', 'technical_textile', 'accessory', 'other'] as const;
export const PRODUCT_STATUSES = ['draft', 'ready_for_review', 'archived'] as const;
export type ProductStatus = typeof PRODUCT_STATUSES[number];
export type ProductCategory = typeof PRODUCT_CATEGORIES[number];
export interface MaterialComposition { name: string; percentage: number }
export const COMPOSITION_TOLERANCE = 0.1; // Percentage points, plus floating-point epsilon.
export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;

export function validText(value: unknown, min: number, max: number, multiline = false): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max &&
    !(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u).test(value);
}

// Country names follow the existing Organisation.country convention, rather than a new code registry.
export function validCountry(value: unknown): value is string {
  return validText(value, 2, 100) && /^[\p{L}][\p{L}\p{M} .’'()-]*$/u.test(value);
}

export function validComposition(materials: readonly MaterialComposition[]): boolean {
  if (!Array.isArray(materials) || materials.length < 1 || materials.length > 20) return false;
  const names = new Set<string>();
  let total = 0;
  for (const material of materials) {
    if (!material || !validText(material.name, 1, 80) || !material.name.trim() ||
        typeof material.percentage !== 'number' || !Number.isFinite(material.percentage) ||
        material.percentage <= 0 || material.percentage > 100) return false;
    const key = material.name.trim().replace(/\s+/gu, ' ').toLowerCase();
    if (names.has(key)) return false;
    names.add(key);
    total += material.percentage;
  }
  return Math.abs(total - 100) <= COMPOSITION_TOLERANCE + 1e-9;
}

export function safeImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\u0000-\u001f\u007f\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash &&
      (!url.port || url.port === '443') &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname) &&
      !/(?:^|\.)(?:localhost|local|internal)$/i.test(url.hostname);
  } catch { return false; }
}

export function validImageUrls(values: readonly string[]): boolean {
  return Array.isArray(values) && values.length <= 5 && values.every(safeImageUrl) &&
    new Set(values).size === values.length;
}

const transitions: Readonly<Record<ProductStatus, readonly ProductStatus[]>> = Object.freeze({
  draft: Object.freeze(['ready_for_review', 'archived'] as const),
  ready_for_review: Object.freeze(['draft', 'archived'] as const),
  archived: Object.freeze([]),
});
export function allowedProductTransition(from: ProductStatus, to: ProductStatus): boolean {
  return Object.hasOwn(transitions, from) && transitions[from].includes(to);
}
