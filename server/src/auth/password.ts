import bcrypt from 'bcryptjs';
import { config } from '../config';

// Passwords are hashed with PBKDF2-SHA256 through WebCrypto: native code on both Node and Cloudflare Workers, so a
// login stays within the Workers CPU budget (bcrypt in plain JavaScript took ~0.5 s of CPU there).
// Format: pbkdf2-sha256$<iterations>$<salt base64>$<hash base64>. Older bcrypt hashes ($2a$/$2b$) still verify and
// are upgraded on the next successful login (see needsRehash).
const ITERATIONS = config.isTest ? 1_000 : 100_000;
const PREFIX = 'pbkdf2-sha256';

const b64 = (buf: Uint8Array) => Buffer.from(buf).toString('base64');

async function derive(plain: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(plain), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return [PREFIX, ITERATIONS, b64(salt), b64(await derive(plain, salt, ITERATIONS))].join('$');
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (hash.startsWith('$2')) return bcrypt.compare(plain, hash);
  const [prefix, iter, saltB64, hashB64] = hash.split('$');
  const iterations = Number(iter);
  if (prefix !== PREFIX || !Number.isInteger(iterations) || iterations < 1 || !saltB64 || !hashB64) return false;
  const expected = new Uint8Array(Buffer.from(hashB64, 'base64'));
  const actual = await derive(plain, new Uint8Array(Buffer.from(saltB64, 'base64')), iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

/** True for hashes in an older format or with fewer iterations than today: re-hash them after a successful login. */
export const needsRehash = (hash: string): boolean => !hash.startsWith([PREFIX, ITERATIONS, ''].join('$'));

// Used to keep login timing similar whether or not the email exists (same cost as a real check).
export const DUMMY_HASH = [PREFIX, ITERATIONS, 'AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='].join('$');

/** At least 8 chars with a letter and a digit. Returns an error code (for translation) or null. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'password_too_short';
  if (pw.length > 128) return 'too_long';
  if (!/[A-Za-z؀-ۿ]/.test(pw) || !/\d/.test(pw)) return 'password_weak';
  return null;
}
