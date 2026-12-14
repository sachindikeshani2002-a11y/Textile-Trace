import app from './app.js';
import { connectDatabase, DatabaseConnectionError, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { User } from './models/User.js';
import { Product } from './models/Product.js';
import { SupplierRelationship } from './models/SupplierRelationship.js';
import { MaterialSourcing } from './models/MaterialSourcing.js';
import { DigitalProductPassport } from './models/DigitalProductPassport.js';
import { Membership } from './models/Membership.js';
import { CertifierAssignment } from './models/CertifierAssignment.js';

async function closeDatabase(): Promise<void> {
  try {
    await disconnectDatabase();
  } catch {
    console.error('Unable to close the MongoDB connection cleanly.');
    process.exitCode = 1;
  }
}

try {
  await connectDatabase();
  // Do not accept registration until MongoDB has enforced the unique email index.
  await User.init();
  // Product writes require the organisation/SKU unique index before the listener opens.
  await Product.init();
  await SupplierRelationship.init();
  await MaterialSourcing.init();
  await DigitalProductPassport.init();
  // Authorization assumes one membership per user/organisation and one grant per product/certifier.
  await Membership.init();
  await CertifierAssignment.init();
  console.log('MongoDB connected.');

  const server = app.listen(env.port, () => {
    console.log(`Textile Trace Backend listening on port ${env.port} (${env.nodeEnv}).`);
  });

  server.on('error', async (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'EADDRINUSE'
      ? `Port ${env.port} is already in use. Set PORT to an available port.`
      : 'Unable to start Textile Trace Backend HTTP server.');
    process.exitCode = 1;
    await closeDatabase();
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      server.close(async () => {
        await closeDatabase();
      });
      server.closeIdleConnections();
    });
  }
} catch (error) {
  console.error(error instanceof DatabaseConnectionError
    ? error.message
    : 'Unable to start Textile Trace Backend.');
  process.exitCode = 1;
  await closeDatabase();
}
