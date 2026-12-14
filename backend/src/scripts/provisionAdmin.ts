import { pathToFileURL } from 'node:url';

export function provisioningTarget(args: string[], environment: NodeJS.ProcessEnv): string {
  // Check the process environment BEFORE loading .env or any database modules.
  if (environment.TEXTILE_TRACE_ALLOW_ADMIN_PROVISIONING !== 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS' ||
      args.length !== 2 || args[0] !== '--user-id' || !/^[a-f0-9]{24}$/i.test(args[1])) {
    throw new Error('Trusted provisioning requires the operator opt-in and --user-id with a valid existing user ID.');
  }
  return args[1].toLowerCase();
}

export async function runProvisioning(args = process.argv.slice(2), environment = process.env): Promise<void> {
  let disconnect: (() => Promise<void>) | undefined;
  try {
    const target = provisioningTarget(args, environment);
    const mongoose = (await import('mongoose')).default;
    // This command only updates an existing account; it must not build indexes or collections.
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    const database = await import('../config/db.js');
    disconnect = database.disconnectDatabase;
    const { provisionAdministrator } = await import('../services/adminProvisioningService.js');
    await database.connectDatabase();
    const result = await provisionAdministrator(target);
    console.log(result === 'unchanged' ? 'Administrator already provisioned; no changes made.' : 'Administrator provisioned; previous sessions invalidated.');
  } catch {
    // Do not log driver errors, identity data, connection settings, or credentials.
    console.error('Administrator provisioning failed. Verify operator opt-in, target account, and secure database configuration.');
    process.exitCode = 1;
  } finally {
    if (disconnect) {
      try { await disconnect(); } catch {
        console.error('Unable to close the provisioning database connection.');
        process.exitCode = 1;
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runProvisioning();
}
