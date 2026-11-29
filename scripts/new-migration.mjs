// After changing prisma/schema.prisma:  npm run db:new-migration -- <short_name>
// Writes prisma/migrations/<timestamp>_<name>/migration.sql with the SQL that turns the existing migrations into the new schema.
// It needs a Postgres it can create a scratch ("shadow") database on: the local dev database (npm run db:start) by default,
// or SHADOW_DATABASE_URL.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = (process.argv[2] || '').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
if (!name) {
  console.error('Usage: npm run db:new-migration -- <short_name>');
  process.exit(1);
}
const shadow = process.env.SHADOW_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/og_shadow';
const r = spawnSync('npx', ['prisma', 'migrate', 'diff', '--from-migrations', 'prisma/migrations', '--to-schema-datamodel', 'prisma/schema.prisma',
  '--shadow-database-url', shadow, '--script'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  console.error('\nIs the dev database running?  npm run db:start');
  process.exit(r.status ?? 1);
}
if (!/\b(CREATE|ALTER|DROP)\b/.test(r.stdout)) {
  console.log('The schema already matches the migrations - nothing to write.');
  process.exit(0);
}
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const dir = path.join(root, 'prisma', 'migrations', `${stamp}_${name}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'migration.sql'), r.stdout);
console.log(`Wrote ${path.relative(root, dir)}/migration.sql - review it, then run: npm run db:migrate`);
