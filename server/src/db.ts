import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from './config';

const globalForPrisma = globalThis as unknown as { __ogPrisma?: PrismaClient };

/**
 * PostgreSQL (Supabase in production). The query compiler + `pg` driver adapter has no native engine binary,
 * so the same client runs on Node and on Cloudflare Workers.
 *
 * Supabase: use the pooled connection string (port 6543, "Transaction" mode) for the app.
 */
function create(): PrismaClient {
  const adapter = new PrismaPg({ connectionString: config.databaseUrl, max: config.dbPoolMax });
  return new PrismaClient({
    adapter,
    log: config.isProd || config.isTest ? ['error'] : ['error', 'warn'],
  });
}

/** Single shared Prisma client (all database access goes through here). */
export const prisma: PrismaClient = globalForPrisma.__ogPrisma ?? create();
if (!config.isProd) globalForPrisma.__ogPrisma = prisma;
