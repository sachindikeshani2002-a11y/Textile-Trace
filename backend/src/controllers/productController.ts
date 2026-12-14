import type { Request, RequestHandler } from 'express';
import { authenticatedUser } from '../middleware/authenticate.js';
import { organisationFilter } from '../middleware/authorize.js';
import { createProduct, findProduct, listProducts, productDto, updateProduct } from '../services/productService.js';
import { validateProductChanges, validateProductCreation, validateProductList } from '../validators/productValidator.js';

function actor(req: Request) {
  return { manufacturerOrganisationId: organisationFilter(req).organisationId, userId: authenticatedUser(req)._id };
}
export const create: RequestHandler = async (req, res) => {
  const product = await createProduct(actor(req), validateProductCreation(req.body));
  res.status(201).location(`/api/v1/organisations/${product.manufacturerOrganisationId}/products/${product.id}`).json({ product });
};
export const list: RequestHandler = async (req, res) => {
  res.json(await listProducts(actor(req), validateProductList(req.query)));
};
export const retrieve: RequestHandler = async (req, res) => {
  res.json({ product: productDto(await findProduct(actor(req), req.params.productId)) });
};
export const update: RequestHandler = async (req, res) => {
  res.json({ product: await updateProduct(actor(req), req.params.productId, validateProductChanges(req.body)) });
};
