import { config } from '../../config';

/** Error returned by the Meta Graph API (message is safe to show to an administrator; the token never is). */
export class MetaApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: number, readonly subcode?: number) {
    super(message);
    this.name = 'MetaApiError';
  }
  /** Token expired / revoked / missing permission: syncing again will not help until someone reconnects. */
  get isAuth() {
    return this.code === 190 || this.code === 102 || this.code === 10 || (this.code !== undefined && this.code >= 200 && this.code < 300);
  }
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...a) => fetch(...a);
/** Tests replace the network with a fake Graph API. */
export const setGraphFetch = (f: Fetch | null) => void (fetchImpl = f ?? ((...a) => fetch(...a)));

export type Params = Record<string, string | number | boolean | undefined>;

const base = () => `https://graph.facebook.com/${config.meta.graphVersion}`;

export async function graphGet<T = any>(path: string, token: string, params: Params = {}): Promise<T> {
  const url = path.startsWith('https://') ? new URL(path) : new URL(`${base()}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  if (!url.searchParams.has('access_token')) url.searchParams.set('access_token', token);
  let res: Response;
  try {
    res = await fetchImpl(url.toString(), { headers: { accept: 'application/json' } });
  } catch {
    throw new MetaApiError('Could not reach Meta. Try again later.', 0);
  }
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || body?.error) {
    const e = body?.error ?? {};
    throw new MetaApiError(String(e.message ?? `Meta returned HTTP ${res.status}`).replace(/access_token=[^&\s]+/g, 'access_token=***'), res.status, e.code, e.error_subcode);
  }
  return body as T;
}

/** POST with a JSON body (custom audiences). Same errors as graphGet. */
export async function graphPost<T = any>(path: string, token: string, body: Record<string, unknown>): Promise<T> {
  const url = new URL(`${base()}/${path.replace(/^\//, '')}`);
  url.searchParams.set('access_token', token);
  let res: Response;
  try {
    res = await fetchImpl(url.toString(), { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new MetaApiError('Could not reach Meta. Try again later.', 0);
  }
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || json?.error) {
    const e = json?.error ?? {};
    throw new MetaApiError(String(e.error_user_msg ?? e.message ?? `Meta returned HTTP ${res.status}`).replace(/access_token=[^&\s]+/g, 'access_token=***'), res.status, e.code, e.error_subcode);
  }
  return json as T;
}

/** Follows `paging.next` until the end (or `max` items). */
export async function graphAll<T = any>(path: string, token: string, params: Params = {}, max = 2000): Promise<T[]> {
  const out: T[] = [];
  let page = await graphGet<{ data?: T[]; paging?: { next?: string } }>(path, token, params);
  for (;;) {
    out.push(...(page.data ?? []));
    if (out.length >= max || !page.paging?.next) break;
    page = await graphGet(page.paging.next, token);
  }
  return out.slice(0, max);
}
