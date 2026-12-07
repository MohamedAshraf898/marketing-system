// Makes a VAPID key pair for Web Push (system pop-up notifications). Run once:  npx tsx scripts/vapid-keys.ts
// Then: npx wrangler secret put VAPID_PUBLIC_KEY   and   npx wrangler secret put VAPID_PRIVATE_KEY
// Changing the keys later signs everyone's devices out of pop-ups (they press "Turn on" again).
async function main() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
  console.log(`VAPID_PUBLIC_KEY=${b64u(raw)}\nVAPID_PRIVATE_KEY=${jwk.d}`);
}
void main();
