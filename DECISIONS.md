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

## Phase 1B — 2026-12-14

### Plan (written before implementation; the user was away, so no approval round)
Files:
- `src/lib/auth/pin.ts` — scrypt hash/verify (`scrypt$N$r$p$salt$hash`, `timingSafeEqual`), PIN format + trivial-PIN check, `findPinConflict()` (verify a candidate against a list of hashes).
- `src/lib/auth/tokens.ts` — 32-byte random tokens, `HMAC-SHA256(APP_SECRET, token)`.
- `src/lib/auth/session.ts` — create / authenticate / revoke staff sessions (no Next imports, so it is testable).
- `src/lib/auth/login.ts` — `loginWithPin({ slug, pin, ip })`: rate limit → verify → session. *(Rate limit revised before commit; see "Security fix" below.)*
- `src/lib/auth/roles.ts` — role matrix and role home paths.
- `src/lib/auth/client-ip.ts` — first `x-forwarded-for` hop, sanitized, local fallback.
- `src/lib/auth/guards.ts` — `requireStaff({ slug, roles })` (pages: redirect / 404), `requireStaffForAction()` (throws 401/403), cookie helpers.
- `src/lib/services/{restaurants,staff,tables}.ts` — restaurant by slug, PIN uniqueness / PIN change / deactivate (both revoke sessions), guest table by QR token.
- `src/lib/validation/auth.ts` — Zod schemas (slug, PIN, QR token).
- Routes: `/r/[slug]/staff/login` (PIN pad, Server Action), `/r/[slug]/staff/{waiter,kitchen,bar}`, `/r/[slug]/admin`, `/r/[slug]/t/[qrToken]`, root `not-found.tsx`.
- `scripts/seed.ts` — idempotent demo tenant.
- `src/lib/i18n/hu.ts` — all new strings.
Migrations: none expected (the 1A schema already has everything 1B needs). *(Revised: the security fix added `0002_failure_rate_limit.sql`.)*
Tests: pin, tokens, session (expired / revoked / deactivated / PIN change / cross-tenant / role), login (wrong PIN, rate limit, failures-only counting), staff service (PIN uniqueness, trivial PIN), roles, client IP, guest table lookup.

Open questions and the option chosen (safer/simpler, per CLAUDE.md §0):
1. *Rate limit "failures only" vs. the counting RPC.* ~~`check_rate_limit` is called before every PIN check; a successful login deletes the bucket.~~ **Superseded before commit** (see "Security fix" below): resetting on success let an insider who knows one valid PIN brute-force another (4 guesses, 1 own login, repeat). Only failures count now, and a success never resets the bucket.
2. *Wrong role on a page.* Redirect to the login page (as §3.4 says); the login page sends a still-valid session to that role's home, so a kitchen user who opens `/staff/waiter` lands on `/staff/kitchen`. No loop.
3. *Trivial PINs.* Besides `0000`, `1234` and all-same digits, ascending/descending runs (`0123`, `4321`, …) are also rejected. Stricter = safer.
4. *Logging in while another session cookie exists.* The old session is revoked before the new cookie is set (one browser = one active session).
5. *Seed hashing.* `src/lib/auth/*` must start with `import 'server-only'`, which throws in plain Node. The seed runs with `tsx --conditions=react-server`, so it reuses `hashPin` instead of duplicating it.
6. *Seed idempotency without new unique keys.* Child rows (staff, categories, items, modifier groups/options) get deterministic UUIDs derived from the restaurant id plus a stable key and are upserted by id. Tables are upserted on `(restaurant_id, number)` and never overwrite `qr_token`.
7. *Scope.* No staff-management UI. `changeStaffPin` / `deactivateStaff` exist only as services so revocation is tested; the admin UI comes in its phase.

