import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

const isLoopback = address => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);

// A local demo publication bridge, separate from the authenticated MongoDB
// backend. Only the workspace on this computer can update public snapshots.
export function publicPassportPlugin({ root, initialCatalog, sanitize }) {
  const file = join(root, '.public-passports.local');
  let catalog = initialCatalog;
  let listenerAddress = () => null;
  try { catalog = sanitize(JSON.parse(readFileSync(file, 'utf8'))); } catch { /* First run uses the public seed. */ }

  const middleware = (req, res, next) => {
    const path = req.url?.split('?')[0];
    if (path !== '/api/public-passports' && path !== '/api/qr-network') return next();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };

    if (path === '/api/qr-network') {
      if (req.method !== 'GET' || !isLoopback(req.socket.remoteAddress)) return send(403, { error: 'Available on this computer only.' });
      const port = req.socket.localPort;
      const listener = listenerAddress();
      const networkEnabled = listener && ['0.0.0.0', '::'].includes(listener.address);
      const origins = networkEnabled ? Object.values(networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)).map(n => `http://${n.address}:${port}`) : [];
      return send(200, { origins: [...new Set(origins)] });
    }
    if (req.method === 'GET') return send(200, catalog);
    if (req.method !== 'PUT') { res.setHeader('Allow', 'GET, PUT'); return send(405, { error: 'Method not allowed.' }); }

    const host = req.headers.host;
    const origin = req.headers.origin;
    if (!isLoopback(req.socket.remoteAddress) || !/^((localhost|127\.0\.0\.1)(:\d+)?|\[::1\](:\d+)?)$/.test(host || '') ||
      (origin && origin !== `http://${host}` && origin !== `https://${host}`) || req.headers['x-textile-publication'] !== '1') {
      return send(403, { error: 'Publish from the local workspace on this computer.' });
    }
    if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'JSON required.' });
    let chunks = '';
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) return;
      chunks += chunk;
      if (Buffer.byteLength(chunks) > 512 * 1024) { tooLarge = true; chunks = ''; send(413, { error: 'Public catalog is too large.' }); }
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        const nextCatalog = sanitize(JSON.parse(chunks));
        const json = JSON.stringify(nextCatalog);
        if (json !== JSON.stringify(catalog)) {
          writeFileSync(`${file}.tmp`, json, { mode: 0o600 });
          renameSync(`${file}.tmp`, file);
          catalog = nextCatalog;
        }
        send(200, { published: catalog.products.length });
      } catch { send(400, { error: 'The public catalog could not be saved.' }); }
    });
  };
  return {
    name: 'textile-local-public-passports',
    configureServer(server) { listenerAddress = () => server.httpServer?.address(); server.middlewares.use(middleware); },
    configurePreviewServer(server) { listenerAddress = () => server.httpServer?.address(); server.middlewares.use(middleware); },
  };
}
