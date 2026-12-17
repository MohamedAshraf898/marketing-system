// Emergency password reset when no administrator can sign in.
//
//   npm run password-sql -w server -- omar@og.com
//
// Asks for the new password twice (nothing is shown while you type), then prints SQL to paste into the Supabase SQL
// editor. The password itself is never printed, stored or sent anywhere: only its hash appears in the SQL. Running the
// SQL also signs that person out everywhere. Afterwards, sign in and change the password from Settings if you like.
import { hashPassword, passwordProblem } from '../src/auth/password';

// Typed passwords are never echoed: in a terminal the keys are read one by one with echo off; piped input (tests) is
// read line by line and never written back out.
let piped: string[] | null = null;
async function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  if (!process.stdin.isTTY) {
    if (!piped) {
      let all = '';
      for await (const chunk of process.stdin) all += chunk;
      piped = all.split(/\r?\n/);
    }
    process.stdout.write('\n');
    return piped.shift() ?? '';
  }
  return new Promise((resolve) => {
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (key: string) => {
      for (const ch of key) {
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

const sq = (s: string) => `'${s.replace(/'/g, "''")}'`;

(async () => {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) {
    console.error('Usage: npm run password-sql -w server -- someone@example.com');
    process.exit(1);
  }
  const pw = await askHidden(`New password for ${email}: `);
  const problem = passwordProblem(pw);
  if (problem) {
    console.error('Too weak: at least 8 characters, with a letter and a number.');
    process.exit(1);
  }
  if ((await askHidden('Type it again: ')) !== pw) {
    console.error('The two passwords are different. Nothing was made.');
    process.exit(1);
  }
  const hash = await hashPassword(pw);
  console.log('\n-- Paste everything below into Supabase > SQL editor and press Run.');
  console.log('-- It should report 1 account updated. If it says 0, the email is wrong.\n');
  console.log(`BEGIN;
UPDATE "User" SET "passwordHash" = ${sq(hash)}, "updatedAt" = now() WHERE lower(email) = ${sq(email)} AND status = 'ACTIVE';
DELETE FROM "Session" WHERE "userId" = (SELECT id FROM "User" WHERE lower(email) = ${sq(email)});
INSERT INTO "AuditLog" (id, action, entity, "entityId", metadata, "createdAt")
  SELECT 'pw' || replace(gen_random_uuid()::text, '-', ''), 'PASSWORD_CHANGED', 'user', id, '{"via":"password-sql"}', now() FROM "User" WHERE lower(email) = ${sq(email)};
COMMIT;
SELECT name, email, role FROM "User" WHERE lower(email) = ${sq(email)};`);
  process.exit(0);
})();
