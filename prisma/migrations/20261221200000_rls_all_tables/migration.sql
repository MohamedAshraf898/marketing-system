-- Lock every table in "public" away from Supabase's public Data API (PostgREST).
--
-- The app connects as the role that owns the tables, so row-level security without policies does not affect it
-- (owners bypass RLS). The "anon" and "authenticated" roles get no policies and no grants, so the public API key
-- cannot read or write anything. Before this, 13 newer tables were readable and writable with that key.
--
-- Safe to run anywhere: it loops over whatever tables exist, and the role statements are skipped on a plain
-- Postgres (local dev, tests) where Supabase's roles do not exist.
DO $$
DECLARE
  t text;
  r text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
  -- sequences too (e.g. ServiceOrder.number)
  FOR t IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
