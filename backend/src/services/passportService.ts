import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import type { ClientSession, HydratedDocument } from 'mongoose';
import { Certification } from '../models/Certification.js';
import { DigitalProductPassport } from '../models/DigitalProductPassport.js';
import type { DigitalProductPassportRecord } from '../models/DigitalProductPassport.js';
import { Evidence } from '../models/Evidence.js';
import { Organisation } from '../models/Organisation.js';
import { Product } from '../models/Product.js';
import type { ProductRecord } from '../models/Product.js';
import { PRODUCT_CATEGORIES, SKU_PATTERN, validComposition, validCountry, validText } from '../models/productRules.js';
import { AuthError } from './authError.js';

export interface PassportActor {
  organisationId: string;
  userId: string;
}

const missing = () => new AuthError(404, 'Passport or related resource not found.');
const conflict = () => new AuthError(409, 'Passport state or source data changed, or the action is not allowed.');
const options = { returnDocument: 'after', runValidators: true } as const;
const productFields = 'name sku category materials countryOfManufacture status';

const scope = (actor: PassportActor, productId: string) => ({
  productId, manufacturerOrganisationId: actor.organisationId,
});
const manufacturerFilter = (id: string | mongoose.Types.ObjectId) => ({
  _id: id, type: 'manufacturer', status: 'active',
} as const);

function managementDto(passport: HydratedDocument<DigitalProductPassportRecord>) {
  return {
    publicId: passport.publicId, productId: passport.productId, status: passport.status, version: passport.version,
    publishedAt: passport.publishedAt, publishedBy: passport.publishedBy,
    withdrawnAt: passport.withdrawnAt, withdrawnBy: passport.withdrawnBy,
    createdAt: passport.createdAt, updatedAt: passport.updatedAt,
  };
}

function publicCertification(value: Awaited<ReturnType<typeof snapshot>>['certifications'][number]) {
  return {
    issuerName: value.issuerName, standard: value.standard, certificateIdentifier: value.certificateIdentifier,
    issueDate: value.issueDate, expiryDate: value.expiryDate, status: 'verified' as const,
  };
}

function publicSnapshot(value: Awaited<ReturnType<typeof snapshot>>, eligible: ReadonlySet<string>) {
  const { product, manufacturer, certifications } = value;
  return {
    product: {
      name: product.name, sku: product.sku, category: product.category, countryOfManufacture: product.countryOfManufacture,
      materials: product.materials.map(({ name, percentage }) => ({ name, percentage })),
    },
    manufacturer: { name: manufacturer.name },
    certifications: certifications.filter(item => eligible.has(String(item.certificationId))).map(publicCertification),
  };
}

function validName(value: unknown, max: number): value is string {
  return validText(value, 1, max) && value.trim().length > 0;
}

async function eligibleCertifications(productId: string, manufacturerOrganisationId: string,
  ids: readonly string[], session: ClientSession | null = null) {
  if (!ids.length) return [];
  const records = await Certification.find({
    _id: { $in: ids }, productId, manufacturerOrganisationId, status: 'verified',
  }).select('issuerOrganisationId standard certificateIdentifier issueDate expiryDate evidenceIds').session(session);
  const now = new Date();
  const candidates = records.filter(item => item.issueDate <= now && item.expiryDate > now &&
    item.issueDate < item.expiryDate && item.evidenceIds.length > 0 &&
    validName(item.standard, 120) && validName(item.certificateIdentifier, 120));
  if (!candidates.length) return [];
  const issuerIds = [...new Set(candidates.map(item => String(item.issuerOrganisationId)))];
  const evidenceIds = [...new Set(candidates.flatMap(item => item.evidenceIds.map(String)))];
  // Run sequentially when inspecting a publication transaction snapshot.
  const issuers = await Organisation.find({ _id: { $in: issuerIds }, type: 'certifier', status: 'active' })
    .select('name').session(session);
  const evidence = await Evidence.find({
    _id: { $in: evidenceIds }, productId, manufacturerOrganisationId, status: 'approved',
  }).select('_id').session(session);
  const issuerNames = new Map(issuers.map(item => [String(item._id), item.name]));
  const approved = new Set(evidence.map(item => String(item._id)));
  const eligible = candidates.flatMap(item => {
    const issuerName = issuerNames.get(String(item.issuerOrganisationId));
    if (!validName(issuerName, 200) || !item.evidenceIds.every(id => approved.has(String(id)))) return [];
    return [{ certificationId: item._id, issuerName, standard: item.standard,
      certificateIdentifier: item.certificateIdentifier, issueDate: item.issueDate, expiryDate: item.expiryDate }];
  });
  const order = new Map(ids.map((id, index) => [id, index]));
  return eligible.sort((left, right) => order.get(String(left.certificationId))! - order.get(String(right.certificationId))!);
}

