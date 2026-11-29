declare module 'cloudflare:node' {
  import type { Server } from 'node:http';
  export function httpServerHandler(opts: { port: number } | Server): { fetch(request: Request, env?: unknown, ctx?: unknown): Promise<Response> };
}
