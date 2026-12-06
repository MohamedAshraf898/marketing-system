// Nomod (nomod.com) payment links for the service menu's 50% + 50% payments.
//
// API (https://nomod.com/docs/api-reference):
//   POST https://api.nomod.com/v1/links          create a hosted payment link   (header X-API-KEY)
//   GET  https://api.nomod.com/v1/charges?link_id  charges made through a link (status "paid" once captured)
// Webhooks (https://nomod.com/docs/webhooks): Standard Webhooks / Svix signing
//   headers svix-id, svix-timestamp, svix-signature ("v1,<base64>" values, space separated)
//   signature = base64(HMAC-SHA256(base64decode(secret without "whsec_"), `${id}.${timestamp}.${rawBody}`))
//   payload { event_id, object_id, type: "charge.completed" | ..., data: { id, status, total, link: { id } ... } }
//
// Only fetch + Web Crypto are used, so this runs on Node and on Cloudflare Workers.
// Configuration is read on every call (Worker variables arrive through process.env):
//   NOMOD_API_KEY         enables online payment (without it, payment is by bank transfer + manual confirmation)
//   NOMOD_WEBHOOK_SECRET  the webhook's "Signing secret" (whsec_...); without it the webhook endpoint refuses every call
//   NOMOD_API_URL         optional, defaults to https://api.nomod.com

const env = () => process.env;
export const nomodEnabled = () => !!env().NOMOD_API_KEY?.trim();
const baseUrl = () => (env().NOMOD_API_URL?.trim() || 'https://api.nomod.com').replace(/\/+$/, '');

export class NomodError extends Error {}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const key = env().NOMOD_API_KEY?.trim();
  if (!key) throw new NomodError('Nomod is not configured');
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: { 'X-API-KEY': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new NomodError(`Nomod request failed: ${(err as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw new NomodError(`Nomod ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new NomodError('Nomod returned an unreadable response');
  }
}

export interface NomodLink { id: string; url: string }

/** A single-use hosted payment link for exactly `amount` AED (no tip, no service fee on top). */
export async function createPaymentLink(input: { title: string; itemName: string; amount: number; note?: string; successUrl: string; failureUrl: string }): Promise<NomodLink> {
  const r = await call<{ id?: string; url?: string }>('POST', '/v1/links', {
    currency: 'AED',
    title: input.title.slice(0, 50),
    items: [{ name: input.itemName.slice(0, 100), amount: input.amount.toFixed(2), quantity: 1 }],
    ...(input.note ? { note: input.note.slice(0, 280) } : {}),
    success_url: input.successUrl,
    failure_url: input.failureUrl,
    allow_tip: false,
    allow_service_fee: false,
    payment_expiry_limit: 1,
  });
  if (!r.id || !r.url) throw new NomodError('Nomod did not return a link');
  return { id: r.id, url: r.url };
}

const PAID = new Set(['paid', 'captured', 'completed', 'settled']);
export const isPaidStatus = (s: unknown) => typeof s === 'string' && PAID.has(s.toLowerCase());

/** The id of a paid charge made through the link, or null while it is unpaid. */
export async function paidChargeForLink(linkId: string): Promise<string | null> {
  const r = await call<{ results?: Array<{ id?: string; status?: string }> }>('GET', `/v1/charges?link_id=${encodeURIComponent(linkId)}&page_size=20`);
  const hit = (r.results ?? []).find((c) => isPaidStatus(c.status));
  return hit ? (hit.id ?? linkId) : null;
}

// ───────────────────────── webhook signature ─────────────────────────

const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Signs like Nomod / Svix do (exported for tests). */
export async function signWebhook(secret: string, id: string, timestamp: string, rawBody: string): Promise<string> {
  const keyBytes = b64ToBytes(secret.startsWith('whsec_') ? secret.slice(6) : secret);
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`));
  return bytesToB64(sig);
}

const TOLERANCE_SECONDS = 5 * 60;

/** true when the headers carry a valid, fresh signature of exactly this raw body. */
export async function verifyWebhook(headers: { id?: string; timestamp?: string; signature?: string }, rawBody: string, now = Date.now()): Promise<boolean> {
  const secret = env().NOMOD_WEBHOOK_SECRET?.trim();
  if (!secret || !headers.id || !headers.timestamp || !headers.signature) return false;
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > TOLERANCE_SECONDS) return false;
  let expected: string;
  try {
    expected = await signWebhook(secret, headers.id, headers.timestamp, rawBody);
  } catch {
    return false;
  }
  return headers.signature
    .split(' ')
    .map((v) => v.trim())
    .filter((v) => v.startsWith('v1,'))
    .some((v) => safeEqual(v.slice(3), expected));
}
