# Deploy OG System on Supabase + Cloudflare

Each service does one job:

| Piece | Runs on | What it holds |
| --- | --- | --- |
| Database | **Supabase** Postgres | every record |
| Uploaded files | **Supabase** Storage (S3-compatible) | deliverables, attachments, logos |
| Web app + API | **Cloudflare Workers** (static assets + the Express API) | nothing; it holds no data |
| Hourly jobs | **Cloudflare** Cron Trigger (`17 * * * *`) | housekeeping, reminders, the Meta sync |
| Database connections | **Cloudflare Hyperdrive** (free) | keeps warm connections to Supabase near the Worker |

Both free plans work: a Supabase Free project and Cloudflare **Workers Free**. Supabase Pro adds daily backups; Workers Paid ($5/month) adds headroom (see *Free plan limits* below).

Everything below runs from your computer, in the project folder.

---

## 1. Supabase: database

1. Go to supabase.com → **New project**. Pick a region close to your team and save the database password.
2. Open **Project settings → Database → Connection string** and copy two strings:
   - **Transaction pooler** (port **6543**): this is `DATABASE_URL`, used by the app.
   - **Session pooler** (port **5432**): this is `DIRECT_URL`, used only to create the tables.
   Replace `[YOUR-PASSWORD]` in both.
3. Create the tables and the first admin from your computer:

```bash
export DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres"
```

```bash
export DIRECT_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
```

```bash
npm run db:deploy
```

```bash
SEED_ADMIN_EMAIL="you@yourcompany.com" SEED_ADMIN_PASSWORD="a-long-strong-password" npm run seed:admin
```

If you create a table from the Supabase SQL editor or an API tool instead, it belongs to `postgres` and the app is refused
(`permission denied for table …`). Give it to the app's role straight away, as every other table is:

```sql
ALTER TABLE public."NewTable" OWNER TO famolya_app;
```

Do **not** run `npm run seed` against Supabase. It loads demo data.

## 2. Supabase: file storage

1. **Storage → New bucket** → name it `famolya-files` and keep it **private**. Files are only ever downloaded through the app, after a permission check.
2. **Project settings → Storage → S3 access keys → New access key**. Copy the access key ID and the secret.
3. Note the **S3 endpoint** shown on that page (`https://<ref>.storage.supabase.co/storage/v1/s3`) and your project **region** (for example `eu-central-1`).

## 3. Cloudflare: the app

```bash
npx wrangler login
```

Add the secrets (each command asks for the value):

```bash
cd server && npx wrangler secret put DATABASE_URL
```

```bash
cd server && npx wrangler secret put SESSION_SECRET
```

```bash
cd server && npx wrangler secret put META_TOKEN_KEY
```

```bash
cd server && npx wrangler secret put S3_ENDPOINT
```

```bash
cd server && npx wrangler secret put S3_REGION
```

```bash
cd server && npx wrangler secret put S3_BUCKET
```

```bash
cd server && npx wrangler secret put S3_ACCESS_KEY_ID
```

```bash
cd server && npx wrangler secret put S3_SECRET_ACCESS_KEY
```

- `SESSION_SECRET` and `META_TOKEN_KEY`: two different random strings. Make each with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Keep `META_TOKEN_KEY` fixed: changing it means pasting the Meta token again.
- `DATABASE_URL`: the **Transaction pooler** string (port 6543).

Create the Hyperdrive connection (use the **Session pooler** string, port 5432) and put the id it prints into `hyperdrive` in [server/wrangler.jsonc](server/wrangler.jsonc):

```bash
cd server && npx wrangler hyperdrive create famolya-db --caching-disabled --connection-string="<Session pooler string>"
```

Keep `--caching-disabled`: with caching on, a page could show data from before your last change.

Then build and deploy:

```bash
npm run deploy
```

Wrangler prints the address, for example `https://famolya.<your-subdomain>.workers.dev`. Open it and sign in with the admin from step 1.

**Custom domain (optional):** Cloudflare dashboard → Workers & Pages → famolya → Settings → Domains & Routes → Add → Custom domain (e.g. `app.youragency.com`). Then set `CLIENT_ORIGIN` to that address, under `vars` in `server/wrangler.jsonc` or as a secret, and deploy again.

