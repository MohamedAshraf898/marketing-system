import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { ROOT, config } from '../config';

/**
 * Applies prisma/migrations/*\/migration.sql with plain SQL over `pg`.
 *
 * Use the DIRECT (non-pooled) connection string for migrations: `DIRECT_URL` if set, otherwise `DATABASE_URL`.
 * Idempotent: the `_og_migrations` table records which migration folders already ran, and each folder runs
 * inside one transaction, so a failed migration leaves nothing half-applied.
 */
export async function applyMigrations(url: string = config.directUrl): Promise<string[]> {
  const dir = path.join(ROOT, 'prisma', 'migrations');
  const folders = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const client = new Client({ connectionString: url });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query(
      'CREATE TABLE IF NOT EXISTS "_og_migrations" ("name" TEXT NOT NULL PRIMARY KEY, "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)',
    );
    const already = new Set((await client.query<{ name: string }>('SELECT "name" FROM "_og_migrations"')).rows.map((r) => r.name));
    for (const f of folders) {
      if (already.has(f)) continue;
      const sql = fs.readFileSync(path.join(dir, f, 'migration.sql'), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO "_og_migrations" ("name") VALUES ($1)', [f]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${f} failed: ${(err as Error).message}`);
      }
      applied.push(f);
    }
  } finally {
    await client.end();
  }
  return applied;
}
