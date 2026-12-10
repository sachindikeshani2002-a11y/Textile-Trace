import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { Product } from '../models/Product.js';
import type { ProductRecord } from '../models/Product.js';
import { allowedProductTransition } from '../models/productRules.js';
import { AuthError } from './authError.js';
import { objectIdInput } from '../middleware/authorize.js';
import type { ProductChanges, ProductInput, ProductListInput } from '../validators/productValidator.js';

export interface ProductActor { manufacturerOrganisationId: Types.ObjectId; userId: Types.ObjectId }
const notFound = () => new AuthError(404, 'Product not found.');
const conflict = () => new AuthError(409, 'Product changed concurrently. Reload it before retrying.');

// Never serialize a raw document or arbitrary persisted fields to an API response.
export function productDto(product: HydratedDocument<ProductRecord>) {
  return {
    id: product._id.toString(), name: product.name, sku: product.sku, description: product.description,
    manufacturerOrganisationId: product.manufacturerOrganisationId.toString(), category: product.category,
    materials: product.materials.map(material => ({ name: material.name, percentage: material.percentage })),
    countryOfManufacture: product.countryOfManufacture, imageUrls: [...product.imageUrls], status: product.status,
    createdBy: product.createdBy.toString(), updatedBy: product.updatedBy.toString(),
    createdAt: product.createdAt, updatedAt: product.updatedAt,
  };
}

async function persistence<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      throw new AuthError(409, 'A product with that SKU already exists in this organisation.');
    }
    if (error instanceof Error && error.name === 'ValidationError') throw new AuthError(400, 'Product validation failed.');
    throw error;
  }
}

export async function createProduct(actor: ProductActor, input: ProductInput) {
  return persistence(async () => productDto(await Product.create({
    ...input, status: 'draft', manufacturerOrganisationId: actor.manufacturerOrganisationId,
    createdBy: actor.userId, updatedBy: actor.userId,
  })));
}

export async function findProduct(actor: ProductActor, productId: unknown) {
  const product = await Product.findOne({
    _id: objectIdInput(productId), manufacturerOrganisationId: actor.manufacturerOrganisationId,
  });
  if (!product) throw notFound();
  return product;
}

export async function listProducts(actor: ProductActor, input: ProductListInput) {
  const filter: Record<string, unknown> = { manufacturerOrganisationId: actor.manufacturerOrganisationId };
  if (input.status !== 'all') filter.status = input.status ?? { $in: ['draft', 'ready_for_review'] };
  if (input.category) filter.category = input.category;
  if (input.sku) filter.sku = input.sku;
  if (input.search) {
    const literal = new RegExp(input.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: literal }, { sku: literal }];
  }
  const sorts = {
    newest: { createdAt: -1, _id: -1 }, oldest: { createdAt: 1, _id: 1 },
    name: { name: 1, _id: 1 }, sku: { sku: 1, _id: 1 },
  } as const;
  const [products, total] = await Promise.all([
    Product.find(filter).sort(sorts[input.sort]).skip((input.page - 1) * input.limit).limit(input.limit),
    Product.countDocuments(filter),
  ]);
  return { products: products.map(productDto), pagination: {
    page: input.page, limit: input.limit, total, totalPages: Math.ceil(total / input.limit),
  } };
}

export async function updateProduct(actor: ProductActor, productId: unknown, changes: ProductChanges) {
  const product = await findProduct(actor, productId);
  const originalStatus = product.status;
  if (product.materialSourcingLocked && changes.materials !== undefined) {
    throw new AuthError(409, 'Products with material sourcing cannot change composition.');
  }
  if (originalStatus === 'archived') throw new AuthError(409, 'Archived products cannot be changed.');
  if (changes.status !== undefined && changes.status !== originalStatus &&
      !allowedProductTransition(originalStatus, changes.status)) throw new AuthError(409, 'Product status transition is not allowed.');
  if (originalStatus === 'ready_for_review' && changes.status !== 'draft' &&
      Object.keys(changes).some(key => key !== 'status')) {
    throw new AuthError(409, 'Return the product to draft before editing its content.');
  }
  return persistence(async () => {
    // Validate the entire resulting record (including composition) before a scoped atomic write.
    product.set(changes);
    await product.validate();
    const updated = await Product.findOneAndUpdate({
      _id: product._id, manufacturerOrganisationId: actor.manufacturerOrganisationId,
      __v: product.__v, status: originalStatus,
    }, { $set: { ...changes, updatedBy: actor.userId }, $inc: { __v: 1 } }, { returnDocument: 'after', runValidators: true });
    if (!updated) throw conflict();
    return productDto(updated);
  });
}
