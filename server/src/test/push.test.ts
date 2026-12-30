import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db';
import { b64u, encryptPayload, isPushEndpoint } from '../integrations/webPush';
import { buildWorld, loginAs, type Agent, type World } from './helpers';

let w: World;
let admin: Agent;
let teamA: Agent;

const subtle = globalThis.crypto.subtle;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1';

/** A browser's side of a subscription: its ECDH key pair + auth secret (what PushManager.subscribe makes). */
async function fakeBrowser() {
  const pair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const auth = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return { pair, p256dh: b64u.encode(pub), auth: b64u.encode(auth), pub, authBytes: auth };
}

/** RFC 8291 decryption, as the browser does it. */
async function decrypt(body: Uint8Array<ArrayBuffer>, ua: Awaited<ReturnType<typeof fakeBrowser>>): Promise<string> {
  const salt = new Uint8Array(body.slice(0, 16));
  const idlen = body[20];
  const asPublic = new Uint8Array(body.slice(21, 21 + idlen));
  const cipher = new Uint8Array(body.slice(21 + idlen));
  const asKey = await subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.pair.privateKey, 256));
  type Bytes = Uint8Array<ArrayBuffer>;
  const hk = async (s: Bytes, ikm: Bytes, info: Bytes, n: number) =>
    new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const te = new TextEncoder();
  const u = (x: Uint8Array): Bytes => new Uint8Array(x);
  const ikm = await hk(u(ua.authBytes), ecdh, new Uint8Array([...te.encode('WebPush: info\0'), ...ua.pub, ...asPublic]), 32);
  const cek = await hk(salt, ikm, u(te.encode('Content-Encoding: aes128gcm\0')), 16);
  const nonce = await hk(salt, ikm, u(te.encode('Content-Encoding: nonce\0')), 12);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), cipher));
  expect(plain[plain.length - 1]).toBe(2); // last-record delimiter
  return new TextDecoder().decode(plain.slice(0, -1));
}

async function vapidPair() {
  const pair = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = await subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: b64u.encode(new Uint8Array(await subtle.exportKey('raw', pair.publicKey))), privateKey: jwk.d!, verifyKey: pair.publicKey };
}

beforeAll(async () => {
  w = await buildWorld();
  [admin, teamA] = await Promise.all(['admin@t.test', 'teama@t.test'].map((e) => loginAs(e)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
});

describe('system pop-up notifications (Web Push)', () => {
  it('encrypts so that only the subscribed browser can read it', async () => {
    const ua = await fakeBrowser();
    const body = await encryptPayload(new Uint8Array(new TextEncoder().encode('{"body":"مرحبا"}')), ua.p256dh, ua.auth);
    expect(await decrypt(body, ua)).toBe('{"body":"مرحبا"}');
  });

  it('only real push services are accepted as endpoints', () => {
    expect(isPushEndpoint(ENDPOINT)).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.test/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:8443/x', 'not a url']) expect(isPushEndpoint(bad)).toBe(false);
  });

  it('a device registers for its signed-in user; the key is hidden until push is set up', async () => {
    expect((await teamA.get('/api/notifications/push/key')).body).toEqual({ publicKey: null });
    const ua = await fakeBrowser();
    expect((await teamA.post('/api/notifications/push/subscribe').send({ endpoint: 'https://evil.test/x', keys: { p256dh: ua.p256dh, auth: ua.auth } })).status).toBe(400);
    expect((await teamA.post('/api/notifications/push/subscribe').send({ endpoint: ENDPOINT, keys: { p256dh: ua.p256dh, auth: ua.auth } })).status).toBe(201);
    // the same browser signing in as someone else moves to them
    expect((await admin.post('/api/notifications/push/subscribe').send({ endpoint: ENDPOINT, keys: { p256dh: ua.p256dh, auth: ua.auth } })).status).toBe(201);
    expect(await prisma.pushSubscription.findMany({ where: { endpoint: ENDPOINT } })).toMatchObject([{ userId: w.admin.id }]);
    // only its owner can remove it
    await teamA.post('/api/notifications/push/unsubscribe').send({ endpoint: ENDPOINT });
    expect(await prisma.pushSubscription.count({ where: { endpoint: ENDPOINT } })).toBe(1);
    await admin.post('/api/notifications/push/unsubscribe').send({ endpoint: ENDPOINT });
    expect(await prisma.pushSubscription.count({ where: { endpoint: ENDPOINT } })).toBe(0);
  });

  it('every notification pops up on the person\'s devices, signed with VAPID; a gone device is forgotten', async () => {
    const v = await vapidPair();
    process.env.VAPID_PUBLIC_KEY = v.publicKey;
    process.env.VAPID_PRIVATE_KEY = v.privateKey;
    expect((await teamA.get('/api/notifications/push/key')).body).toEqual({ publicKey: v.publicKey });

    const ua = await fakeBrowser();
    await teamA.post('/api/notifications/push/subscribe').send({ endpoint: ENDPOINT, keys: { p256dh: ua.p256dh, auth: ua.auth } });
    const sent: { url: string; init: RequestInit }[] = [];
    let status = 201;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { sent.push({ url, init }); return new Response('', { status }); }));

    // admin assigns teamA a task -> teamA's phone pops up
    await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Pop me', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: '2099-12-31' });
    const push = sent.filter((s) => s.url === ENDPOINT);
    expect(push).toHaveLength(1);
    const headers = push[0].init.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    // the VAPID token is a valid ES256 signature by our key, for the push service's origin
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization)!;
    expect(k).toBe(v.publicKey);
    const [h, p, sig] = token.split('.');
    expect(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.verifyKey, b64u.decode(sig), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    expect(JSON.parse(new TextDecoder().decode(b64u.decode(p)))).toMatchObject({ aud: 'https://fcm.googleapis.com' });
    const payload = JSON.parse(await decrypt(new Uint8Array(push[0].init.body as Uint8Array), ua));
    expect(payload).toMatchObject({ title: expect.any(String), url: expect.stringContaining('/tasks?open=') });
    expect(payload.body).toContain('Pop me');

    // the push service says the device is gone (app removed / permission revoked)
    status = 410;
    await admin.post('/api/tasks').send({ dueTime: '18:00', reviewerId: w.admin.id, title: 'Pop again', projectId: w.projA.id, assigneeIds: [w.teamA.id], dueDate: '2099-12-31' });
    expect(await prisma.pushSubscription.count({ where: { endpoint: ENDPOINT } })).toBe(0);
  });
});
