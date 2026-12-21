// Supabase exposes every table in "public" through its Data API to anyone holding the public (anon) key,
// unless the table has row-level security and no grants for "anon" / "authenticated".
// The app connects as the tables' owner, so RLS without policies never gets in its way.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { prisma } from '../db';
import { ROOT } from '../config';

const LOCKDOWN = '20261221200000_rls_all_tables';

describe('Supabase Data API lockdown', () => {
  it('every table in public has row-level security (a new table needs ALTER TABLE ... ENABLE ROW LEVEL SECURITY in its migration)', async () => {
    const open = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT c.relname::text AS relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1`;
    expect(open.map((r) => r.relname)).toEqual([]);
  });

  it('the lockdown migration removes the anon / authenticated grants Supabase gives new tables', async () => {
    for (const role of ['anon', 'authenticated']) {
      await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`);
      await prisma.$executeRawUnsafe(`GRANT ALL ON TABLE public."TeamMessage", public."Lead" TO ${role}`);
      await prisma.$executeRawUnsafe(`GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
    }
    const sql = fs.readFileSync(path.join(ROOT, 'prisma', 'migrations', LOCKDOWN, 'migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(sql);
    const granted = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S')
        AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('authenticated', c.oid, 'SELECT')
             OR has_table_privilege('anon', c.oid, 'INSERT') OR has_table_privilege('authenticated', c.oid, 'UPDATE'))`;
    expect(Number(granted[0].n)).toBe(0);
  });
});
