import mongoose from 'mongoose';
import { configureMongoDns, readMongoConfig } from './mongoConfig.js';
import { DatabaseConnectionError, diagnoseMongoError } from './mongoErrors.js';

export { DatabaseConnectionError } from './mongoErrors.js';
let connecting = false;

// Driver errors can contain connection details. Never print the original error.
mongoose.connection.on('error', error => {
  // Initial failures are reported once by the startup catch handler.
  if (!connecting) {
    const diagnostic = diagnoseMongoError(error);
    console.error(`MongoDB [${diagnostic.category}]: ${diagnostic.message}`);
  }
});

export async function connectDatabase(): Promise<void> {
  const config = readMongoConfig();

  try {
    const lookup = configureMongoDns(config.servers);
    connecting = true;
    await mongoose.connect(config.uri, { ...config.options, ...(lookup ? { lookup } : {}) });
  } catch (error) {
    const diagnostic = diagnoseMongoError(error);
    throw new DatabaseConnectionError(`MongoDB [${diagnostic.category}]: ${diagnostic.message}`, diagnostic.category);
  } finally {
    connecting = false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
