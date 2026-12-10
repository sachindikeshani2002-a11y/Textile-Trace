import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

// Resolves to backend/.env in both src/config and compiled dist/config.
// Existing process variables retain precedence, regardless of the launch directory.
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

const portValue = process.env.PORT ?? '5000';
const port = Number(portValue);

if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const nodeEnv = process.env.NODE_ENV ?? 'development';

if (!['development', 'test', 'production'].includes(nodeEnv)) {
  throw new Error('NODE_ENV must be development, test, or production.');
}

const frontendUrl = process.env.FRONTEND_URL ?? 'http://127.0.0.1:5173';
let frontendOrigin: string;

try {
  const url = new URL(frontendUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Invalid origin');
  }
  if (nodeEnv === 'production' && url.protocol !== 'https:') throw new Error('Invalid production origin');
  frontendOrigin = url.origin;
} catch {
  throw new Error('FRONTEND_URL must be an HTTPS origin in production or an HTTP(S) origin in development and test, without credentials, a path, query, or fragment.');
}

export const env = Object.freeze({ port, nodeEnv, frontendOrigin });
