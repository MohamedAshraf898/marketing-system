import dotenv from 'dotenv';
import path from 'node:path';

/** Repository root (server/src -> server -> root). On Cloudflare Workers there is no file system root (and no .env). */
export const ROOT = typeof __dirname === 'string' ? path.resolve(__dirname, '../..') : '/';
export const isWorker = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

if (!isWorker) dotenv.config({ path: path.join(ROOT, '.env') });

const env = process.env;
const nodeEnv = env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

const sessionSecret = env.SESSION_SECRET ?? (isTest ? 'test-secret-test-secret-test-secret-123' : '');

if (!isTest) {
  if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error(
      'SESSION_SECRET is missing or shorter than 32 characters. Copy .env.example to .env (or run "npm run setup") and set a long random value.',
    );
  }
  if (isProd && /change-me/i.test(sessionSecret)) {
    throw new Error('Refusing to start in production with the example SESSION_SECRET. Generate a random one.');
  }
}

export const config = {
  env: nodeEnv,
  isProd,
  isTest,
  port: Number(env.PORT ?? 4000),
  clientOrigins: (env.CLIENT_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  sessionSecret,
  secretKey: env.META_TOKEN_KEY || sessionSecret,
  sessionTtlDays: Number(env.SESSION_TTL_DAYS ?? 14),
  cookieSecure: env.COOKIE_SECURE === 'true',
  uploadDir: path.resolve(ROOT, env.UPLOAD_DIR ?? './uploads'),
  maxUploadBytes: Math.round(Number(env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024),
  currency: env.APP_CURRENCY ?? 'USD',
  // PostgreSQL. On Supabase: DATABASE_URL = pooled string (port 6543), DIRECT_URL = direct string (port 5432, migrations).
  databaseUrl: env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5433/postgres',
  directUrl: env.DIRECT_URL || env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres',
  dbPoolMax: Number(env.DB_POOL_MAX ?? 5),
  webDist: path.join(ROOT, 'client', 'dist'),
  cookieName: 'og_session',
  // File storage driver: 'local' (default, disk under uploadDir) or 's3' (S3-compatible object
  // storage such as Cloudflare R2, AWS S3, MinIO, Backblaze B2). See server/src/storage/index.ts.
  storageDriver: (env.STORAGE_DRIVER ?? 'local').trim().toLowerCase(),
  meta: {
    graphVersion: env.META_GRAPH_VERSION ?? 'v23.0',
    // days re-fetched on every sync (Meta keeps updating recent days) and fetched the first time a client is linked
    refreshDays: Number(env.META_REFRESH_DAYS ?? 7),
    backfillDays: Number(env.META_BACKFILL_DAYS ?? 30),
    // a client is synced again once its last sync is older than this; each scheduled run handles at most `batch` clients
    minHoursBetweenSyncs: Number(env.META_SYNC_EVERY_HOURS ?? 6),
    batch: Number(env.META_SYNC_BATCH ?? 3),
  },
  shopify: {
    apiVersion: env.SHOPIFY_API_VERSION ?? '2026-10',
    // days re-read on every sync (orders get refunded / cancelled later) and read the first time a store is connected
    // (Shopify only returns the last 60 days of orders unless the app also has read_all_orders)
    refreshDays: Number(env.SHOPIFY_REFRESH_DAYS ?? 14),
    backfillDays: Number(env.SHOPIFY_BACKFILL_DAYS ?? 60),
    minHoursBetweenSyncs: Number(env.SHOPIFY_SYNC_EVERY_HOURS ?? 3),
    batch: Number(env.SHOPIFY_SYNC_BATCH ?? 3),
    // upper bound per sync so one run stays inside the Worker's limits; the rest is picked up by the next runs
    maxOrdersPerSync: Number(env.SHOPIFY_MAX_ORDERS_PER_SYNC ?? 2500),
  },
  s3: {
    bucket: env.S3_BUCKET ?? '',
    endpoint: env.S3_ENDPOINT ?? '',
    region: env.S3_REGION ?? 'auto',
    accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '',
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
  },
} as const;
