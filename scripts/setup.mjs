// One-command first-time setup:  npm run setup
//  1. creates .env from .env.example (with a random SESSION_SECRET)
//  2. starts the local PostgreSQL (server/src/db/devDb.ts), applies the migrations and loads demo data
//     (when DATABASE_URL points at Supabase or another server, it uses that instead)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nCommand failed: ${cmd} ${args.join(' ')}`);
    process.exit(r.status ?? 1);
  }
};

const envPath = path.join(root, '.env');
if (!fs.existsSync(envPath)) {
  const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(envPath, example.replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${secret}`));
  console.log('Created .env with a fresh random SESSION_SECRET');
} else {
  console.log('.env already exists - keeping it');
}

const steps = process.argv.includes('--no-seed') ? 'npm run migrate' : 'npm run migrate && npm run seed';
console.log('\n> Database: migrations' + (process.argv.includes('--no-seed') ? '' : ' + demo data'));
run('npx', ['tsx', 'src/db/devDb.ts', 'run', '--', 'sh', '-c', `cd server && ${steps}`], path.join(root, 'server'));

console.log('\nAll set. Start the app with:  npm run dev');
console.log('Open http://localhost:5173  (see the README for the demo logins)');
