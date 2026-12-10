import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2' };

export function createHTTPSDemoHandler({ directory, catalogPath, seedCatalog, sanitize }) {
  const root = path.resolve(directory);
  return async request => {
    const headers = {
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': 'no-store',
    };
    const reply = (body, status, type) => new Response(request.method === 'HEAD' ? null : body, { status, headers: { ...headers, 'Content-Type': type } });
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('This test site is read-only.', { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } });
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url).pathname); }
    catch { return reply('Invalid URL.', 400, 'text/plain'); }
    if (pathname === '/api/public-passports') {
      let catalog = seedCatalog;
      try { catalog = sanitize(JSON.parse(await readFile(catalogPath, 'utf8'))); }
      catch (error) { if (error.code !== 'ENOENT') return reply(JSON.stringify({ error: 'Published passports are unavailable.' }), 503, 'application/json'); }
      return reply(JSON.stringify(catalog), 200, 'application/json');
    }
    if (pathname === '/api/qr-network') return reply('{"origins":[]}', 200, 'application/json');
    // Serve the production build only. Never expose the dev server, source,
    // local workspace files or publication writes through the public tunnel.
    if (pathname.split('/').some(part => part.startsWith('.')) || /^\/(src|scripts|node_modules|api)(\/|$)/.test(pathname)) return reply('Not found.', 404, 'text/plain');
    const filename = path.resolve(root, `.${pathname}`);
    if (filename !== root && !filename.startsWith(`${root}${path.sep}`)) return reply('Not found.', 404, 'text/plain');
    try {
      if ((await stat(filename)).isFile()) {
        if (pathname.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
        return reply(new Uint8Array(await readFile(filename)), 200, types[path.extname(filename)] || 'application/octet-stream');
      }
    } catch { /* Application routes fall back to the SPA document. */ }
    if (path.extname(pathname)) return reply('Not found.', 404, 'text/plain');
    return reply(await readFile(path.join(root, 'index.html'), 'utf8'), 200, types['.html']);
  };
}