### Built
- **PIN hashing** `src/lib/auth/pin.ts`: scrypt (N=16384, r=8, p=1, 32-byte key, 16-byte salt) as `scrypt$N$r$p$saltB64$hashB64`, `timingSafeEqual`, bounded parsing of stored params (N ≤ 2^17, r ≤ 16, p ≤ 4) so a corrupted row cannot cause a CPU/memory blow-up, `isTrivialPin`, `findPinMatch` (verifies all candidates in parallel; used by login and PIN uniqueness).
- **Sessions** `src/lib/auth/{tokens,session}.ts`: 32-byte base64url token in the cookie, `HMAC-SHA256(APP_SECRET, token)` hex in `staff_sessions.token_hash`, 8-hour expiry, `authenticateStaff()` (slug → restaurant, token hash → session, revoked → expired → tenant match → staff active → role), `revokeSessionByToken`, `revokeAllSessionsForStaff(restaurantId, staffId)`. `last_seen_at` is refreshed at most every 5 min.
- **Guards** `src/lib/auth/guards.ts`: `gf_staff` cookie (HttpOnly, SameSite=Lax, Secure in production, Path=/, 8 h), `requireStaff({ slug, roles })` (404 for unknown restaurant, otherwise redirect to login), `requireStaffForAction()` (throws `StaffAuthError` 401/403), `getCurrentStaff()`.
- **Login** `src/lib/auth/login.ts` + `src/lib/actions/staff-auth.ts` (`"use server"`): rate limit (max 5 *failures* / 5 min per `ip + slug`; a success never resets it) → PIN check against active staff of the slug's restaurant → session → redirect by role. Logout revokes the current session and clears the cookie. Logging in while another session cookie exists revokes that session.
- **Client IP** `src/lib/auth/client-ip.ts`: first `x-forwarded-for` hop, then `x-real-ip`, then `"local"`; only IP characters, ≤ 45 chars.
- **Services**: `restaurants.ts` (slug → restaurant; expired sandboxes = not found), `staff.ts` (`checkPinAvailable`, `changeStaffPin`, `deactivateStaff`; both revoke sessions), `tables.ts` (`findGuestTable`), `rate-limit.ts` (`reserveFailureSlot`, `releaseFailureSlot`).
- **UI**: `/r/[slug]/staff/login` (PIN pad: 4 dots, 0–9, Törlés, backspace, 64 px mono keys, keyboard input, auto-submit on the 4th digit, `role="alert"` errors "Hibás PIN." / "Túl sok próbálkozás. Próbáld újra X perc múlva."). Shell pages `/r/[slug]/staff/{waiter,kitchen,bar}` and `/r/[slug]/admin` (restaurant, staff name, role, Kijelentkezés; kitchen/bar on the dark KDS surface; admin gets links to all four surfaces). Guest `/r/[slug]/t/[qrToken]` (restaurant + table label placeholder, `noindex`, `no-referrer`). Neutral root `not-found.tsx`. All strings in `src/lib/i18n/hu.ts`.
- **Seed** `scripts/seed.ts` (`npm run db:seed`): Korzó Bisztró (`korzo-bisztro`, demo, `waiter_approval`, 10% fee), 4 staff (1111/2222/3333/4444), 8 tables (Belső tér 1–5, Terasz 6–8), 5 categories, 16 items (HU/EN, 2026 Budapest bistro prices, 5% food and drinks made on site, 27% alcohol and bottled water, EU-14 allergens, no images), 9 modifier groups on 7 items (köret, extra mártás, sütési fok, limonádé íz, kávé tej, bor 1 dl/2 dl, sör 0,5/0,3 l with a negative delta), Table 1 open with session PIN 4821 and QR ordering on. Prints the Table 1 guest URL.
- **Tests** (285 total, 111 new or changed): `tests/lib/auth/pin.test.ts`, `tokens-ip-roles.test.ts`, `session.test.ts`, `login.test.ts`, `tests/lib/services/staff-and-tables.test.ts`, `tests/db/failure-rate-limit.test.ts`, helper `tests/helpers/tenant.ts`. The static test now also requires `src/lib/actions/*` to be `"use server"` modules. The anon lockdown test is catalog-driven, so it covers the two new RPCs automatically; its discovery check now also requires them.

### Decisions (with reason)
- Open questions 1–7 above were resolved as written in the plan.
- **Server Actions live in `src/lib/actions/`.** A `"use server"` module must start with that directive, while everything in `src/lib/auth` must start with `import 'server-only'`, so actions cannot sit in `src/lib/auth`. They are thin wrappers; all logic stays in `auth/` and `services/`.
- **Auth core is framework-free** (`session.ts`, `login.ts` do not import `next/*`); `guards.ts` adds cookies and redirects. This lets the integration tests exercise the real guard logic without a Next request context.
- **Guard order:** revoked is reported before expired, and tenant mismatch before inactive/role. Pages treat every failure the same (redirect to login), so the order only matters for tests and logs.
- **Login checks** run on every attempt, including malformed PINs, so `"abc"` also counts as a failure.
- **Seed creates no `order_events` row** for the Table 1 session. Event types are defined together with `open_table_session_tx` in the tables phase. The seed should not invent one now.
- **Seed modifier options carry their own allergens** (e.g. cappuccino: milk on cow/lactose-free milk, gluten on oat drink; the base item has none), so item ∪ selected options gives the right result per §5.6.
- The login page for an unknown slug renders the neutral 404 (HTTP 404). Its `<title>` is still the static "Személyzeti belépés" title; harmless.

