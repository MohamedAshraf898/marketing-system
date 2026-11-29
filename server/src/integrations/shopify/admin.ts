import { config } from '../../config';

/** Error from Shopify (the message is safe to show to staff; tokens and secrets never appear in it). */
export class ShopifyApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'ShopifyApiError';
  }
  /** Wrong / revoked credentials or missing access: syncing again will not help until someone fixes the connection. */
  get isAuth() {
    return this.status === 401 || this.status === 403 || this.code === 'ACCESS_DENIED' || this.code === 'AUTH';
  }
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...a) => fetch(...a);
/** Tests replace the network with a fake Shopify. */
export const setShopifyFetch = (f: Fetch | null) => void (fetchImpl = f ?? ((...a) => fetch(...a)));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * "Brand", "brand.myshopify.com", "https://brand.myshopify.com/admin" -> "brand.myshopify.com".
 * Only *.myshopify.com hosts are accepted, so the server never calls an address someone typed in.
 */
export function normalizeShopDomain(input: string): string | null {
  let v = input.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0] ?? '';
  if (!v.includes('.')) v = `${v}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/.test(v) ? v : null;
}

async function call(url: string, init: RequestInit): Promise<{ status: number; body: any }> {
  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch {
    throw new ShopifyApiError('Could not reach Shopify. Try again later.', 0);
  }
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

/** Client credentials grant: an app the store owner created in the Dev Dashboard -> a token valid for ~24 hours. */
export async function clientCredentialsToken(shop: string, clientId: string, clientSecret: string): Promise<{ token: string; scopes: string; expiresAt: Date }> {
  const { status, body } = await call(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
  });
  if (status >= 400 || !body?.access_token) {
    const reason = String(body?.error_description ?? body?.error ?? body?.errors ?? `HTTP ${status}`);
    throw new ShopifyApiError(`Shopify did not accept the app's Client ID / secret (${reason}). Check that the app is installed on this store.`, status >= 400 ? status : 401, 'AUTH');
  }
  const seconds = Number(body.expires_in) > 0 ? Number(body.expires_in) : 86_400;
  return { token: String(body.access_token), scopes: String(body.scope ?? ''), expiresAt: new Date(Date.now() + seconds * 1000) };
}

/** One Admin GraphQL request. Waits and retries when Shopify says the request budget is used up. */
export async function adminGraphql<T = any>(shop: string, token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const { status, body } = await call(`https://${shop}/admin/api/${config.shopify.apiVersion}/graphql.json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-shopify-access-token': token },
      body: JSON.stringify({ query, variables }),
    });
    const throttled = status === 429 || (Array.isArray(body?.errors) && body.errors.some((e: any) => e?.extensions?.code === 'THROTTLED'));
    if (throttled && attempt < 5) {
      await sleep(1000 * attempt);
      continue;
    }
    if (status === 401 || status === 403) throw new ShopifyApiError('Shopify refused the access token. Reconnect the store.', status, 'AUTH');
    if (status === 404) throw new ShopifyApiError('Shopify store not found. Check the store address.', 404);
    if (status >= 400 || body?.errors) {
      const first = Array.isArray(body?.errors) ? body.errors[0] : null;
      const code = first?.extensions?.code as string | undefined;
      const msg = first?.message ?? (typeof body?.errors === 'string' ? body.errors : `Shopify returned HTTP ${status}`);
      throw new ShopifyApiError(code === 'ACCESS_DENIED' ? `Missing access: ${msg}. Give the app the read_orders scope.` : String(msg), status >= 400 ? status : 400, code);
    }
    // stay well inside the cost budget: pause when it runs low
    const left = Number(body?.extensions?.cost?.throttleStatus?.currentlyAvailable);
    if (Number.isFinite(left) && left < 300) await sleep(1500);
    return body.data as T;
  }
}
