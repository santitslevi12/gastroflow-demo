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

## Phase 2 — 2026-12-14

### Plan
Approved by the user with two changes: the ip + table order bucket is 40 / 10 min (the per-guest-session limit of 6 / 10 min is the real control) and the join limit is 40 / 10 min per ip + table, because a whole demo room shares one office IP. The `fired_at` TODO is logged against Phase 4A (where `approve_order_tx` is built).

Open questions, resolved as approved:
1. A `paying` session: joined guests still see "Asztal rendelései" and can call the waiter, but cannot place new orders (banner "Fizetés folyamatban — …").
2. `pin_required` guest orders are `active` immediately (the PIN is the gate); `waiter_approval` guest orders are `pending_approval`; waiter orders are always `active`.
3. Rate limits: guest orders 6 / 10 min per guest session + 40 / 10 min per ip + table; joins 40 / 10 min per ip + table; session PIN 5 failures / 5 min per ip + QR token (failures only).
4. Guest item labels: Jóváhagyásra vár / Várakoztatva / Várakozik / Készül / Kész / Felszolgálva / Elutasítva / Törölve.
5. A browse-only guest learns that QR ordering was switched on through the 15 s poll (no table-level topic exists in §3.3).

### Built
- **Realtime:**
  - `emitSync(topics)` sends `{ type: "sync", ts }` through `channel.httpSend` (REST, secret key). It is best-effort and de-duplicates topics. A failure is logged as `emitSync failed for topic <topic>: <message>` (no payload) and never thrown.
  - `useLiveSync(topics, refetch)` takes one topic or a list; null entries are skipped.
  - `createRefetchScheduler` handles the debounce (≥ 300 ms, never overlapping, one follow-up after an in-flight run).
  - `<LiveStatus/>` (`src/components/ui/live-status.tsx`) shows the connection state.
- **Migration 0003:**
  - `create_order_tx` (details under Decisions);
  - trigger `table_sessions_invalidate_guest_sessions`: QR off or session closed → that session's `guest_sessions` rows are deleted.
- **Services:**
  - `guest-access.ts` (`loadGuestTableContext`, `resolveGuestAuth`, `joinTable`, `joinWithSessionPin`);
  - `menu.ts` (guest menu, availability);
  - `orders.ts` (`callCreateOrderTx`, `submitGuestOrder`, `getTableOrdersView`, ping topics);
  - `service-calls.ts`;
  - `guest-snapshot.ts`;
  - `errors.ts` (`GF_*` parsing).
- **Next glue:**
  - `src/lib/auth/guest-cookie.ts`: `gf_guest` is HttpOnly, SameSite=Lax, Secure in production, 12 h, and its Path is the table's guest URL;
  - Server Actions `src/lib/actions/guest.ts`: join, session PIN, submit order, service call, language;
  - GET `/r/[slug]/t/[qrToken]/live` returns the refetch snapshot (no-store).
- **Guest UI** (`src/components/guest/*`, Warm Editorial):
  - sticky header with a HU | EN toggle (`gf_lang` cookie);
  - category tabs with scroll-spy (IntersectionObserver);
  - allergen exclusion filter, with the cross-contamination note shown at the end of the menu and in every item sheet;
  - editorial rows (`next/image` unoptimized, broken image → hidden);
  - "Elfogyott" kept live via the menu topic + polling;
  - item bottom sheet (min/max, live price, merged allergens, 140-char note with counter, stepper, "Kosárba · 4 290 Ft");
  - cart drawer with "Kosár" / "Asztal rendelései" (coursing toggles only when applicable, subtotal, fee preview, estimated total);
  - service call sheet;
  - session-PIN dialog;
  - the "Rendeléshez szólj a pincérnek." banner.
- **Money / i18n:**
  - `src/lib/money/calculator.ts` (started: `roundHalfUp`, `pctToBasisPoints`, `serviceFeeHuf`);
  - `src/lib/money/format.ts` (`formatHuf` → `4 290 Ft`);
  - `src/lib/i18n/{en.ts, guest.ts, allergens.ts}`; `hu.ts` gained `guest` and `ui.close`.
  - The sheet/dialog primitives take `closeLabel` (default "Bezárás") instead of the hardcoded English "Close".
- **Tests** (404 total, 119 new):
  - `tests/db/create-order-tx.test.ts` (36);
  - `tests/lib/services/guest-ordering.test.ts` (22);
  - `tests/lib/realtime/{emit,refetch-scheduler}.test.ts` (emitSync runs against the real Realtime service);
  - `tests/lib/money/calculator.test.ts`;
  - `tests/lib/guest/cart.test.ts`;
  - helper `tests/helpers/menu.ts`;
  - anon lockdown now also requires `create_order_tx` / `invalidate_guest_sessions` and calls `create_order_tx` with plausible arguments (must fail, no row).

### Decisions (with reason)
- **Pings: Node-side `httpSend` after the RPC returns, not `realtime.send()` inside the RPC.** Reasons:
  - "ping after a successful commit" holds by construction;
  - no grants into the `realtime` schema are needed;
  - RPCs stay pure and testable;
  - one helper serves every surface.
  - Verified on the dev project: a publishable-key subscriber on a public channel receives the ping.
- **Dashboard setting (required):** Supabase → Project Settings → Realtime → "Allow public access" must stay **enabled**. All `gf:*` topics are public channels (the browser has no Supabase auth); with private-only channels, subscriptions fail and clients fall back to 15 s polling. `tests/lib/realtime/emit.test.ts` fails if this setting is off. Apply the same setting to the production project.
- **Ping topics:**
  - order → staff + session, plus the KDS topics of the fired stations only when the order is `active` (pending orders never ping the KDS);
  - service call → staff + session;
  - join / PIN → no ping.
- **gf_guest "on page load":** Server Components cannot set cookies, so the page renders with `access: joinable` and the client immediately calls `joinTableAction`. Automatic retries are spaced ≥ 60 s apart, to protect the shared ip + table bucket.
- **Guest auth is derived from live state on every request.** A token counts only if its `table_session_id` is the table's current open/paying session with QR on; a cookie for another session or table is ignored (→ joinable / browse only). The trigger additionally deletes the rows, so re-enabling QR does not resurrect old cookies.
- **create_order_tx:**
  - Lock: `FOR NO KEY UPDATE` on the restaurant row serializes ticket numbers and the idempotency check without blocking FK inserts.
  - Same key → the existing order (`created: false`); the same key on another session → `GF_IDEMPOTENCY_CONFLICT`.
  - Guest orders must name a live, unexpired `guest_sessions` row of that session; waiter orders need an active admin/waiter.
  - Line rules:
    - 1–50 lines, quantity 1–99 (integers only);
    - ≤ 40 distinct options per line;
    - note ≤ 140 characters (trimmed).
  - The `order_created` event payload records source, status, line count, guest session and both coursing flags.
  - Returns `{ order_id, ticket_no, status, created, stations }`.
