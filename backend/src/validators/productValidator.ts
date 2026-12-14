import { AuthError } from '../services/authError.js';
import { PRODUCT_CATEGORIES, PRODUCT_STATUSES, SKU_PATTERN, safeImageUrl, validComposition, validCountry, validText } from '../models/productRules.js';
import type { MaterialComposition, ProductCategory, ProductStatus } from '../models/productRules.js';

export interface ProductInput {
  name: string; sku: string; description: string; category: ProductCategory;
  materials: MaterialComposition[]; countryOfManufacture: string; imageUrls: string[];
}
export type ProductChanges = Partial<ProductInput> & { status?: ProductStatus };
const requiredFields = ['name', 'sku', 'category', 'materials', 'countryOfManufacture'];
const contentFields = [...requiredFields, 'description', 'imageUrls'];
const invalid = () => new AuthError(400, 'Provide valid product fields only.');

function plainInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype) throw invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown, min: number, max: number, multiline = false): string {
  // Check controls/size before trimming so invalid input is never silently discarded.
  if (!validText(value, 0, max, multiline)) throw invalid();
  const normalized = value.trim();
  if (!validText(normalized, min, max, multiline)) throw invalid();
  return normalized;
}
function validateFields(body: unknown, patch: boolean): ProductChanges {
  const input = plainInput(body);
  const keys = Object.keys(input);
  const allowed = patch ? [...contentFields, 'status'] : contentFields;
  if (!keys.length || keys.some(key => !allowed.includes(key)) ||
      (!patch && requiredFields.some(key => !Object.hasOwn(input, key)))) throw invalid();
  const result: ProductChanges = {};
  for (const key of keys) {
    const value = input[key];
    switch (key) {
      case 'name': result.name = text(value, 1, 160); break;
      case 'description': result.description = text(value, 0, 4000, true); break;
      case 'sku': {
        const sku = text(value, 1, 64).toUpperCase();
        if (!SKU_PATTERN.test(sku)) throw invalid();
        result.sku = sku; break;
      }
      case 'category':
        if (!(PRODUCT_CATEGORIES as readonly unknown[]).includes(value)) throw invalid();
        result.category = value as ProductCategory; break;
      case 'countryOfManufacture': {
        const country = text(value, 2, 100);
        if (!validCountry(country)) throw invalid();
        result.countryOfManufacture = country; break;
      }
      case 'materials': {
        if (!Array.isArray(value) || !value.length || value.length > 20) throw invalid();
        const materials = value.map(item => {
          const material = plainInput(item);
          if (Object.keys(material).length !== 2 || !Object.hasOwn(material, 'name') ||
              !Object.hasOwn(material, 'percentage') || typeof material.percentage !== 'number') throw invalid();
          return { name: text(material.name, 1, 80).replace(/\s+/gu, ' '), percentage: material.percentage };
        });
        if (!validComposition(materials)) throw new AuthError(400, 'Provide distinct materials with positive percentages totaling 100% (±0.1 percentage points).');
        result.materials = materials; break;
      }
      case 'imageUrls':
        if (!Array.isArray(value) || value.length > 5 || !value.every(safeImageUrl) || new Set(value).size !== value.length) throw invalid();
        result.imageUrls = [...value]; break;
      case 'status':
        if (!(PRODUCT_STATUSES as readonly unknown[]).includes(value)) throw invalid();
        result.status = value as ProductStatus; break;
    }
  }
  return result;
}

export function validateProductCreation(body: unknown): ProductInput {
  return { description: '', imageUrls: [], ...validateFields(body, false) } as ProductInput;
}
export const validateProductChanges = (body: unknown): ProductChanges => validateFields(body, true);

export interface ProductListInput {
  page: number; limit: number; search?: string; sku?: string;
  category?: ProductCategory; status?: ProductStatus | 'all'; sort: 'newest' | 'oldest' | 'name' | 'sku';
}
export function validateProductList(query: unknown): ProductListInput {
  if (!query || typeof query !== 'object' || Array.isArray(query)) throw invalid();
  const input = query as Record<string, unknown>;
  const allowed = ['page', 'limit', 'search', 'sku', 'category', 'status', 'sort'];
  if (Object.keys(input).some(key => !allowed.includes(key) || typeof input[key] !== 'string')) throw invalid();
  const integer = (value: unknown, fallback: number, max: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d{0,4}$/.test(value) || Number(value) > max) throw invalid();
    return Number(value);
  };
  const result: ProductListInput = { page: integer(input.page, 1, 10000), limit: integer(input.limit, 20, 100), sort: 'newest' };
  if (input.search !== undefined) result.search = text(input.search, 1, 100);
  if (input.sku !== undefined) {
    result.sku = text(input.sku, 1, 64).toUpperCase();
    if (!SKU_PATTERN.test(result.sku)) throw invalid();
  }
  if (input.category !== undefined) {
    if (!(PRODUCT_CATEGORIES as readonly unknown[]).includes(input.category)) throw invalid();
    result.category = input.category as ProductCategory;
  }
  if (input.status !== undefined) {
    if (![...PRODUCT_STATUSES, 'all'].includes(input.status as ProductStatus | 'all')) throw invalid();
    result.status = input.status as ProductStatus | 'all';
  }
  if (input.sort !== undefined) {
    if (!['newest', 'oldest', 'name', 'sku'].includes(input.sort as string)) throw invalid();
    result.sort = input.sort as ProductListInput['sort'];
  }
  return result;
}
