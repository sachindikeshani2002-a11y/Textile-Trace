import app from './app.js';
import { env } from './config/env.js';

const server = app.listen(env.port, () => {
  console.log(`Textile Trace Backend listening on port ${env.port} (${env.nodeEnv}).`);
});

server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${env.port} is already in use. Set PORT to an available port.`
    : `Unable to start Textile Trace Backend: ${error.message}`);
  process.exitCode = 1;
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      process.exitCode = 0;
    });
    server.closeIdleConnections();
  });
}