- **Coursing rule as implemented:** a starter is "pending" when it is in the cart, or in a `pending_approval`/`active` order of the session and not `served`/`cancelled`. A main is held only when `p_main_after_starter` (default true) **and** a starter is pending. The cart shows the toggle only in that case and otherwise sends `true` (harmless).
- **Order input is strict** (Zod `.strict()`): unknown keys such as `unitPriceHuf` or `totalHuf` reject the whole submit (`invalid_selection`). The RPC itself also ignores any extra JSON keys and prices from the DB (both tested).
- **Idempotency key lifecycle on the client:**
  - the key is created at the first submit attempt and stored with the cart in `sessionStorage`;
  - it is reused for automatic retries (3 attempts, 600 / 1200 ms back-off) and for manual "Újraküldés";
  - it is dropped on success or on any cart change.
  - A retry of an already created order is not rate-counted (existence is checked first).
- **Cart storage:** a `useSyncExternalStore`-backed sessionStorage store (`src/lib/guest/cart-store.ts`), so SSR/hydration start empty without `setState` in an effect (the React 19 lint rules forbid it). Restored lines are re-validated against the current menu.
- **Service fee preview** uses basis points (`numeric(4,2)` → integer) so no float touches money; it shows only when the fee > 0 %.
- **Language toggle labels** ("HU"/"EN") and language names ("Magyar"/"English", used as aria-labels) live in both dictionaries with the same values, so no UI string is hardcoded.

