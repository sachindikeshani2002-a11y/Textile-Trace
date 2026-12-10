import type { Store } from '../data';

export type PublicCatalog = Pick<Store, 'products' | 'evidence' | 'suppliers' | 'events'>;

// Only fields displayed in the public passport cross the publication boundary.
export function publicCatalog(data: PublicCatalog): PublicCatalog {
  const products = data.products.filter(p => p.status === 'Published').map(p => ({
    id: p.id, name: p.name, sku: p.sku, category: p.category, material: p.material,
    composition: p.composition, country: p.country, collection: p.collection,
    description: p.description, image: p.image, status: p.status, supplier: p.supplier,
    care: p.care, batch: p.batch,
  }));
  const ids = new Set(products.map(p => p.id));
  const suppliers = new Set(products.map(p => p.supplier));
  return {
    products,
    evidence: data.evidence.filter(e => ids.has(e.product) && e.status === 'Approved' && e.visibility === 'Public').map(e => ({
      id: e.id, title: e.title, type: e.type, product: e.product, supplier: e.supplier,
      certificate: e.certificate, issuer: e.issuer, date: e.date, expiry: e.expiry,
      status: e.status, visibility: e.visibility, notes: [],
    })),
    suppliers: data.suppliers.filter(s => suppliers.has(s.id)).map(s => ({ id: s.id, name: s.name, country: s.country, material: s.material, email: '' })),
    events: data.events.filter(e => ids.has(e.product) && e.visibility === 'Public').map(e => ({
      id: e.id, product: e.product, type: e.type, actor: e.actor, location: e.location,
      date: e.date, details: e.details, visibility: e.visibility,
    })),
  };
}

export async function loadPublicCatalog(signal?: AbortSignal): Promise<PublicCatalog | null> {
  const response = await fetch('/api/public-passports', { signal, cache: 'no-store' });
  // A static deployment has no demo API. Existing browser demo data still works.
  if (response.status === 404 || (response.ok && !response.headers.get('content-type')?.includes('application/json'))) return null;
  if (!response.ok) throw new Error('The passport service is unavailable. Please try again.');
  return publicCatalog(await response.json());
}
