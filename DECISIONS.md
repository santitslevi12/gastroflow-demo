# GastroFlow — Decisions Log

Append-only log, one entry per phase (format: CLAUDE.md §12).

## Phase 1A — 2026-12-14

### Built
- Next.js App Router scaffold (TypeScript strict, ESLint flat config, Tailwind v4, `src/`, `@/*` alias) in the repo root. CLAUDE.md and .env.local untouched.
- shadcn/ui (Radix base, `radix-nova` style, CSS variables) with button, input, label, dialog, sheet, tabs, select, switch, separator, badge, dropdown-menu, sonner, skeleton, all audited against §8.
- Fonts: Plus Jakarta Sans (`--font-jakarta` → `font-sans`) and JetBrains Mono (`--font-jetbrains` → `font-mono`), both with `latin` + `latin-ext`. `<html lang="hu">`.
- Theme tokens in `src/app/globals.css`, one scope class per surface: `.surface-guest`, `.surface-staff` (also `:root`), `.surface-kds`, `.surface-landing`. Each sets the shadcn tokens plus `--surface`, `--primary-hover`, `--success/-tint`, `--warning/-tint`, `--danger/-tint`. Radii: `rounded-md` = 6px, `rounded-lg` = 8px. Global `prefers-reduced-motion` rule.
- Placeholder `/` page ("GastroFlow", from `src/lib/i18n/hu.ts`).
- `src/lib/env.ts` (Zod: public / server / script schemas), `src/instrumentation.ts` (validates server env when the server starts up).
- `src/lib/supabase/admin.ts` (`server-only`, secret key), `src/lib/supabase/realtime-client.ts` (publishable key, Broadcast subscribe only, client not exported).
- `src/lib/realtime/topics.ts` (topic builders, sync payload schema). Typed stubs: `emit.ts` (`server-only`), `use-live-sync.ts`.
- `scripts/migrate.ts` (ordered, per-file transaction, sha256 checksums, advisory lock, refuses modified/missing applied files), `scripts/seed.ts` (placeholder), `scripts/lib/db.ts` (shared env + Postgres connection).
- `supabase/migrations/0001_initial_schema.sql`: the full §4 schema with lockdown per §3.2 and `check_rate_limit`.
- Tests (174, all passing): anon lockdown (catalog-driven), catalog lockdown, secret-key sanity, rate limiter, schema constraints, realtime topics, static code boundaries, anti-slop design bans.