async function snapshot(actor: PassportActor, productId: string, product: ProductRecord,
  ids: readonly string[], session: ClientSession | null = null) {
  if (product.status === 'archived' || !validName(product.name, 160) || !SKU_PATTERN.test(product.sku) ||
      !PRODUCT_CATEGORIES.includes(product.category) || !validCountry(product.countryOfManufacture) ||
      !Array.isArray(product.materials) || !validComposition(product.materials)) throw conflict();
  const manufacturer = await Organisation.findOne(manufacturerFilter(actor.organisationId)).select('name').session(session);
  if (!manufacturer || !validName(manufacturer.name, 200)) throw conflict();
  const certifications = await eligibleCertifications(productId, actor.organisationId, ids, session);
  if (certifications.length !== ids.length) throw conflict();

  return {
    product: {
      name: product.name, sku: product.sku, category: product.category, countryOfManufacture: product.countryOfManufacture,
      materials: product.materials.map(({ name, percentage }) => ({ name, percentage })),
    },
    manufacturer: { name: manufacturer.name },
    certifications,
  };
}

async function ownedProduct(actor: PassportActor, productId: string) {
  const product = await Product.findOne({ _id: productId, manufacturerOrganisationId: actor.organisationId }).select(productFields);
  if (!product) throw missing();
  return product;
}

export async function prepareDraft(actor: PassportActor, productId: string) {
  const product = await ownedProduct(actor, productId);
  const filter = scope(actor, productId);
  const existing = await DigitalProductPassport.findOne(filter);
  if (existing) return { created: false, passport: managementDto(existing) };
  if (product.status === 'archived') throw conflict();
  try {
    const passport = await DigitalProductPassport.create({ ...filter, publicId: randomBytes(16).toString('hex') });
    return { created: true, passport: managementDto(passport) };
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 11000) throw error;
    const winner = await DigitalProductPassport.findOne(filter);
    if (!winner) throw conflict();
    return { created: false, passport: managementDto(winner) };
  }
}

export async function getManagementPassport(actor: PassportActor, productId: string) {
  const passport = await DigitalProductPassport.findOne(scope(actor, productId));
  if (!passport) throw missing();
  return managementDto(passport);
}

export async function previewPassport(actor: PassportActor, productId: string, ids: readonly string[]) {
  const candidate = await snapshot(actor, productId, await ownedProduct(actor, productId), ids);
  return publicSnapshot(candidate, new Set(ids));
}

export async function publishPassport(actor: PassportActor, productId: string, expectedVersion: number, ids: readonly string[]) {
  return mongoose.connection.transaction(async session => {
    const filter = scope(actor, productId);
    const passport = await DigitalProductPassport.findOne(filter).session(session);
    if (!passport) throw missing();
    if (passport.status === 'published' || passport.version !== expectedVersion) throw conflict();

    // Use the existing product revision to serialize this snapshot with edits and archiving.
    const product = await Product.findOneAndUpdate({
      _id: productId, manufacturerOrganisationId: actor.organisationId, status: { $ne: 'archived' },
    }, { $inc: { __v: 1 } }, { ...options, timestamps: false, session }).select(productFields);
    if (!product) throw conflict();
    const content = await snapshot(actor, productId, product, ids, session);

    const updated = await DigitalProductPassport.findOneAndUpdate({
      ...filter, _id: passport._id, status: passport.status, version: expectedVersion,
    }, { $set: { status: 'published', snapshot: content, publishedAt: new Date(), publishedBy: actor.userId },
      $inc: { version: 1 } }, { ...options, session });
    if (!updated) throw conflict();
    return managementDto(updated);
  });
}

export async function withdrawPassport(actor: PassportActor, productId: string, expectedVersion: number) {
  const filter = scope(actor, productId);
  const withdrawn = await DigitalProductPassport.findOneAndUpdate({
    ...filter, status: 'published', version: expectedVersion,
  }, { $set: { status: 'withdrawn', withdrawnAt: new Date(), withdrawnBy: actor.userId },
    $inc: { version: 1 } }, options);
  if (withdrawn) return managementDto(withdrawn);
  if (!await DigitalProductPassport.exists(filter)) throw missing();
  throw conflict();
}

async function publishedPassport(publicId: string, selection: string) {
  const passport = await DigitalProductPassport.findOne({ publicId, status: 'published', snapshot: { $exists: true } })
    .select(selection);
  if (!passport) throw missing();
  if (!await Organisation.exists(manufacturerFilter(passport.manufacturerOrganisationId)) ||
      !await Product.exists({ _id: passport.productId, manufacturerOrganisationId: passport.manufacturerOrganisationId,
        status: { $ne: 'archived' } })) throw missing();
  return passport;
}

export async function getPublicPassport(publicId: string) {
  const passport = await publishedPassport(publicId, 'productId manufacturerOrganisationId snapshot version publishedAt');
  if (!passport.snapshot) throw missing();
  const ids = passport.snapshot.certifications.map(item => String(item.certificationId));
  const eligible = await eligibleCertifications(String(passport.productId), String(passport.manufacturerOrganisationId), ids);
  await requireCurrentPublication(passport, publicId);
  const now = new Date();
  return { publicId, version: passport.version, publishedAt: passport.publishedAt,
    ...publicSnapshot(passport.snapshot, new Set(eligible.filter(item => item.expiryDate > now).map(item => String(item.certificationId)))) };
}

async function requireCurrentPublication(passport: HydratedDocument<DigitalProductPassportRecord>, publicId: string) {
  if (!await DigitalProductPassport.exists({ _id: passport._id, publicId, status: 'published', version: passport.version })) throw missing();
}

export async function requirePublishedPassport(publicId: string) {
  const passport = await publishedPassport(publicId, 'productId manufacturerOrganisationId version');
  await requireCurrentPublication(passport, publicId);
}
