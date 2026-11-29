import bcrypt from 'bcryptjs';
import { config } from '../config';

// bcrypt cost 12 in production; cheap in tests so the suite stays fast.
const COST = config.isTest ? 4 : 12;

export const hashPassword = (plain: string): Promise<string> => bcrypt.hash(plain, COST);
export const verifyPassword = (plain: string, hash: string): Promise<boolean> => bcrypt.compare(plain, hash);

// Used to keep login timing similar whether or not the email exists. Precomputed (cost 12, random input) so starting
// the server does not spend CPU on it - Cloudflare Workers limit start-up CPU time.
export const DUMMY_HASH = config.isTest ? bcrypt.hashSync('not-a-real-password', COST) : '$2a$12$cFbMh5YDieQ4sEYjFj/TzOFFS32Fa3C8ADNK5cxDgV9axYAqP07mG';

/** At least 8 chars with a letter and a digit. Returns an error code (for translation) or null. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'password_too_short';
  if (pw.length > 128) return 'too_long';
  if (!/[A-Za-z؀-ۿ]/.test(pw) || !/\d/.test(pw)) return 'password_weak';
  return null;
}
