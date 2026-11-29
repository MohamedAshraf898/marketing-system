// Cloudflare Workers entry point.
//   - HTTP: the same Express app as on Node (Workers' node:http server support). The web app's static files are
//     served by Workers Static Assets before this code runs (see wrangler.jsonc); only /api/* reaches Express.
//   - Cron (hourly): contract / invoice / task housekeeping + the Meta sync (a few clients per run).
// Configuration comes from Worker variables and secrets (process.env is populated by the nodejs_compat flag).
//
// - The app is loaded at start-up (that CPU time does not count against a request). Timers some middleware creates
//   while loading are held until the first request (workerPrelude.ts), because Workers forbid them at start-up.
// - Every request and cron run gets its own database connection (withRequestPrisma): Workers cannot share a
//   socket between requests. The connection goes to Hyperdrive, which keeps the real ones to Supabase warm.
import { startDeferredTimers } from './workerPrelude';
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from './app';
import { config } from './config';
import { withRequestPrisma } from './db';
import { runMaintenance } from './services/maintenance';

const PORT = 8787;
createApp().listen(PORT);
const http = httpServerHandler({ port: PORT });

type Ctx = { waitUntil(p: Promise<unknown>): void };
type Env = { HYPERDRIVE?: { connectionString: string } };

/** Use Hyperdrive when it is bound (see wrangler.jsonc); otherwise DATABASE_URL. */
const useBindings = (env: Env) => {
  if (env.HYPERDRIVE?.connectionString) (config as { databaseUrl: string }).databaseUrl = env.HYPERDRIVE.connectionString;
};
const handle = http.fetch as (r: Request, e: unknown, c: Ctx) => Promise<Response>;

export default {
  async fetch(request: Request, env: Env, ctx: Ctx) {
    startDeferredTimers();
    useBindings(env);
    // Express reads the client address from X-Forwarded-For (TRUST_PROXY=1); Cloudflare sends it as CF-Connecting-IP.
    const headers = new Headers(request.headers);
    const ip = headers.get('cf-connecting-ip');
    if (ip) headers.set('x-forwarded-for', ip);
    const { result, close } = await withRequestPrisma(() => handle(new Request(request, { headers }), env, ctx));
    ctx.waitUntil(close());
    return result;
  },
  async scheduled(_event: unknown, env: Env, ctx: Ctx) {
    startDeferredTimers();
    useBindings(env);
    ctx.waitUntil(
      withRequestPrisma(async () => {
        const r = await runMaintenance();
        console.log('[cron] maintenance', JSON.stringify(r));
      }).then(({ close }) => close()),
    );
  },
};
