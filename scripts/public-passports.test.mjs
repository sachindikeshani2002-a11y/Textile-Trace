import { afterEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seed } from '../src/data';
import { publicCatalog } from '../src/services/publicPassports';
import { publicPassportPlugin } from './public-passports.mjs';

const folders = [];
afterEach(() => { folders.splice(0).forEach(folder => rmSync(folder, { recursive: true, force: true })); });
function setup(root = mkdtempSync(join(tmpdir(), 'textile-qr-test-'))) {
  if (!folders.includes(root)) folders.push(root);
  let middleware;
  publicPassportPlugin({ root, initialCatalog: publicCatalog(seed), sanitize: publicCatalog }).configureServer({ middlewares: { use: handler => { middleware = handler; } } });
  const request = (method, { address = '127.0.0.1', origin = 'http://127.0.0.1:5173', body = seed, path = '/api/public-passports' } = {}) => {
    const req = Object.assign(new EventEmitter(), { method, url: path, headers: { host: '127.0.0.1:5173', origin, 'x-textile-publication': '1', 'content-type': 'application/json' }, socket: { remoteAddress: address, localPort: 5173 } });
    const res = { statusCode: 200, setHeader() {}, end(text) { this.body = JSON.parse(text); } };
    middleware(req, res, () => { throw new Error('Unexpected fallthrough'); });
    if (method === 'PUT') { req.emit('data', JSON.stringify(body)); req.emit('end'); }
    return res;
  };
  return { root, request };
}
describe('local demo passport sharing', () => {
  it('lets phones read snapshots, but rejects remote writes and foreign browser origins', () => {
    const { request } = setup();
    expect(request('GET', { address: '192.168.1.8' }).body.products.length).toBeGreaterThan(0);
    expect(request('PUT', { address: '192.168.1.8' }).statusCode).toBe(403);
    expect(request('PUT', { origin: 'https://unrelated.example' }).statusCode).toBe(403);
  });
  it('persists a newly published product across server restarts and removes unpublished records', () => {
    const { root, request } = setup();
    const data = structuredClone(seed);
    data.products.push({ ...data.products[0], id: 'new-phone-demo', name: 'Phone demo knit' });
    data.products[0].status = 'Draft';
    expect(request('PUT', { body: data }).statusCode).toBe(200);
    const reloaded = setup(root).request('GET', { address: '192.168.1.8' }).body;
    expect(reloaded.products.find(p => p.id === 'new-phone-demo').name).toBe('Phone demo knit');
    expect(reloaded.products.some(p => p.id === 'p1')).toBe(false);
    expect(reloaded.evidence.some(e => e.product === 'p1')).toBe(false);
    expect(request('DELETE').statusCode).toBe(405);
  });
});
