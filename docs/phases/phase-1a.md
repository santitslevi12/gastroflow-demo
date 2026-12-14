Phase 1A — Foundation, Hardened DB Schema & RLS Tests.

Read CLAUDE.md fully (it is binding) and check whether DECISIONS.md exists. Do not edit anything yet: first present a plan (files, migrations, scripts, tests, exact package versions you intend to pin) and list open questions. Wait for my approval.

Scope (build ONLY this):
1. Scaffold a Next.js App Router project (TypeScript strict, ESLint, Tailwind, src/ dir, import alias @/*) in the current directory. The folder already contains CLAUDE.md and .env.local: if create-next-app refuses a non-empty directory, scaffold into ./_scaffold and move everything up, preserving CLAUDE.md and .env.local, then delete ./_scaffold.
2. Pin exact versions (no ^ or ~) for next, react, react-dom, tailwindcss, typescript and all added deps. Initialize shadcn/ui for the Tailwind major version actually installed (verify compatibility in current docs) and add: button, input, label, dialog, sheet, tabs, select, switch, separator, badge, dropdown-menu, sonner, skeleton. Install lucide-react, zod, @supabase/supabase-js, server-only, postgres (for scripts), qrcode.react, vitest, tsx, dotenv.
3. Fonts via next/font/google: Plus Jakarta Sans + JetBrains Mono, subsets latin + latin-ext. Theme tokens (CSS variables) for the four surfaces in CLAUDE.md §8. A minimal neutral root page that just says "GastroFlow" (no landing page yet).
4. src/lib/env.ts (Zod-validated server/public env), src/lib/supabase/admin.ts (server-only, secret key), src/lib/supabase/realtime-client.ts (publishable key, Broadcast subscribe only), src/lib/realtime/topics.ts (topic builders per CLAUDE.md §3.3). Do NOT build emit/use-live-sync yet beyond typed stubs.
5. scripts/migrate.ts: applies supabase/migrations/*.sql in order using SUPABASE_DB_URL, each file in a transaction, records applied filenames + checksum in schema_migrations, refuses to run if an applied file's checksum changed. npm scripts: db:migrate, db:seed (placeholder that exits 0 with a message until Phase 1B), typecheck, test.
6. supabase/migrations/0001_initial_schema.sql implementing the FULL reference schema of CLAUDE.md §4 (all tables, checks, composite FKs, unique constraints, partial unique index on table_sessions, indexes for common lookups, updated_at triggers, order_events append-only trigger, rate_limits table + check_rate_limit function). Lockdown exactly per §3.2 (RLS enabled with zero policies on every table incl. schema_migrations and rate_limits; revoke from anon/authenticated/public; default privileges; function execute revoked; search_path set). Do not create the business RPCs yet except check_rate_limit.
7. Tests (Vitest, node env, loads .env.local):
   - tests/security/anon-lockdown.test.ts: using the PUBLISHABLE key, for EVERY public table: select must return an error or zero rows, insert must fail, update and delete must affect nothing. RPC call to check_rate_limit must fail. Derive the table list from information_schema via SUPABASE_DB_URL so new tables are covered automatically.
   - tests/security/secret-key.test.ts: using the secret key, a select on restaurants succeeds (sanity check that the test is meaningful).
8. Create DECISIONS.md with the Phase 1A entry (CLAUDE.md §12), including the pinned versions.

Acceptance criteria:
- npm run db:migrate applies 0001 on my Supabase project and is a no-op on second run.
- npm run typecheck, npm run lint, npx vitest run, npm run build all pass.
- No file outside src/lib/supabase/realtime-client.ts references the publishable key in client code; admin.ts imports 'server-only'.
Do NOT build auth, seed data, or any UI pages beyond the placeholder.
