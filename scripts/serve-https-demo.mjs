import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { createHTTPSDemoHandler } from './https-demo-handler.mjs';

const root = process.cwd();
const bundle = await build({
  stdin: { contents: "import {seed} from './src/data'; import {publicCatalog} from './src/services/publicPassports'; export const catalog=publicCatalog(seed); export {publicCatalog as sanitize};", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { catalog, sanitize } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const handler = createHTTPSDemoHandler({ directory: resolve(root, 'dist'), catalogPath: resolve(root, '.public-passports.local'), seedCatalog: catalog, sanitize });
const port = Number(process.env.TEXTILE_DEMO_PORT || 4173);
const server = createServer(async (req, res) => {
  try {
    const response = await handler(new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers: req.headers }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('The test site could not load this page.'); }
});
server.listen(port, '127.0.0.1', () => console.log(`Textile Trace HTTPS test origin: http://127.0.0.1:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
