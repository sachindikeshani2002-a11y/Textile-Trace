import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seed } from '../src/data';
import { publicCatalog } from '../src/services/publicPassports';
import { createHTTPSDemoHandler } from './https-demo-handler.mjs';

const folders = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'textile-https-')); folders.push(root);
  await mkdir(join(root, 'dist/assets'), { recursive: true });
  await writeFile(join(root, 'dist/index.html'), '<html>Scanner test</html>');
  await writeFile(join(root, 'dist/assets/app.js'), 'console.log("test");');
  const catalogPath = join(root, 'published.local');
  const handler = createHTTPSDemoHandler({ directory: join(root, 'dist'), catalogPath, seedCatalog: publicCatalog(seed), sanitize: publicCatalog });
  return { handler, catalogPath, request: (pathname, method = 'GET') => handler(new Request(`https://qr-test.example${pathname}`, { method })) };
}
describe('public HTTPS test origin', () => {
  it('serves scanner and passport application routes with same-origin camera permission', async () => {
    const { request } = await setup();
    for (const route of ['/scan', '/passport/p1', '/app/qr']) {
      const response = await request(route);
      expect(response.status).toBe(200);
      expect(response.headers.get('Permissions-Policy')).toContain('camera=(self)');
      expect(await response.text()).toContain('Scanner test');
    }
    expect((await request('/assets/app.js')).headers.get('Content-Type')).toContain('javascript');
  });
  it('blocks publication writes, source code, hidden files and unknown API routes', async () => {
    const { request } = await setup();
    expect((await request('/api/public-passports', 'PUT')).status).toBe(405);
    for (const route of ['/.git/config', '/src/data.ts', '/scripts/serve-https-demo.mjs', '/api/private', '/missing.js', '/%2e%2e%2fsecret']) expect((await request(route)).status).toBe(404);
  });
  it('serves only published metadata and follows local publish/unpublish changes', async () => {
    const { request, catalogPath } = await setup();
    const initial = await (await request('/api/public-passports')).json();
    expect(initial.products.some(p => p.id === 'p1')).toBe(true);
    const next = structuredClone(seed); next.products[0].status = 'Draft';
    await writeFile(catalogPath, JSON.stringify(next));
    const result = await (await request('/api/public-passports')).json();
    expect(result.products.some(p => p.id === 'p1')).toBe(false);
    expect(result.users).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(seed.users[0].email);
  });
});