Non-secret settings (currency, upload limit and so on) live under `vars` in [server/wrangler.jsonc](server/wrangler.jsonc).

## 4. Meta (Facebook + Instagram) automation

The connection is made once, inside the app:

1. Sign in as admin → **Meta (FB & IG) → Setup**.
2. Follow the 5 steps shown on that screen: create a *system user* in Meta Business Settings, give it your clients' ad accounts, Pages and Instagram accounts, generate a never-expiring token with the listed permissions, and paste it in.
3. In **Client accounts**, press **Link** next to each client and pick its ad account, Page and Instagram. The first sync runs right away and pulls the last 30 days.

After that the hourly cron keeps every linked client fresh: each client is synced about every 6 hours, a few clients per run. The numbers show on the Meta page, on the dashboards and in the client portal. Ad spend also feeds **Accounting → Ad budgets**, which alerts at 80% and 100%.

## 5. Team roles

**Users → Add user → Team member**, then pick a **job role**. The role sets that person's menu, home screen and default permissions:

| Job role | Sees |
| --- | --- |
| Operations manager | team performance (who needs attention), workload, attendance, all clients |
| Account manager | their clients, campaigns, Meta results, approvals, requests |
| Designer / Video editor / Web developer | their tasks (board), deliverables, files |
| Content creator | content calendar, Meta post results |
| Accountant | invoices, contracts, expenses, salaries, ad budgets, profit per client (all clients) |

Admins can still adjust any person's permissions in **Users → Permissions**.

## Updating

After pulling new code: run `npm run db:deploy` (with `DIRECT_URL` set as in step 1) when new migrations came in, then `npm run deploy`.

## Local development

`npm run setup` once, then `npm run dev`. A local Postgres starts by itself on port 5433, with its data in `.pgdata/`. After changing `prisma/schema.prisma`, run `npm run db:new-migration -- <name>` to write the migration SQL.

## Free plan limits

Measured on the live Worker (Workers Free + Hyperdrive):

| Request | CPU |
| --- | --- |
| Normal page data | 11-16 ms |
| Login (password check) | 35-50 ms |
| First request on a fresh Worker instance | 100-230 ms |

Workers Free nominally allows 10 ms of CPU per request; Cloudflare has let these through so far, but it can start rejecting
requests that keep going over (error 1102). If that happens, switch to Workers Paid: no code changes, just the plan.
Other free limits: 100,000 requests a day (Workers) and 100,000 database queries a day (Hyperdrive).

## Troubleshooting

- **"Exceeded CPU time limit" / error 1102**: the Free plan's CPU allowance ran out on a heavy request. Switch to Workers Paid ($5/month).
- **Logs**: run `cd server && npx wrangler tail` while you use the app, or open Cloudflare dashboard → famolya → Logs.
- **Meta shows "Missing permissions"**: generate the token again and tick every permission in step 4.
- **Too many database connections**: keep `DB_POOL_MAX` at `1` (the default in wrangler.jsonc) and make sure `DATABASE_URL` uses port **6543**.

## Keeping tables off Supabase's public API

Supabase serves every table in `public` through its Data API to anyone holding the project's public (anon) key, and gives new tables `anon` / `authenticated` grants. The app does not use that API at all, so every table is locked away from it:

- **Every migration that creates a table** ends with `ALTER TABLE "<Name>" ENABLE ROW LEVEL SECURITY;`. No policies are needed: the app connects as the tables' owner, and owners are not limited by RLS. `server/src/test/rls.test.ts` fails if a table is left without it.
- **Apply migrations with `npm run db:deploy`**, which connects as the app's own role so the new tables belong to it. A table created from the Supabase SQL editor or another tool belongs to `postgres` instead: the app then cannot use it at all once RLS is on (this happened to `Lead` on 2026-12-21 and broke the website form until its owner was changed). If you ever have to create one that way, finish with `ALTER TABLE "<Name>" OWNER TO <app role>;` and `REVOKE ALL ON TABLE "<Name>" FROM anon, authenticated;`.
- Migration `20261221200000_rls_all_tables` turns RLS on for every table and removes the `anon` / `authenticated` grants; it is safe to run again.
