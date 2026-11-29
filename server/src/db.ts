import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { IsolationLevel, SqlDriverAdapter, SqlDriverAdapterFactory, SqlQuery } from '@prisma/driver-adapter-utils';
import { config, isWorker } from './config';

/**
 * PostgreSQL (Supabase in production). The query compiler + `pg` driver adapter has no native engine binary,
 * so the same client runs on Node and on Cloudflare Workers.
 *
 * Supabase: use the pooled connection string (port 6543, "Transaction" mode) for the app.
 *
 * Cloudflare Workers cannot use a socket opened during one request in another request (the second request hangs).
 * There, the one Prisma client (which keeps its compiled query plans between requests) talks to the database through
 * RequestScopedPg: every request / cron run opens its own connection on first use and closes it when done
 * (withRequestPrisma). On Node a normal connection pool is shared.
 */
const pgConfig = () => ({ connectionString: config.databaseUrl, max: config.dbPoolMax });

type Scope = { adapter?: Promise<SqlDriverAdapter> };
const scope = new AsyncLocalStorage<Scope>();

function current(): Promise<SqlDriverAdapter> {
  const s = scope.getStore();
  if (!s) throw new Error('Database used outside a request scope (wrap the work in withRequestPrisma).');
  return (s.adapter ??= new PrismaPg(pgConfig()).connect());
}

/** Adapter factory whose adapter forwards every call to the current request's own connection. */
class RequestScopedPg implements SqlDriverAdapterFactory {
  readonly provider = 'postgres' as const;
  readonly adapterName = '@prisma/adapter-pg';
  async connect(): Promise<SqlDriverAdapter> {
    return {
      provider: this.provider,
      adapterName: this.adapterName,
      queryRaw: async (q: SqlQuery) => (await current()).queryRaw(q),
      executeRaw: async (q: SqlQuery) => (await current()).executeRaw(q),
      executeScript: async (script: string) => (await current()).executeScript(script),
      startTransaction: async (level?: IsolationLevel) => (await current()).startTransaction(level),
      getConnectionInfo: () => ({ schemaName: undefined, supportsRelationJoins: true }),
      dispose: async () => undefined, // connections are closed per request in withRequestPrisma
    };
  }
}

function create(): PrismaClient {
  return new PrismaClient({
    adapter: isWorker ? new RequestScopedPg() : new PrismaPg(pgConfig()),
    log: config.isProd || config.isTest ? ['error'] : ['error', 'warn'],
  });
}

const globalForPrisma = globalThis as unknown as { __ogPrisma?: PrismaClient };

/** Single shared Prisma client (all database access goes through here). */
export const prisma: PrismaClient = globalForPrisma.__ogPrisma ?? create();
if (!config.isProd) globalForPrisma.__ogPrisma = prisma;

/**
 * Runs `fn` with its own database connection (needed on Workers, harmless elsewhere). Call `close` once the response
 * is complete - on Workers through ctx.waitUntil.
 */
export async function withRequestPrisma<T>(fn: () => Promise<T>): Promise<{ result: T; close: () => Promise<void> }> {
  const s: Scope = {};
  const result = await scope.run(s, fn);
  return { result, close: async () => { await (await s.adapter?.catch(() => undefined))?.dispose().catch(() => undefined); } };
}
