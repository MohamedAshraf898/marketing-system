// System pop-up notifications on laptops and phones (Web Push), next to the bell and the email copy.
// Standard Web Push: VAPID (RFC 8292) to identify the server + aes128gcm (RFC 8291) to encrypt the message, done with
// WebCrypto only, so it runs the same on Node (tests) and on Cloudflare Workers.
// Turned on by two secrets: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (base64url; `npx tsx scripts/vapid-keys.ts` makes a pair).
import { en } from '../../../client/src/i18n/en';
import { ar } from '../../../client/src/i18n/ar';
import { prisma } from '../db';
import { notificationPath, notificationSentence } from './email';
import { registerChannel } from './registry';
import type { OutboundChannel, OutboundMessage } from './types';

const env = process.env;
export const vapidPublicKey = () => env.VAPID_PUBLIC_KEY?.trim() ?? '';
const vapidPrivateKey = () => env.VAPID_PRIVATE_KEY?.trim() ?? '';
const appUrl = () => (env.APP_URL?.trim() || (env.CLIENT_ORIGIN ?? '').split(',')[0]?.trim() || 'https://system.ogoperation.com').replace(/\/+$/, '');

/** Only the browsers' own push services may be called (the endpoint comes from the browser, so never trust it blindly). */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
export function isPushEndpoint(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

// ── bytes ──
type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();
const utf8 = (t: string): Bytes => new Uint8Array(enc.encode(t));
export const b64u = {
  encode(bytes: Uint8Array): string {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(s: string): Bytes {
    const t = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};
const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const subtle = () => globalThis.crypto.subtle;

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** RFC 8291 aes128gcm body for one subscription (one record). */
export async function encryptPayload(plaintext: Bytes, p256dh: string, auth: string, salt: Bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))): Promise<Bytes> {
  const uaPublic = b64u.decode(p256dh);
  const authSecret = b64u.decode(auth);
  const local = (await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await subtle().exportKey('raw', local.publicKey));
  const uaKey = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(utf8('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);
  const key = await subtle().importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** RFC 8292 VAPID: a short-lived ES256 token for the push service's origin. */
async function vapidHeader(endpoint: string): Promise<string> {
  const pub = b64u.decode(vapidPublicKey());
  const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', d: vapidPrivateKey(), x: b64u.encode(pub.slice(1, 33)), y: b64u.encode(pub.slice(33, 65)), ext: true };
  const key = await subtle().importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o: object) => b64u.encode(utf8(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: appUrl() })}`;
  const sig = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned)));
  return `vapid t=${unsigned}.${b64u.encode(sig)}, k=${vapidPublicKey()}`;
}

type Dict = Record<string, string>;
const appName = (locale: string) => ((locale === 'ar' ? ar : en) as Dict)['app.name'] ?? 'OG System';

/** What the phone / laptop shows: the app name, the bell's sentence, and where a tap goes. */
export function pushPayload(m: OutboundMessage) {
  return {
    title: appName(m.locale),
    body: notificationSentence(m.locale, m.type, m.data),
    url: notificationPath(m.entity ?? '', m.entityId),
    tag: m.entity && m.entityId ? `${m.entity}:${m.entityId}` : undefined,
    dir: m.locale === 'ar' ? 'rtl' : 'ltr',
  };
}

export const pushChannel: OutboundChannel = {
  channel: 'PUSH',
  isConfigured: () => !!vapidPublicKey() && !!vapidPrivateKey(),
  async send(m) {
    const subs = await prisma.pushSubscription.findMany({ where: { userId: m.recipient.id } });
    if (subs.length === 0) return;
    const body = utf8(JSON.stringify(pushPayload(m)));
    await Promise.all(
      subs.map(async (s) => {
        if (!isPushEndpoint(s.endpoint)) return;
        try {
          const res = await fetch(s.endpoint, {
            method: 'POST',
            headers: { Authorization: await vapidHeader(s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
            body: await encryptPayload(body, s.p256dh, s.auth),
          });
          // the browser unsubscribed or the app was removed: forget this device
          if (res.status === 404 || res.status === 410) await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
          else if (!res.ok) console.error('[push] send failed', res.status, (await res.text().catch(() => '')).slice(0, 200));
        } catch (err) {
          console.error('[push] send failed', err);
        }
      }),
    );
  },
};

registerChannel(pushChannel);