### Pinned versions (exact, no ranges; `.npmrc` has `save-exact=true`)
| Package | Version | Note |
|---|---|---|
| next | 16.5.1 | |
| react / react-dom | 19.3.1 | |
| typescript | 6.0.3 | npm `latest` is 7.0.2, but eslint-config-next 16.5.1 and typescript-eslint 8.75 require `<6.1.0` |
| eslint | 9.39.5 | npm `latest` is 10.x (the template's default), but eslint-plugin-react/import/jsx-a11y (via eslint-config-next) declare ESLint ≤ 9. npm marks 9.x as no longer supported; revisit when those plugins support 10 |
| eslint-config-next | 16.5.1 | |
| tailwindcss / @tailwindcss/turbopack | 4.3.5 | the Next 16.5 template uses the Turbopack CSS loader (no PostCSS config) |
| shadcn (CLI + `shadcn/tailwind.css`) | 4.24.1 | runtime dep because globals.css imports its CSS |
| radix-ui | 1.8.4 | |
| class-variance-authority | 0.7.1 | |
| cn | 0.5.2 | shadcn's class-merging helper (repo shadcn-ui/cn); replaces clsx + tailwind-merge in this shadcn version |
| tw-animate-css | 1.4.0 | |
| sonner | 2.0.8 | |
| lucide-react | 1.91.0 | |
| zod | 4.6.7 | |
| @supabase/supabase-js | 2.120.0 | |
| server-only | 0.0.1 | |
| postgres | 4.3.0 | scripts/tests only |
| qrcode.react | 4.2.0 | |
| vitest | 5.1.2 | |
| vite | 8.4.3 | vitest peer |
| tsx | 4.23.16 | |
| dotenv | 18.0.10 | |
| @types/node | 26.6.12 | |
| @types/react | 19.3.3 | |
| @types/react-dom | 19.3.0 | |

Toolchain: Node 26.14.0, npm 11.21.3 (`engines.node >= 22.12.0`, from vitest/vite).

### Decisions (with reason)
- **Cache Components off.** create-next-app 16.5 enables `cacheComponents` + `partialPrefetching` by default. They were removed: almost every GastroFlow page is per-request and authenticated (cookies), and the classic dynamic model is simpler and safer for that.
- **Next agent files off** (`agentRules: false`, `experimental.agentUpgrade: false`). `next dev` otherwise writes and re-creates an `AGENTS.md` with competing agent instructions. CLAUDE.md is the single source of truth.
- **`typecheck` = `next typegen && tsc --noEmit`**, so Next's generated route types (`LayoutProps`, …) exist on a clean checkout.
- **shadcn base = Radix** (most mature primitives). Generated components were edited for §8:
  - shadows → `shadow-sm` on overlays only (removed from the tabs trigger);
  - `backdrop-blur` removed from the dialog/sheet overlays;
  - buttons/inputs/select trigger/badge → `rounded-md`, dialog → `rounded-lg`;
  - sonner no longer uses `next-themes` (fixed `light`; KDS passes `theme="dark"`), so `next-themes` was removed.
- **No dark mode.** shadcn's `dark:` variant applies inside `.surface-kds` (and `.dark`), never by OS preference.
- **env.ts lazy getters** (`getPublicEnv`, `getServerEnv`, `getScriptEnv`) instead of parse-at-import, so `next build` and client imports don't fail on missing server vars. `getServerEnv` throws in a browser. Errors print variable names only.
- **The browser Supabase client is never exported.** Only `subscribeBroadcast()` is, so `.from()`/`.rpc()` are unreachable from client code (the static test enforces this).
- **`server-only` is aliased to an empty stub in Vitest only** (the real package throws outside the react-server condition). The Next build uses the real guard.
- **Migration checksums** are sha256 over CRLF→LF-normalized content, so Windows/Unix checkouts agree.
- **`order_events` append-only trigger:** UPDATE, TRUNCATE and direct DELETE raise `GF_APPEND_ONLY`. A DELETE coming from an FK cascade (`pg_trigger_depth() > 1`, i.e. deleting a whole sandbox/test restaurant) is allowed. Tested.
- **`order_events.order_id` is nullable:** session-level RPCs (open/QR toggle/transfer/close/payment) must write events without an order.
- **FK actions:** `restaurant_id → restaurants(id) ON DELETE CASCADE` (sandbox expiry, test cleanup). All intra-tenant composite FKs use NO ACTION (checked at statement end, so whole-tenant cascades succeed while partial deletes of referenced rows fail).
- **`order_items` → `orders` FK is `(restaurant_id, order_id, table_session_id)`**, so the denormalized session always matches the order's session.
- **Extra DB checks beyond §4:**
  - `qr_token ~ '^[A-Za-z0-9_-]{22,64}$'`;
  - `closed_at` set ⇔ session closed, `resolved_at` set ⇔ call resolved;
  - `item_status = 'cancelled'` ⇔ `cancelled_quantity = quantity`, `course_status = 'fired'` ⇔ `fired_at` set;
  - payments: `total = items + fee + tip + rounding`; rounding only for cash and within ±2 (the §6 table never needs more); a waived fee is 0; refund fields consistent with status;
  - waiter orders need `created_by_staff_id` and are never `pending_approval`;
  - `expires_at` only on demo tenants;
  - one open service call per (session, reason) via a partial unique index (§3.7).
- **Defaults chosen where §4 is silent:**
  - `ordering_mode` default `waiter_approval`, `service_fee_pct` 0, `capacity` 4;
  - `session_pin` nullable, 4–6 digits;
  - `name_en`/`label_en` nullable (UI falls back to HU);
  - `pin_hash` must start with `scrypt$`.
- **`ticket_no`:** `unique (restaurant_id, ticket_no)` now; `create_order_tx` will assign `max+1` under the restaurant row lock (no counter column).
- **`check_rate_limit` returns boolean as specified;** callers reset a bucket (successful login) by deleting it. Arguments are validated (`GF_INVALID_INPUT`); attempts are capped at 1,000,000.
- **Supabase-installed `public.rls_auto_enable()`** (event trigger `ensure_rls`, from the project setting "Enable automatic RLS") is SECURITY DEFINER with `search_path=pg_catalog`. It is not ours and not callable as an RPC, so the catalog test allowlists it explicitly for the "search_path = public, pg_temp" and "security invoker" rules only. It is still checked for EXECUTE grants (our revoke stripped them) and for having a pinned search_path.
- **Deferred:**
  - emitSync vs `realtime.send()` (decided in the realtime phase);
  - generated Supabase DB types (the admin client is untyped until services exist).

### Deviations from CLAUDE.md
- None in substance. One procedural change: the scaffold temp folder was `gf-scaffold` instead of `_scaffold`, because create-next-app rejects names starting with `_`.

### Migrations added
- `0001_initial_schema.sql` — applied to the dev Supabase project; a second `npm run db:migrate` is a no-op.

### Known limitations / TODO for later phases
- Realtime Broadcast on public channels needs "Allow public access" for Realtime enabled in the Supabase dashboard (verify in the realtime phase).
- ESLint is on 9.x (npm marks it unsupported) until the eslint-config-next plugin set supports ESLint 10.
- npm 11 reports `esbuild`'s postinstall as not covered by `allowScripts`. tsx/vite work without it (the platform binary ships as an optional dependency).
- Business RPCs (`create_order_tx`, …) and `ticket_no` assignment are not built yet (by design).

### How to verify manually
1. `npm run db:migrate` → "Nothing to apply" (already applied).
2. `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run build` all pass.
3. `npm run dev` → http://localhost:3000 shows "GastroFlow" in Plus Jakarta Sans on #F6F6F5. No AGENTS.md appears.
4. Supabase SQL editor: `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r';` → every row is true. `select * from pg_policies where schemaname = 'public';` → empty.
