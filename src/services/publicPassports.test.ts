import { afterEach, describe, expect, it, vi } from 'vitest';
import { seed } from '../data';
import { loadPublicCatalog, publicCatalog } from './publicPassports';

afterEach(() => vi.unstubAllGlobals());

describe('public passport publication', () => {
  it('shares published product information without workspace or private evidence data', () => {
    const data = structuredClone(seed);
    data.evidence[0].notes = ['Private review note'];
    data.evidence[0].file = 'private attachment';
    data.evidence[0].filename = 'private.pdf';
    const catalog = publicCatalog(data);
    expect(catalog.products.every(p => p.status === 'Published')).toBe(true);
    expect(catalog.evidence.every(e => e.status === 'Approved' && e.visibility === 'Public')).toBe(true);
    const json = JSON.stringify(catalog);
    for (const value of ['Private review note', 'private attachment', 'private.pdf', data.settings.email, data.users[0].email, data.suppliers[0].email]) expect(json).not.toContain(value);
    expect(Object.keys(catalog).sort()).toEqual(['events', 'evidence', 'products', 'suppliers']);
  });
  it('removes unpublished products and their evidence and lifecycle records on the next sync', () => {
    const data = structuredClone(seed);
    data.products[0].status = 'Draft';
    const catalog = publicCatalog(data);
    expect(catalog.products.some(p => p.id === 'p1')).toBe(false);
    expect(catalog.evidence.some(e => e.product === 'p1')).toBe(false);
    expect(catalog.events.some(e => e.product === 'p1')).toBe(false);
  });
});

describe('public passport loading', () => {
  it('uses the shared catalog when available', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(seed)));
    expect((await loadPublicCatalog())?.products.every(p => p.status === 'Published')).toBe(true);
  });
  it('keeps static deployments working when no demo API is installed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>SPA fallback</html>', { headers: { 'Content-Type': 'text/html' } })));
    expect(await loadPublicCatalog()).toBeNull();
  });
  it('does not fall back to stale browser records when the passport service fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 503 })));
    await expect(loadPublicCatalog()).rejects.toThrow(/unavailable/);
  });
});