### Deviations from CLAUDE.md
- None.

### Security fix (before commit): failures-only login rate limit
- **Problem:** the first version counted every attempt and deleted the bucket on success. An insider with one valid PIN could make 4 guesses at a colleague's PIN, log in with their own PIN (bucket reset), and repeat without limit.
- **Now:** only failed PIN checks count, max 5 per 5-minute window per `ip + slug`. When the window is full, every attempt is refused (even with a correct PIN) **without** being counted. A successful login never resets or deletes the bucket; failures expire only with the window. User-facing messages are unchanged.
- **Mechanics (deliberate refinement of "peek, then increment on failure"):** a literal read-then-increment is racy. A burst of N parallel guesses all pass the read before any increment lands, giving N guesses per window instead of 5. Instead, migration 0002 adds two atomic RPCs:
  - `reserve_rate_limit_attempt(key, max, window)`: one `INSERT … ON CONFLICT DO UPDATE … WHERE` statement. It takes a slot, or returns false and changes nothing when the window already holds `max`.
  - `release_rate_limit_attempt(key, window)`: gives back one slot, only inside the current window, floor 0, never deletes.
  - Login reserves before the PIN check and releases only its own slot on success. The counted value is exactly the number of failures, and parallel guesses can never exceed 5 per window.
  - A login whose staff lookup errors keeps its slot (fails closed).
- `check_rate_limit` (count-every-attempt) stays for limits that count all requests (e.g. guest order submit, demo wizard). The 1A note about "callers reset a bucket by deleting it" no longer applies to login.
- **Tests:**
  - regression: 4 failures, 1 success, 1 more failure → the next attempt (correct PIN) is `rate_limited`;
  - successes leave the bucket unchanged;
  - refused attempts are not counted;
  - failures expire with the window;
  - 10 parallel wrong guesses → exactly 5 `invalid_pin` + 5 `rate_limited`;
  - RPC tests: limit, no increment when full, window restart, concurrency, release floor and expiry, invalid arguments, publishable key denied.

### Migrations added
- `0002_failure_rate_limit.sql`: `reserve_rate_limit_attempt`, `release_rate_limit_attempt` (security invoker, `search_path = public, pg_temp`, EXECUTE only for `service_role`). Applied to the dev project; a second `npm run db:migrate` → "Nothing to apply".

### Known limitations / TODO for later phases
- No staff-management UI yet (create staff / change PIN / deactivate). The services exist and are tested; wire them up in the admin phase with `requireStaffForAction`.
- `gf_guest` issuance, session PIN entry and guest ordering are not built (guest page is a placeholder by design).
- One `gf_staff` cookie per browser: logging into a second restaurant in the same browser signs out of the first.
- Old rows in `staff_sessions` / `rate_limits` are never purged; a periodic cleanup can come with the demo-reset work.
- Rate-limit buckets fall back to the shared `"local"` IP when no proxy header is present (local dev). On Vercel the header is always set.

### How to verify manually
1. `npm run db:seed` twice → same counts, same Table 1 URL both times (checked: 1 restaurant, 4 staff, 8 tables, 5 categories, 16 items, 9 groups, 24 options, 1 session).
2. `npm run dev`, open `/r/korzo-bisztro/staff/login`:
   - `9876` → "Hibás PIN.", dots clear;
   - `2222` → `/staff/waiter`; open `/staff/kitchen` → back on `/staff/waiter`;
   - Kijelentkezés → login;
   - `3333` → `/staff/kitchen` (dark); `4444` → `/staff/bar`; `1111` → `/admin`, with links to the other three surfaces working.
3. Rate limit: 5 wrong PINs, then the right one → "Túl sok próbálkozás. Próbáld újra 5 perc múlva." Also try 4 wrong PINs, then your own correct PIN (logs in), log out, 1 more wrong PIN: the next attempt is refused.
4. The Table 1 URL printed by the seed shows "Korzó Bisztró / Asztal 1"; changing one character of the token → "Az oldal nem található." (HTTP 404).
5. DevTools → Application → Cookies: `gf_staff` is HttpOnly, SameSite=Lax, Path=/, about 8 h expiry.
