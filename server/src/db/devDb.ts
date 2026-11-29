// A local PostgreSQL 17 for development, so nothing has to be installed by hand.
//   npm run db:start           -> starts it on 127.0.0.1:5433 and keeps running (npm run dev does this for you)
//   tsx src/db/devDb.ts run -- <command...>  -> starts it, runs the command, stops it again (used by npm run setup)
// Data is kept in ./.pgdata at the repository root. When DATABASE_URL points anywhere else (Supabase, your own server),
// this does nothing and just runs the command.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { config } from '../config';

const DEV_PORT = 5433;
const ROOT = path.resolve(__dirname, '../../..');
const DATA_DIR = path.join(ROOT, '.pgdata');

const isLocalDevUrl = () => {
  try {
    const u = new URL(config.databaseUrl);
    return ['127.0.0.1', 'localhost'].includes(u.hostname) && Number(u.port) === DEV_PORT;
  } catch {
    return false;
  }
};

const portInUse = () =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(DEV_PORT, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });

/** Starts the dev database when needed. Returns a stop function (a no-op when it was already running or is not ours). */
export async function ensureDevDb(): Promise<() => Promise<void>> {
  if (!isLocalDevUrl() || (await portInUse())) return async () => {};
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const fresh = !fs.existsSync(path.join(DATA_DIR, 'PG_VERSION'));
  const pg = new EmbeddedPostgres({ databaseDir: DATA_DIR, port: DEV_PORT, user: 'postgres', password: 'postgres', persistent: true, onLog: () => {} });
  if (fresh) await pg.initialise();
  await pg.start();
  console.log(`Local PostgreSQL running on 127.0.0.1:${DEV_PORT} (data in .pgdata)`);
  return () => pg.stop();
}

async function main() {
  const args = process.argv.slice(2);
  const stop = await ensureDevDb();
  if (args[0] === 'run') {
    const cmd = args.slice(args[1] === '--' ? 2 : 1);
    const r = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', cwd: ROOT, shell: process.platform === 'win32' });
    await stop();
    process.exit(r.status ?? 1);
  }
  if (!isLocalDevUrl()) {
    console.log('DATABASE_URL is not the local dev database - nothing to start.');
    return;
  }
  const shutdown = async () => { await stop(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  setInterval(() => {}, 1 << 30); // stay alive until stopped
}

if (require.main === module) void main();