### Deviations from CLAUDE.md
- None. `useLiveSync` accepts a list of topics in addition to a single topic (backward compatible with §3.3's `useLiveSync(topic, refetch)`), so one page runs one polling loop.

### Migrations added
- `0003_guest_ordering.sql`: `create_order_tx(uuid, uuid, text, uuid, uuid, text, jsonb, boolean, boolean)` and `invalidate_guest_sessions()` + trigger (security invoker, `search_path = public, pg_temp`, EXECUTE only for `service_role`). Applied to the dev project.

### Known limitations / TODO for later phases
- **Phase 4A — `fired_at` reset on approval.** `create_order_tx` stores the drinks/starters of a `pending_approval` order as `fired` with `fired_at = now()`. `approve_order_tx` must set `fired_at = now()` (approval time) for those items, so KDS timers start at approval. Until then the early `fired_at` has no visible effect: **Phase 3's KDS must not show items of `pending_approval` orders at all** (only `fired` items of `active` orders, per §5.3).
- Phase 4A's `set_qr_ordering_tx` / `close_table_session_tx` / `transfer_table_tx` must ping the session topic. Guest sessions are already deleted by the trigger on QR off / close. On transfer, guest sessions follow the session row (no trigger action).
- Old `guest_sessions` / `rate_limits` rows are not purged (same as Phase 1B; cleanup with the demo-reset work).
- Item images use `next/image` with `unoptimized` (any `https://` URL from the DB). Revisit optimization/remotePatterns when the admin image upload exists.
- Category tabs do not include items hidden by the allergen filter; a category whose items are all hidden disappears from the tabs.
- Manual browser testing left demo data on Korzó Bisztró Table 1: order #1 (pending) and an open "cutlery" service call. The seed does not reset orders; a demo reset comes later.

### How to verify manually
1. `npm run db:migrate` → "Nothing to apply". `npm run db:seed` prints the Table 1 URL.
2. Phone width (360–430 px), Table 1 URL (session open, QR on, `waiter_approval`):
   - the bottom bar shows "Pincérhívás" and "Kosár" without any PIN;
   - DevTools → Cookies: `gf_guest` is HttpOnly, Path = `/r/korzo-bisztro/t/<token>`.
3. Ordering:
   - "Rántott sertésszelet" → "Kosárba" without a side → "Válassz a kötelező lehetőségek közül.";
   - choose Vegyes saláta + Tartármártás, quantity 2 → "Kosárba · 12 080 Ft";
   - add "Gulyásleves" → the cart shows "A főétel az előétel után induljon" (on);
   - "Rendelés elküldése" → "Asztal rendelései" shows "#N" with "Jóváhagyásra vár" lines and "Felszolgálási díj (10%)".
4. A second browser/profile on the same URL sees the same order without ordering (shared view).
5. "Pincérhívás" → "Evőeszközt / szalvétát kérek" → "Jelezve a pincérnek"; pressing it again from another device keeps one open call.
6. Elfogyott: in SQL, `update menu_items set is_available = false where name_hu = 'Hideg meggyleves';`
   - within 15 s (no reload) the row shows "Elfogyott" and cannot be added;
   - set it back to true afterwards.
7. Browse only: open the Table 2 URL (no session) → "Rendeléshez szólj a pincérnek.", no cart or call buttons. In SQL, set Table 1's `qr_ordering_enabled = false` → within 15 s Table 1 falls back to browse only; set it back to true and reload to rejoin.
8. HU | EN toggle switches all guest text and survives a reload.
9. `pin_required`: `update restaurants set ordering_mode = 'pin_required' where slug = 'korzo-bisztro';`
   - in a fresh profile → "PIN-kód megadása"; a wrong PIN gives "Hibás PIN-kód."; 4821 joins;
   - after 5 wrong PINs → "Túl sok próbálkozás…";
   - switch back to `waiter_approval`.

### Phase 2 fix — second device cannot reach "Asztal rendelései" (2026-12-14)
- **Bug (manual test):** in `waiter_approval` mode with an open, QR-enabled session, a second device saw the table's orders only after ordering itself.
- **Root cause:** UI only. The fresh device **was** joined on mount: `joinTableAction` sets the path-scoped `gf_guest`, the `/live` snapshot then reports `joined` with the table's orders, and the first refetch runs right after the join resolves. But with an empty cart the bottom bar offered only "Kosár", which opened the empty cart tab, so there was no visible entry to the shared list.
  - Repro note: `127.0.0.1:3000` is not a valid second context against `next dev`. It is treated as a cross-origin dev host, the page never hydrates, and the join never runs. Use a separate browser profile or incognito window on the same host, or another table, whose cookie path differs.
- **Fix:** `src/lib/guest/bottom-bar.ts` → `bottomBarEntry({ joined, canOrder, cartCount, tableOrderCount })`.
  - A joined guest always gets the bar (Pincérhívás + one drawer entry).
  - The entry is "Kosár · N tétel · total" while the cart has items.
  - Otherwise it is "Asztal rendelései · N" (opens the table tab) when the table has orders or ordering is blocked (`paying`).
  - It is the plain "Kosár" only when the cart is empty and the table has no orders yet.
  - New i18n key `guest.cart.tableWithCount` (HU/EN).
- **Regression test:** `tests/lib/guest/bottom-bar.test.ts`. The service-level part (a second device joins and sees the shared list without ordering) was already covered in `tests/lib/services/guest-ordering.test.ts`.
- **Also fixed:** a 1-in-64 flaky assertion in `guest-ordering.test.ts`. The "unknown token" was built by replacing the last character with `A`, so it matched the real token when that already ended in `A`.
- Migrations: none.

## Phase 3 — 2026-12-14

### Plan
Approved by the user with the five defaults below, plus one addition: a dev-only `npm run dev:approve-pending` script (see Built).

Open questions, resolved as approved:
1. `fire_course_tx` takes a single item only (`restaurant, staff, item`). Phase 4 adds the session/course mode ("Főétel indulhat") as an overload.
2. The ticket button in "Rendelésenként" advances every item at the ticket's lowest stage by calling the per-item RPC in a loop. This is not atomic: a stale item reloads the board and shows a message. "Oszlopok" keeps one button per item.
3. Who may void: admin, waiter, and kitchen/bar on their own station. Served items can be voided too, as long as they are unpaid.
4. Undo: the same staff user, at most 10 s after the forward move (measured on the item's own timestamp), and only while the item's latest status event is that forward move.
5. Active ticket count = active orders with at least one fired item on this station.

### Built
- **Migration 0004** (`kds_assert_actor`, `transition_item_status_tx`, `void_order_item_tx`, `fire_course_tx`). All of them are `security invoker`, use `search_path = public, pg_temp`, and grant EXECUTE only to `service_role`.
  - Each locks the item `FOR UPDATE` and its order `FOR SHARE`, writes `order_events`, increments `version`, and returns `{ item_id, order_id, table_session_id, station, item_status, course_status, version }`.
  - Each requires `orders.status = 'active'` and an `open`/`paying` session, so **items of `pending_approval` orders can never be moved, voided or fired** (the Phase 2 constraint).
  - Station rule (`kds_assert_actor`): kitchen/bar staff act only on their own station; admin acts anywhere; the user must be active staff of the tenant.
  - Error codes: `GF_NOT_FOUND`, `GF_STAFF_INVALID`, `GF_FORBIDDEN`, `GF_ORDER_NOT_ACTIVE`, `GF_SESSION_NOT_OPEN`, `GF_NOT_FIRED`, `GF_NOT_HELD`, `GF_INVALID_TRANSITION`, `GF_STALE`, `GF_UNDO_EXPIRED`, `GF_VOID_PAID`, `GF_INVALID_INPUT`.
  - Event types: `item_status_changed`, `item_status_undone`, `item_voided` (the `reason` column holds the reason code; the payload records `started`, before/after quantities and the previous status), `item_fired`.
- **Services** `src/lib/services/kds.ts`:
  - `getKdsBoard` (fired + held items of active orders in open/paying sessions, one station, at most 500 rows, no prices, plus thresholds and `serverNow`);
  - `transitionItem` / `voidItem` / `fireItem`, which ping the KDS topic of the item's station, the staff topic and the session topic after commit;
  - `getStationMenu` / `setItemAvailability`, which ping the menu topic and the KDS topic.
- **Glue:**
  - Server Actions `src/lib/actions/kds.ts`: `requireStaffForAction` with `SURFACE_ROLES[station]`, Zod `.strict()` inputs, restaurant and staff always taken from the session;
  - GET `/r/[slug]/staff/{kitchen,bar}/live` (no-store; 401/403/404 carry no detail);
  - `src/lib/kds/live-response.ts` (server-only).
- **UI** `src/components/kds/*` (Industrial Dark):
  - Header: active ticket count, live clock, `<LiveStatus/>`, "Hang bekapcsolása" (Web Audio two-tone chime; new fired items also get a 2 s highlighted border), wake-lock toggle with fallback text, "Kifogyott tételek", "Oszlopok" / "Rendelésenként" (stored per station in localStorage, every access in try/catch), admin link for admins, "Kijelentkezés".
  - Cards: 5 px urgency bar, mono `mm:ss` timer from `fired_at` (frozen at `ready_at`, corrected for device clock skew), active quantity × name, modifier lines, the note as an amber callout, all allergens in one badge, buttons of at least 48 px.
  - Every move shows a 5 s "Visszavonás" toast.
  - "Sztornó" is only in the "…" menu, and its dialog requires a reason.
  - "Várakoztatva" section with "Indítás most".
  - "Kifogyott tételek" drawer with search and switches.
  - 80 mm print ticket (`@media print`).
  - Loading skeletons; error banner with "Újra".
- **Dev script `npm run dev:approve-pending`** (`scripts/dev-approve-pending.ts` + `scripts/lib/dev-approve.ts`). In one transaction it:
  - sets every `pending_approval` order of `korzo-bisztro` to `active`;
  - resets `fired_at = now()` on those orders' fired items (the Phase 4A rule);
  - writes one `order_events` row per order (`actor_type 'system'`, `event_type 'order_approved'`, `reason 'dev script'`);
  - prints `Approved N pending order(s) for korzo-bisztro.`;
  - then sends best-effort pings.

  It refuses to run unless `is_demo = true`, and also when `NODE_ENV=production`. A static test guarantees that nothing under `src/` imports `scripts/`.
- **Tests** (492 total):
  - `tests/db/kds-rpcs.test.ts` (29);
  - `tests/lib/services/kds.test.ts` (12);
  - `tests/lib/kds/{timing,board,view-pref}.test.ts`;
  - `tests/lib/validation/kds.test.ts`;
  - `tests/scripts/dev-approve.test.ts`;
  - anon lockdown: discovery list + plausible KDS RPC calls;
  - static boundaries: `live-response.ts` is server-only, and `src/` must not import `scripts/`.

### Decisions (with reason)
- **The undo window uses the item's timestamp** (`started_at`, `ready_at`, `served_at`), not the event time. `order_events` is append-only, so tests could not age an event. The actor is still taken from the latest status event, so a colleague cannot undo someone else's move.
- **An undo clears the timestamp it reverses**, so a later forward move records the new time.
- **Void cap with partial payments:** `voidable = floor((active_qty × unit_price − paid) / unit_price)`, where `paid` counts only completed payments. Allocations may cover part of an item (equal split), so this is computed from amounts, not from paid quantities.
- **The board hides items of closed sessions**, even when the order is still `active` (seen on the demo data: orders #4 and #5 belong to closed sessions).
- **The KDS cannot mark items served.** The UI sends only queued/preparing/ready (enforced by Zod); `ready → served` stays in the RPC for the waiter phase.
- **Portaled overlays** (dropdown, dialog, sheet) get the `surface-kds` class themselves, because they render outside the dark root.
- **Sound:** the browser only allows audio after a tap, so "Hang bekapcsolása" must be pressed once after each page load; the setting is not stored.
- **Print:** the `@page` size is `80mm 297mm`. The first version, `80mm auto`, is invalid CSS and browsers silently dropped it; caught during browser verification.

### Deviations from CLAUDE.md
- None.

### Migrations added
- `0004_kds.sql`: applied to the dev project; a second `npm run db:migrate` → "Nothing to apply".

### Known limitations / TODO for later phases
- **Phase 4A:** `approve_order_tx` must reset `fired_at` exactly as the dev script does. The waiter's "Főétel indulhat" / "Desszert indulhat" become the session/course overload of `fire_course_tx` and must ping the KDS topic.
- Orders are never set to `completed` yet; when every item is served or cancelled, the order stays `active` until a later phase closes it.
- The ticket-level button is not atomic (open question 2).
- On reload, the board renders the default "Oszlopok" view for one frame before the stored view is applied, because the server cannot read localStorage.
- The wake lock is refused inside embedded or preview browsers; the fallback message appears there. It works on a real tablet browser over HTTPS.
- Browser verification left demo data on Korzó Bisztró:
  - orders #1–#6 approved;
  - one Gulyásleves marked Kész;
  - one Rántott sertésszelet voided (Készlethiány) and the other fired.

### How to verify manually
1. `npm run db:migrate` → "Nothing to apply". `npm run db:seed`.
2. Tablet landscape (≥ 1024 px). `/r/korzo-bisztro/staff/login`, PIN 3333 → "Konyhai kijelző".
3. Place a guest order on the Table 1 URL (waiter_approval): the KDS stays unchanged, because pending orders are never shown.
4. `npm run dev:approve-pending` → prints `Approved N pending order(s) for korzo-bisztro.`; within seconds the order's fired items appear with timers starting at 00:00. A held main appears under "Várakoztatva".
5. "Elkezdem" → the item moves to "Készül" with a 5 s "Visszavonás" toast; press it → back in "Várakozik". Then "Elkezdem" → "Kész" (the timer freezes).
6. "…" → "Sztornó": choose a quantity, pick a reason (the submit button stays disabled until then), save → the quantity drops.
7. "Indítás most" on a held item → it moves into "Várakozik".
8. "Kifogyott tételek" → switch a dish off → the guest menu shows "Elfogyott" within seconds. Switch it back on.
9. "Rendelésenként", then reload → the view is kept. Print icon on a ticket → print preview shows only the 80 mm ticket.
10. Log out, PIN 4444 → "Pultos kijelző" shows drinks only. Turn on "Hang bekapcsolása", order a drink from another device and approve it with the script → chime and a 2 s highlight.
11. Optional, to confirm the script refuses non-demo tenants: `update restaurants set is_demo = false where slug = 'korzo-bisztro';` → `npm run dev:approve-pending` exits with "is not a demo restaurant … Refusing." Set `is_demo` back to true afterwards.

## Phase 4A — 2026-12-14

### Plan (written before implementation; the user was away, so no approval round)
Overrides from the user: no plan-approval wait; `approve_order_tx` resets `fired_at` (Phase 2 TODO); "Főétel indulhat" / "Desszert indulhat" become the session/course overload of `fire_course_tx` (Phase 3 plan); nothing is committed.

- **Migration `0005_waiter.sql`** (all `security invoker`, `search_path = public, pg_temp`, EXECUTE only for `service_role`, each writes `order_events`):
  - `open_table_session_tx(restaurant, staff, table, qr_ordering_enabled, session_pin)`;
  - `set_qr_ordering_tx(restaurant, staff, session, enabled)`;
  - `approve_order_tx(restaurant, staff, order)` (resets `fired_at` of already-fired items to the approval time);
  - `reject_order_tx(restaurant, staff, order, reason)`;
  - `fire_course_tx(restaurant, staff, session, course)` overload (main/dessert);
  - `transfer_table_tx(restaurant, staff, session, to_table)`;
  - `resolve_service_call_tx(restaurant, staff, call)`;
  - `close_table_session_tx(restaurant, staff, session)` (see open question 8).
- **Services** `src/lib/services/waiter.ts` (board + table workspace snapshot, every action, pings after commit), waiter order submit via `create_order_tx` (source `waiter`).
- **Glue:** Server Actions `src/lib/actions/waiter.ts` (`requireStaffForAction` with waiter roles, Zod `.strict()`), GET `/r/[slug]/staff/waiter/live[?session=<id>]`.
- **UI** `src/components/waiter/*` (Utilitarian): notification strip + drawer, zone filter + table grid, "Asztal nyitása" dialog, table workspace, "Átültetés" dialog, reject dialog, close dialog, POS picker sheet reusing the guest item sheet in a staff variant, disabled "Fizetés" ("Következő fázis").
- **Pure helpers** `src/lib/waiter/*` (table state, notifications, session PIN generator) with unit tests.
- **Tests:** RPC integration tests, service tests (board, waiter order idempotency, pings, guards), pure tests, anon lockdown extended.

### Open questions (resolved by the safer/simpler option, per CLAUDE.md §0)
1. **Opening an already open table** returns the existing session (`created: false`) and changes nothing (QR flag untouched); the UI says "Az asztal már nyitva van." The table row is locked `FOR UPDATE`, and the partial unique index remains the final guard.
2. **Session PIN:** 4 digits from Node's CSPRNG (`crypto.randomInt`), trivial PINs (`0000`, `1234`, …) re-drawn; the RPC re-validates the format. Generated in both ordering modes; the workspace shows it only in `pin_required` mode.
3. **Reject reason** is a fixed code (no free text, so no personal data in events): `guest_request`, `out_of_stock`, `wrong_table`, `duplicate`, `other`. A rejected order's items are also set `cancelled` (`cancelled_quantity = quantity`), so every derived amount (`active_qty`, `open_huf`) is 0 without special cases; the guest still sees "Elutasítva" because order state wins.
4. **Approve** works in `open` and `paying` sessions, does not re-check availability (the kitchen can still void with "Készlethiány"), and a second approve/reject of the same order fails with `GF_ORDER_NOT_PENDING` (the UI reloads).
5. **Course firing** (`main` / `dessert`) is for waiter + admin only and fires the held items of that course in `active` orders of that one session; held items of pending orders stay held. No held item → `GF_NOT_HELD`.
6. **Transfer** only to an active table of the same restaurant with no open/paying session. Open service calls move with the session. The QR flag is kept; when it is on, the UI reminds the waiter to take the new table's board.
7. **Resolving a service call** gets its own small RPC (`resolve_service_call_tx`) so the update and its `order_events` row are atomic (the phase prompt asks for events on every action).
8. **Closing a table** (`close_table_session_tx`) is listed for Phase 4B, but the 4A prompt needs the "Vidd vissza a QR-táblát" reminder and waiters must be able to free a table opened by mistake. Built now in its general form: refuses while any order is `pending_approval` (`GF_PENDING_ORDERS`) or any item has `open_huf > 0` counting completed payment allocations (`GF_OPEN_BALANCE`); completes active orders; the existing trigger deletes guest sessions. Phase 4B reuses it unchanged or replaces it in a new migration.
9. **POS "recent/popular"** = "Gyakori": the 8 most ordered menu items of the last 14 days (hidden when there is no history).
10. **Table state priority** (one badge per tile): Hívás > Jóváhagyásra vár > Kész tétel > Fizetés folyamatban > Nyitott > Szabad; a QR icon marks tables with a board out.

### Built
- Migration `0005_waiter.sql` (applied to dev): `open_table_session_tx`, `set_qr_ordering_tx`, `waiter_lock_pending_order` (shared lock helper), `approve_order_tx` (resets `fired_at` to approval time), `reject_order_tx`, `fire_course_tx(session, course)` overload, `transfer_table_tx`, `resolve_service_call_tx`, `close_table_session_tx`. All write `order_events`; lock order sessions → items → orders.
- `src/lib/services/waiter.ts` (board, workspace, popular items, every action + pings after commit), `src/lib/auth/session-pin.ts`, `src/lib/actions/waiter.ts`, `src/lib/validation/waiter.ts`, `src/lib/waiter/{types,board,pos,live-response}.ts`, GET `/r/[slug]/staff/waiter/live[?session=]`.
- UI `src/components/waiter/*`: notification strip + drawer (Intézve / Jóváhagyás / Elutasítás / Felszolgálva with 5 s undo), optional chime, zone filter + table grid (state badge, QR icon, running total, elapsed time), "Asztal nyitása" greeting dialog, table workspace (QR switch, PIN tap-to-show in `pin_required`, items by course, fire buttons, Átültetés, Asztal lezárása with "Vidd vissza a QR-táblát", disabled "Fizetés" / "Következő fázis"), POS sheet (Gyakori + category chips + accent-insensitive search; item without modifiers = one tap; guest item sheet reused with `surface-staff`).
- Tests: `tests/db/waiter-rpcs.test.ts` (29), `tests/lib/services/waiter.test.ts` (12, incl. Server Action guards with mocked cookies), `tests/lib/waiter/*` (pure + schemas), anon lockdown and static boundaries extended. Full suite: 563 passed.

### Deviations from CLAUDE.md
- None. `close_table_session_tx` built one phase early (open question 8); `resolve_service_call_tx` is an extra RPC (open question 7).

### Migrations added
- `0005_waiter.sql`.

### Known limitations / TODO for later phases
- Phase 4B: payments; `close_table_session_tx` already counts completed allocations, so 4B can reuse it. Until then only tables without unpaid items (empty or fully voided) can be closed.
- Approval does not re-check availability (open question 4).
- Browser verification ran against another session's dev server on :3000 (same folder) and left demo data: Asztal 2 open with order #7 (Gulyásleves, Rántott sertésszelet held).

### How to verify manually
1. `npm run db:migrate` → "Nothing to apply"; `npm run db:seed`.
2. `/r/korzo-bisztro/staff/login`, PIN 2222 → waiter board. Tap a free table → "Pincér veszi fel" / "QR-tábla kiadva".
3. "Új tétel felvétele" → tap Gulyásleves (one tap) → "Rendelés rögzítése" → KDS (PIN 3333) shows it; a main stays "Várakoztatva" until "Főétel indulhat".
4. Guest order on the Table 1 URL → strip shows "Jóváhagyás · 1" → approve (KDS timer starts at 00:00) or reject with a reason (guest sees "Elutasítva").
5. Kitchen marks an item Kész → "Kész · N" → "Felszolgálva", then "Visszavonás" within 5 s.
6. Átültetés to a free table; occupied tables are not offered and are refused server-side.
7. QR switch off → the guest phone falls back to browse-only within 15 s.
8. Phone width (375 px): grid and workspace switch views with "Vissza az asztalokhoz".

## Phase 4B — 2026-12-15

### Decisions (approved in plan review; D6 revised by the user)
- **D1 Who computes.** `src/lib/money/calculator.ts` is the only place that does money math. The service builds the quote from DB state (client sends only the selection, method, fee waiver, tip) and passes the resulting rows to `create_payment_tx`, which re-checks every invariant under row locks: allocation ≤ open, items gross = Σ allocations, fee = roundHalfUp(items × restaurant bp, 10 000) or 0 if waived, rounding per the cash table (card/SZÉP: 0), total = items + fee + tip + rounding, and the VAT breakdown recomputed in SQL and compared by equality. Any mismatch → `GF_PAYMENT_MISMATCH`.
- **D2 Confirmed amount.** The client sends `expectedTotalHuf` (the amount on the button). If the fresh server quote differs → `stale`, the modal refreshes ("Időközben módosult — frissítettük."). The waiter always collects exactly what was shown.
- **D3 Equal split state** lives in client React state `{itemIds, N, k, T}`. The server never trusts T blindly: before payer k it checks that the current open amount O of the selected lines equals T − (k−1)·floor(T/N), else `split_stale` ("Osztás újrakezdése").
- **D4 Fee per payment.** The service fee is computed on each payment's own items gross. Split payments can therefore differ by ±1 Ft per payer from a single full-table payment (example b: 801 vs 800). Simple, auditable per payment, identical across all split modes.
- **D5 Itemized mode.** Amount for quantity q = min(q × unit, open); stepper max = ceil(open / unit), so lines partly paid via equal split can still be settled by item.
- **D6 Session status (revised).** The first payment sets the session to `paying`. In `paying`, `create_order_tx` (replaced in 0006, same signature) still accepts `source = 'waiter'` orders (status `active`); guest QR orders stay blocked (`GF_SESSION_NOT_OPEN`). New items add to the open balance, so the single close path `close_table_session_tx` refuses (`GF_OPEN_BALANCE`) until they are paid; the checkout offers "Asztal lezárása" only at open = 0. A refund that leaves no completed payment sets the session back to `open`. Refunds only while the session is `open`/`paying`.
- **D7 Refund reason** is a fixed code (no free text): `wrong_method`, `wrong_amount`, `guest_request`, `duplicate`, `other` (Rossz fizetési mód / Hibás összeg / Vendég kérte / Dupla rögzítés / Egyéb). Roles: admin, waiter.
- **D8 Tip** is an integer 0–999 999 Ft; tip and cash rounding are outside the ÁFA-összesítő.
- **D9 Tests location:** `tests/lib/money/*` (mirrors `src/`, CLAUDE.md §10) instead of the phase prompt's `tests/money/*`.
- **D10 Handover lines.** An allocation that is an exact multiple of the unit price shows "q × name"; otherwise (equal split) "name (arányos rész)" with the amount.
- **One definition of "paid".** `order_item_paid_huf(restaurant, item)` (Σ allocations of `completed` payments) is the only SQL definition; `void_order_item_tx`, `close_table_session_tx`, `create_payment_tx` and `session_item_balances` (used by the TypeScript reads) all go through it.
- **One closing path.** `close_table_session_tx` replaced in 0006 with the same contract, now using the shared helper; the workspace button and the checkout's "Asztal lezárása" both use it.
- **Lock order:** session → items (same as close: session → orders), so no deadlock cycle with void (item → order). Two concurrent payments for the same last open amount: one wins, the other gets `GF_OVERPAY` (tested).
- **Idempotency:** same key on the same session returns the existing payment (`created: false`); same key on another session → `GF_IDEMPOTENCY_CONFLICT`. The modal creates the key at first confirm and reuses it on retry.
- **Átültetés reminder:** the transfer dialog shows "Vidd át a QR-táblát." when QR ordering is on (4A UX gap).

### Worked examples (`tests/lib/money/worked-examples.test.ts`)
`roundHalfUp(n, d)`: q = floor(n/d), r = n − q·d → q+1 if 2r ≥ d else q. Fee = roundHalfUp(itemsGross × bp, 10 000); 10 % = 1 000 bp.

**(a) Mixed 5 % / 27 %, 10 % fee, full table, card.** Lines: Gulyásleves 5 % 2 × 2 490 = 4 980; Rántott sertésszelet 5 % 1 × 4 290 = 4 290; Soproni 27 % 2 × 1 290 = 2 580; Unicum 27 % 1 × 1 645 = 1 645.
1. Group gross: 5 % = 9 270; 27 % = 4 225; itemsGross = 13 495.
2. Fee = roundHalfUp(13 495 000, 10 000): q 1 349, r 5 000, 2r = 10 000 ≥ 10 000 → 1 350.
3. Fee allocation (denominator 13 495): 5 %: 1 350 × 9 270 = 12 514 500 → floor 927, remainder 4 635; 27 %: 1 350 × 4 225 = 5 703 750 → floor 422, remainder 8 860. Floors 1 349, 1 left → largest remainder (27 %) → 927 / 423.
4. VAT: 5 %: gross 10 197; 1 019 700 / 105 → q 9 711, r 45 → net 9 711, ÁFA 486. 27 %: gross 4 648; 464 800 / 127 → q 3 659, r 107, 214 ≥ 127 → net 3 660, ÁFA 988.
5. Bruttó 10 197 + 4 648 = 14 845 = 13 495 + 1 350. Card → Végösszeg 14 845 Ft.

**(b) Equal split of 8 000 Ft across 3 payers.** A = 2 × 2 500 = 5 000 (5 %), B = 1 × 3 000 = 3 000 (27 %); T = 8 000, N = 3.
1. Share floor(8 000/3) = 2 666; remainder 2 to the last payer → 2 666 / 2 666 / 2 668.
2. Payer 1 (O = 8 000): A 13 330 000/8 000 → 1 666 r 2 000; B 7 998 000/8 000 → 999 r 6 000; 1 left → B → 1 666 / 1 000. Open after: A 3 334, B 2 000, O = 5 334.
3. Payer 2 (O = 5 334 = 8 000 − 2 666 ✓): A 8 888 444/5 334 → 1 666 r 2 000; B 5 332 000/5 334 → 999 r 3 334; 1 left → B → 1 666 / 1 000. Open after: A 1 668, B 1 000, O = 2 668.
4. Payer 3 (last): pays all open, A 1 668 + B 1 000 = 2 668. Lines settle exactly: A 5 000, B 3 000.
5. Fee per payment: 267 / 267 / 267 = 801 (vs 800 for one full payment, D4). Payer 1 fee by rate: 5 % 444 822/2 666 → 166 r 2 266; 27 % 267 000/2 666 → 100 r 400; 1 left → 5 % → 167 / 100.

**(c) Cash rounding of 12 343 Ft.** Items 11 221; fee roundHalfUp(11 221 000, 10 000) → q 1 122, r 1 000 → 1 122; payable 12 343.
1. Last digit 3, base 12 340. Table by digit: 0→0, 1→−1, 2→−2, 3→+2, 4→+1, 5→0, 6→−1, 7→−2, 8→+2, 9→+1.
2. rounding_huf = +2 → total 12 345 (= 11 221 + 1 122 + 0 + 2). Card/SZÉP: rounding 0, total 12 343.

### Built
- Migration `0006_payments.sql` (applied to dev): `money_round_half_up`, `order_item_paid_huf`, `session_item_balances`, `create or replace` of `void_order_item_tx`, `close_table_session_tx`, `create_order_tx` (D6), new `create_payment_tx`, `refund_payment_tx`; all security invoker, `search_path = public, pg_temp`, execute granted only to service_role; `payment_created` / `payment_refunded` events (amounts and method only).
- `src/lib/money/calculator.ts` (largest remainder, fee allocation, VAT summary, cash rounding, equal split, itemized amount, `buildPaymentQuote`), `src/lib/validation/payments.ts`, `src/lib/services/payments.ts`, `src/lib/actions/payments.ts`, `src/lib/auth/with-staff-actor.ts` (shared waiter/admin action wrapper).
- UI: `waiter-checkout.tsx` (Teljes asztal / Tételenkénti fizetés / Egyenlő osztás, fee "Elengedés", Borravaló, Készpénz / Bankkártya / SZÉP-kártya, Kerekítés, "Fizetés rögzítése · X Ft", "Következő fizetés", "Asztal lezárása" at 0), `waiter-payments.tsx` (Fizetések list, Átadólap link, Visszatérítés dialog), handover page `/r/[slug]/staff/waiter/payments/[paymentId]` with `handover-sheet.tsx` (ÁFA-összesítő, verbatim footer, 80 mm print via `[data-print-sheet]`), workspace paid/open amounts and per-line "még X Ft".
- Tests: calculator (incl. seeded property loops), worked examples, `tests/db/payment-rpcs.test.ts` (incl. concurrency, refunds, void-after-payment, close, D6 paying-session cases), service/action tests, validation, `tests/security/ntak-string.test.ts` (greps all of `src/`: "NTAK" only in the footer, verbatim), anon lockdown extended with the new RPCs, `tests/design/encoding.test.ts` (fails on mojibake under `src/`: Latin-1/Windows-1252 and Windows-1250 lead sequences such as "Ã", "Å", "Â", "â€", "Ă", "Ĺ", plus U+FFFD and BOMs; a repo-wide scan before commit found no hits). Full suite: 654 passed.
- Process rule: files are edited only with the editor tools, never through PowerShell text pipelines (a `Set-Content` round-trip garbled two waiter components during development; fixed before commit).

### Deviations from CLAUDE.md
- None. (D9: tests under `tests/lib/money/` follow §10/§11; the phase prompt said `tests/money/`.)

### Migrations added
- `0006_payments.sql`.

### Known limitations / TODO for later phases
- Fee is per payment, so split payments may total ±1 Ft per payer vs a single payment (D4).
- Equal split progress lives in the open modal's React state; closing the modal mid-split means restarting the split (the remaining amount is always correct, the server re-checks).
- Print layout verified via CSS rules, not a physical printer.
- Browser verification left demo data: Asztal 2 was paid (cash 3 620, refunded; then 2 × 4 719 by card in an equal split) and closed.

### How to verify manually
1. `npm run db:migrate` → "Nothing to apply".
2. Waiter PIN 2222 on korzo-bisztro → open a table, add items → "Fizetés · X Ft".
3. Tételenkénti fizetés, 1 × Gulyásleves, Készpénz → Felszolgálási díj 10 %, Kerekítés line, "Fizetés rögzítése · X Ft" → table becomes "Fizetés folyamatban".
4. "Pénztári átadólap" → lines, ÁFA-összesítő, footer; "Nyomtatás" prints only the 80 mm sheet.
5. Fizetések → Visszatérítés with a reason → payment struck through, balance restored, status back to "Nyitott".
6. Egyenlő osztás, all lines, 2 payers, Bankkártya → two payments → open 0 → "Asztal lezárása" closes the table.
7. While paying, "Új tétel felvétele" still works; closing is refused until the new items are paid.
8. QR on → Átültetés dialog shows "Vidd át a QR-táblát."

## Phase 5 — 2026-12-15

Admin dashboard, printable QR cards, demo hub, demo reset and the sandbox wizard. Built in three reviewed steps (commits `phase-5 step 1`, `phase-5 step 2`, then this one).

### Decisions (with reason)
- **D1 Modifier groups/options are hard-deleted** (user decision). They are never referenced by FK; order items keep jsonb snapshots. Categories, items, tables and staff stay soft-deleted (`is_active`).
- **D2 Group delete is atomic**: `delete_modifier_group_tx` (0007) deletes options and group in one transaction, tenant-checked; a test injects a failure after the options delete and proves both survive.
- **D3 Option price rule per option**: an option is rejected if item price + delta ≤ 0; `create_order_tx` still checks the full unit price.
- **D4 Reactivating a staff member requires a new PIN**: stored PINs are hashed, so uniqueness against current colleagues can only be checked on a fresh PIN.
- **D5 Role changes revoke the member's sessions** (as deactivation and PIN changes do). An admin cannot deactivate or demote themself; the last active admin cannot be removed.
- **D6 `is_demo` / `expires_at` are not writable by any admin path**: the settings schema is `.strict()` without them and the update lists its columns; tested via the action.
- **D7 KDS view preference in a cookie** (`gf_kds_view_<station>`, 1 year, Lax): the server renders the stored view on the first frame (fixes the Phase 3 "Oszlopok" flash); an old localStorage value is migrated once.
- **D8 Business day in TS** (`src/lib/time/business-day.ts`, Intl wall-clock math, DST-tested); SQL receives plain instants.
- **D9 Overview KPIs in one read-only RPC** (`admin_overview_stats`): revenue counts completed payments only; prep = started→ready, wait = fired→ready, cancelled items excluded; top items exclude rejected/pending orders.
- **D10 Event log keyset pagination** on `(created_at, id)` with forward paging only; separate index migration `0008` because 0007 was already applied. Invalid URL filters are dropped, not errors. A test parses every migration so a new event type cannot ship without a Hungarian label.
- **D11 QR cards**: 10 × 10 cm, QR 55 mm, level H; PNG at 1181 px (300 dpi) drawn on canvas; the card uses a margin-free QR (the white card is the quiet zone), the plain PNG keeps a 4-module quiet zone. Print sheet: 2 × 2 on A4, crop marks only in the margins.
- **D12 Demo purge mechanism** (user requirement): `prevent_order_events_mutation` allows a direct DELETE only when the transaction-local setting `gastroflow.demo_purge` equals the row's `restaurant_id` AND that restaurant has `is_demo = true`. UPDATE and TRUNCATE always fail; the FK-cascade rule is unchanged. The flag is set only inside `reset_demo_tenant_tx` with `set_config(..., true)` and cleared right after the purge. Tested: production tenant with its own flag, demo without flag, demo with another tenant's flag, UPDATE/TRUNCATE, transaction-locality, whole-tenant cascade.
- **D13 Full seed restore on reset** (user decision): settings, seed staff (PINs restored), the 8 seed tables (existing QR tokens kept, so printed boards keep working), menu (seed rows upserted and made available, non-seed rows deactivated, modifiers replaced). Table 1 reopened with QR ordering on, `session_opened` + `demo_reset` system events.
- **D14 Live staff logins survive a reset** (user decision); only revoked/expired session rows are purged; non-seed staff are deactivated and logged out.
- **D15 One seed source**: `src/lib/demo/korzo-seed.ts` holds the Korzó data used by both `npm run db:seed` and the reset; `seed-json.ts` builds the jsonb that `demo_restore_seed` applies (also used for sandboxes). PIN hashes and QR tokens are produced in Node, never in SQL.
- **D16 No client-supplied restaurant identifier** in the demo actions: Korzó is resolved only by `DEMO_RESTAURANT_SLUG` and must be `is_demo`; reset input is an empty strict object, quick login `{ role }` strict; tests prove extra fields (`slug`, `restaurantId`, `restaurant_id`, …) are rejected with no cookie and no reset.
- **D17 Sandbox wizard**: server-generated restaurant id, advisory lock + global cap 25 (`GF_SANDBOX_CAP`), slug unique (`GF_SLUG_TAKEN`) and not reserved, trivial PINs rejected, 3 per hour per IP, `expires_at = now() + 24h`, waiter_approval, 4 categories × 2 items, 1 table opened with QR ordering. Expired sandboxes are purged lazily on landing load, on reset and before each creation.
- **D18 Rate limits**: reset 5 / 10 min per IP; quick login 30 / 10 min per IP (counting buckets via `check_rate_limit`).
- **D19 PIN rules shared**: `src/lib/validation/pin-rules.ts` (pure) is used by `auth/pin.ts` and the wizard, so client hints match server checks.
- **D20 Cancel label is "Mégse"** everywhere (user correction); `tests/lib/i18n/wording.test.ts` forbids "Mégsem" in `src/lib/i18n`.
- **D21 Landing page in a `(landing)` route group** so its loading/error states do not apply to other routes; rendered dynamically (live QR, lazy purge).
- **D22 Seed helpers guard themselves** (follow-up, `0010_demo_guards.sql`): `demo_restore_seed` and `demo_open_seed_table` check `is_demo` as their first step (`GF_NOT_DEMO`; unknown id → `GF_NOT_FOUND`), so a direct call with the service key cannot overwrite a production tenant's staff, tables or menu. `demo_restore_seed` keeps its null-argument check first. Bodies are otherwise copied unchanged from 0009 (applied migrations are never edited). `tests/db/demo-guards.test.ts` calls each helper directly on a non-demo tenant and asserts the error and an unchanged snapshot of settings, staff and sessions, tables, categories, items, modifiers, table sessions and events.

### Deviations from CLAUDE.md
- None. Notes: the step-1 plan listed four admin service test files; the tests are in `tests/lib/services/admin.test.ts` and `tests/lib/validation/admin.test.ts`. The demo migration became `0009` (plan said `0008`).

### Migrations added
- `0007_admin.sql` (`admin_overview_stats`, `delete_modifier_group_tx`), `0008_event_log_index.sql`, `0009_demo.sql` (trigger replaced, `demo_restore_seed`, `demo_open_seed_table`, `purge_expired_sandboxes`, `reset_demo_tenant_tx`, `create_sandbox_tenant_tx`), `0010_demo_guards.sql` (`is_demo` guard in `demo_restore_seed` and `demo_open_seed_table`). All service_role only and in the lockdown discovery list.

### Known limitations / TODO for later phases
- Print layout checked by measuring the rendered sheet (100 mm cards, 55 mm QR), not on a physical printer.
- Event log pages forward only ("Régebbiek" / back to newest).
- The landing reset is open to any visitor (rate limited); acceptable for the demo project only.
- Browser checks during development ran against another session's dev server on :3000 serving the same working tree.

### How to verify manually
1. `npm run db:migrate` → "Nothing to apply"; `npm run db:seed`.
2. `/` → scan the Table 1 QR with a phone, order; click "Pincér" → approve; "Konyha" shows the ticket.
3. "Demó adatok visszaállítása" → confirm → orders gone, Table 1 open with QR ordering, logged-in staff still logged in.
4. Wizard: name → slug → PIN → final screen; "Admin belépés" with the PIN; scan the new QR, order, approve in the sandbox's waiter view. Korzó data never appears there.
5. Admin (PIN 1111): Étlap / Asztalok & QR (QR dialog, PNG downloads, "QR-kártyák nyomtatása") / Személyzet / Beállítások / Áttekintés (Ma / Tegnap / Elmúlt 7 nap) / Eseménynapló (filters, "Régebbiek").
6. KDS: switch to "Rendelésenként", reload → no "Oszlopok" flash.

## UI audit — 2026-12-15

### Built
- Whole-app audit per `docs/phases/ui-audit.md` (guest, staff login, waiter, handover sheet, KDS + print ticket, admin + QR print, landing); fixes only for FAIL rows, no behavior or feature change.
- Route loading/error boundaries added: guest `t/[qrToken]`, `staff/login`, `staff/waiter` (covers the handover page), `staff/kitchen` and `staff/bar` error. Shared in `src/components/ui/route-states.tsx`; strings in `hu.routeStates`.

### Decisions (with reason)
- **U1 Touch targets**: guest ≥ 44 px, KDS ≥ 48 px, PIN pad ≥ 56 px (unchanged, 64 px), and **every waiter control ≥ 44 px** (user decision: waiters use phones while walking). Sheet/dialog close buttons keep their 28 px look and get an invisible `::after` hit area (44 px; 48 px on the KDS sold-out sheet). Switch rows get a ≥ 44 px label.
- **U2 One primary per view**: waiter per-row actions ("Felszolgálva", "Jóváhagyás", "Intézve") are outline buttons with a semantic border; "Új tétel felvétele" stays the single primary in the workspace.
- **U3 Selected-state convention** (user decision): filled `bg-primary` for a selected chip/radio (zones, reasons, wizard step, overview range) is kept app-wide; only the checkout payment method uses outline + `border-primary ring-2`, because it sits next to the primary confirm button.
- **U4 Contrast**: KDS `--danger`/`--destructive` `#dc2626` → `#f87171` (3.6:1 → ≥ 4.9:1 on cards and the destructive button). Focus rings at 50% now ≥ 3:1: KDS `--ring` `#e4e4e7`, guest `--ring` `#18181b` (user decision, neutral). The guest sold-out row is dimmed with `text-muted-foreground` instead of `opacity-60` (description was ~2.4:1).
- **U5 Justified grep hits**: `from-/to-` hits are tw-animate `slide-in-from-*`/`slide-out-to-*` classes; `rounded-full` only on PIN dots, the live dot and the switch; raw hex outside `globals.css` only in the canvas PNG card (`lib/admin/qr-card.ts`, canvas cannot read CSS variables) and the print page background in `print-cards.tsx` (user decision: keep).
- **U6 Copy**: wizard title "Új teszt-étterem létrehozása" (was "… (SaaS teszt)"), matching "Teszt-étterem, 24 óra után automatikusan törlődik."
- **U7 TabsList height**: shadcn's `group-data-horizontal/tabs:h-8` overrode plain `h-*`, so the guest cart tabs and checkout tabs stayed 32 px; heights are now set with the same variant (`group-data-horizontal/tabs:h-14` / `h-12`).

### Grep counts (before → after)
- gradients 0 → 0; purple/violet/indigo/fuchsia 0 → 0; shadow-lg/xl/2xl 0 → 0; backdrop-blur 0 → 0; emoji 0 → 0; hardcoded UI strings 0 → 0.
- `from-/via-/to-` 20 → 20 (all animation classes, justified); `rounded-xl+/full` 4 → 4 (justified); raw hex outside the token file 6 → 6 (justified, U5).

### Deviations from CLAUDE.md
- None.

### Migrations added
- None.

### Known limitations / TODO for later phases
- Browser checks ran on `next start` of the fresh build (port 3002), because another session's `next dev` held the folder's dev lock. With empty demo data the KDS ticket cards, late timer, undo toast, checkout dialog and handover page were checked by code and computed tokens, not rendered with live orders.
- Guest route error boundary is Hungarian only (the language cookie is not available to a client error boundary).

### How to verify manually
1. Guest at 390 px: close buttons on the item/cart/call sheets react when tapped just outside the X; the cart tab bar is 56 px; sold-out rows are grey but readable; Tab shows a dark focus ring.
2. Waiter at 390 px and 1280 px: the workspace has one filled button ("Új tétel felvétele"); ready/pending rows and the drawer use outline buttons; nothing is shorter than 44 px; checkout method selection shows a ring, not a filled button.
3. KDS at 1024 × 768: view toggle 48 px; a late ticket timer and "Sztornó" text are light red; "Visszavonás" in the toast is 48 px tall; Tab shows a light ring.
4. Throttle the network and navigate to the guest, login and waiter routes → skeletons; force a server error → Hungarian error with "Újra".
