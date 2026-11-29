// Applies database migrations (npm run db:deploy). Run with: tsx src/db/migrateCli.ts
// Retries for a short while when the database is still starting (npm run dev starts it in parallel).
import { applyMigrations } from './applyMigrations';

const RETRYABLE = new Set(['ECONNREFUSED', 'ECONNRESET', '57P03']); // 57P03: "the database system is starting up"

async function main() {
  for (let attempt = 1; ; attempt++) {
    try {
      const applied = await applyMigrations();
      console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
      return;
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (!RETRYABLE.has(code) || attempt >= 30) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
