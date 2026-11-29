// Cloudflare Workers entry point.
//   - HTTP: the same Express app as on Node (Workers' node:http server support). The web app's static files are
//     served by Workers Static Assets before this code runs (see wrangler.jsonc); only /api/* reaches Express.
//   - Cron (hourly): contract / invoice / task housekeeping + the Meta sync (a few clients per run).
// Configuration comes from Worker variables and secrets (process.env is populated by the nodejs_compat flag).
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from './app';
import { runMaintenance } from './services/maintenance';

const PORT = 8787;
createApp().listen(PORT);

const http = httpServerHandler({ port: PORT });

export default {
  fetch: http.fetch,
  async scheduled(_event: unknown, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(
      runMaintenance().then((r) => console.log('[cron] maintenance', JSON.stringify(r))),
    );
  },
};
