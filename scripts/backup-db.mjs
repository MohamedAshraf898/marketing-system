// Dumps the PostgreSQL database into ./backups/<timestamp>.sql with pg_dump (install the PostgreSQL client tools first).
// Usage: npm run db:backup        (uses DIRECT_URL, else DATABASE_URL, from the environment or .env)
// Supabase also keeps daily backups for you: Project > Database > Backups.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fromEnvFile = (key) => {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return undefined;
  return fs.readFileSync(file, 'utf8').match(new RegExp(`^${key}\\s*=\\s*"?([^"\\n]+)"?`, 'm'))?.[1];
};
const url = process.env.DIRECT_URL || fromEnvFile('DIRECT_URL') || process.env.DATABASE_URL || fromEnvFile('DATABASE_URL')
  || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';

const dir = path.join(root, 'backups');
fs.mkdirSync(dir, { recursive: true });
const out = path.join(dir, `og-system-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`);
const r = spawnSync('pg_dump', ['--no-owner', '--no-privileges', '--schema=public', '--file', out, url], { stdio: 'inherit' });
if (r.error) {
  console.error('pg_dump was not found. Install the PostgreSQL client tools (macOS: brew install libpq) and try again.');
  process.exit(1);
}
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`Backup written to ${path.relative(root, out)}`);
if ((process.env.STORAGE_DRIVER || fromEnvFile('STORAGE_DRIVER') || 'local').toLowerCase() === 's3') {
  console.log('Uploaded files live in your storage bucket (Supabase Storage) - back that up with its own tools.');
}
