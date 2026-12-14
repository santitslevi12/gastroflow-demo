# GastroFlow — Engineering Constitution

Multi-tenant restaurant platform: QR guest ordering, Kitchen/Bar KDS, Waiter POS, split bill, admin.
This file is the single source of truth. If a phase prompt conflicts with this file, this file wins — stop and ask.

---

## 0. How to work in this repo

- **One phase at a time.** Build only what the current phase prompt asks for. Do not scaffold future phases.
- **Plan first.** Every phase starts in Plan Mode: read this file, `DECISIONS.md`, and the relevant code; then present a plan with (a) files to create/change, (b) migrations, (c) tests, (d) open questions. Wait for approval before editing.
- **Ambiguity:** ask. If the user is unavailable, choose the safer/simpler option and log it in `DECISIONS.md`.
- **Verify, don't recall.** Library APIs change. Check current official docs (Next.js, Supabase, shadcn/ui, Tailwind) for anything version-sensitive. The pinned versions in `package.json` are authoritative.
- **Quality gate (end of every phase, all must pass):** `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run build`. Never weaken, skip, or delete a test, and never disable a lint/TS rule to make the gate pass. Fix the cause.
- **Secrets:** never commit `.env.local`, never print secret values in output, never hardcode keys.
- **Git:** commit at the end of each phase with message `phase-<id>: <summary>` (only when the user asks or approves).
- **DECISIONS.md:** at the end of every phase append an entry (see §12).

### Language policy
- Code, comments, identifiers, schema, migrations, tests, docs, commit messages: **English**.
- All user-facing UI text: **natural, idiomatic Hungarian with correct accents** (ő, ű, á, é, í, ó, ö, ú, ü). Guest menu additionally has a HU/EN toggle.
- Keep all UI strings in `src/lib/i18n/` dictionaries (`hu.ts`, `en.ts` for guest; staff/admin are Hungarian-only but still centralized). No hardcoded UI strings in components.

---

## 1. Product positioning (affects copy and features)

- GastroFlow is a **lightweight, zero-hardware service layer** next to an existing fiscal POS: order taking, KDS, service flow, payment split helper.
- It is **NOT** a cash register, NOT a receipt/invoice issuer, NOT an NTAK data provider.
- The payment document is named **"Pénztári átadólap"** (secondary title "Fizetési összesítő") and always carries this footer verbatim:
  "Tájékoztató pénztári átadólap. Nem minősül nyugtának, számlának vagy hivatalos NTAK-bizonylatnak — a meglévő pénztárgépben történő rögzítést segíti."
- The string "NTAK" may appear **only** in that footer. Nowhere else in UI, routes, or names.

---

## 2. Stack

- Next.js (App Router, TypeScript `strict`), React Server Components, Server Actions / Route Handlers.
- Tailwind CSS + shadcn/ui + lucide-react. Zod for every input boundary.
- Supabase: PostgreSQL + Realtime **Broadcast only** (no `postgres_changes`).
- Vitest for unit + integration tests.
- Deploy: Vercel (functions region close to the Supabase region, e.g. Frankfurt).
- Exact versions are pinned (no `^`/`~`) in Phase 1A and recorded in `DECISIONS.md`.
- Fonts via `next/font/google`: `Plus Jakarta Sans` (UI) and `JetBrains Mono` (timers, PINs, order numbers), **both with `subsets: ['latin', 'latin-ext']`** (required for ő/ű).

### Environment variables
| Name | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | client+server | Project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | client+server | Publishable (or legacy anon) key. Used in the browser ONLY for Realtime Broadcast subscriptions. |
| `SUPABASE_SECRET_KEY` | server only | Secret (or legacy service_role) key. All DB access. |
| `SUPABASE_DB_URL` | scripts only | Postgres connection string (session pooler) for migrations/seed/tests. |
| `APP_SECRET` | server only | 32+ byte random string; HMAC pepper for token hashing. |
| `NEXT_PUBLIC_APP_URL` | client+server | Public base URL, used to build QR links. |

Validate env with Zod at startup (`src/lib/env.ts`), separate server and public schemas.

---

## 3. Security architecture (NON-NEGOTIABLE)

### 3.1 Server-only data layer
- All reads and writes go through `src/lib/services/*`, called only from Server Components, Server Actions, or Route Handlers.
- The admin Supabase client lives in `src/lib/supabase/admin.ts`, starts with `import 'server-only'`, and uses `SUPABASE_SECRET_KEY`. Every module under `src/lib/services`, `src/lib/auth`, `src/lib/supabase/admin.ts` imports `'server-only'`.
- The browser never queries tables or calls RPCs. The only browser Supabase usage is `src/lib/supabase/realtime-client.ts` (publishable key, Broadcast subscribe only).

### 3.2 Database lockdown
- RLS **enabled on every table** in `public`, with **no policies** (default deny).
- In migrations: `revoke all on all tables, sequences, functions in schema public from anon, authenticated;` and `alter default privileges in schema public revoke all on tables, sequences, functions from anon, authenticated;` (and from `public` for functions).
- Explicitly `grant all on all tables, sequences in schema public to service_role` and the matching `alter default privileges ... to service_role` (the project may be created with "Grant API access to new tables automatically" OFF, so never rely on implicit grants).
- Every SQL function: `revoke execute ... from public, anon, authenticated; grant execute ... to service_role;` and `set search_path = public, pg_temp`. Functions are `security invoker` unless a documented reason exists.
- Negative tests (§10) must prove anon/publishable access is denied for tables AND RPCs.

### 3.3 Realtime: Broadcast ping pattern
- Topics (string format is fixed):
  - `gf:{restaurantId}:staff` — waiter/admin surfaces
  - `gf:{restaurantId}:kds:kitchen` and `gf:{restaurantId}:kds:bar`
  - `gf:{restaurantId}:session:{tableSessionId}` — guest table view
  - `gf:{restaurantId}:menu` — availability changes
- Payload is exactly `{ "type": "sync", "ts": <epoch ms> }`. **Never** put names, prices, items, PINs, or amounts in a broadcast.
- Pings are sent **server-side after a successful commit** through one helper `emitSync(topics: string[])` (or `realtime.send()` inside the RPC if verified against current Supabase docs — decide once, log in DECISIONS.md).
- Pings are **untrusted** (public channels can be spoofed). A ping only triggers a debounced (≥300 ms) refetch from an authenticated server endpoint. Refetch must be cheap and idempotent.
- Client hook `useLiveSync(topic, refetch)`:
  - status indicator: "Élő kapcsolat" / "Kapcsolat megszakadt — újracsatlakozás…"
  - full refetch on (re)subscribe, on `visibilitychange` → visible, and on `online`
  - background polling every 15 s as fallback (always on; cheap)

### 3.4 Staff authentication
- Login: 4-digit PIN on `/r/[slug]/staff/login`. No usernames.
- PIN storage: `crypto.scrypt` (Node built-in) with per-user random 16-byte salt, stored as one self-describing string (`scrypt$N$r$p$saltB64$hashB64`). Compare with `timingSafeEqual`. **No Argon2 or native modules.**
- Login lookup: load active staff of that restaurant (bounded, small) and verify each hash.
- PIN uniqueness: on create/update, server verifies no other active staff in the same restaurant matches the new PIN. Reject trivial PINs (`0000`, `1234`, all-same digits) except in seed data for the demo tenant.
- Sessions: table `staff_sessions`. Cookie holds a random 32-byte token; DB stores `HMAC-SHA256(APP_SECRET, token)`. Cookie: `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/`, 8-hour expiry. Cookie name `gf_staff`.
- Revocation: deactivating a staff user or changing their PIN revokes all their sessions immediately. Logout revokes the current session.
- Every protected request calls `requireStaff({ slug, roles })` which: loads session by token hash → checks not expired/revoked → staff active → **session.restaurant_id === restaurant resolved from URL slug** → role allowed. Otherwise redirect to login (pages) or 401/403 (actions).
- Role matrix: `admin` → all staff surfaces; `waiter` → waiter; `kitchen` → kitchen KDS; `bar` → bar KDS.

### 3.5 Guest access
- **Service concept — portable QR boards.** QR codes are NOT stuck on tables. Each table has its own small wooden board with that table's QR code, kept at the waiter station. The waiter greets the guests and asks whether they want to order from their phones or have the waiter take the order. Only if they choose phones does the waiter place the board on the table and enable QR ordering for the session. The waiter takes the board back when the table is closed. The board QR is static per table (`tables.qr_token`).
- Guest URL: `/r/[slug]/t/[qrToken]` only. `qrToken` is 22+ chars from a CSPRNG (base64url). **No table-number fallback route.** Unknown token → neutral 404 page.
- **Sessions are opened only by staff** (never by a guest request). `table_sessions.qr_ordering_enabled` (default false) is set by the waiter when handing out the board ("QR-tábla kiadva") and can be toggled later.
- A guest URL always allows **browsing the menu**. Ordering, the shared "Asztal rendelései" view, and service calls are available only when the table has an open session with `qr_ordering_enabled = true`. Otherwise show a calm banner: "Rendeléshez szólj a pincérnek."
- `gf_guest` cookie (HttpOnly, scoped to one `table_session_id`, DB table `guest_sessions`, token HMAC-hashed). Closing the session or disabling QR ordering invalidates all its guest sessions.
- `waiter_approval` mode: when the session is open and QR-enabled, the server issues `gf_guest` **on page load**, so every guest at the table can see shared orders and call the waiter before ordering themselves. Guest orders are `pending_approval` until a waiter approves them.
- `pin_required` mode (stricter alternative, e.g. for venues using fixed table stickers): browsing is free; `gf_guest` is issued only after the guest enters the session PIN once (rate limited).
- Residual risk, accepted for MVP: a person who photographed a board earlier can reach the same table's session only while it is open and QR-enabled, and in `waiter_approval` mode cannot get anything to the kitchen without waiter approval. Lost or misused boards: "QR újragenerálása" in admin.
- A guest can never see other tables, revenue, staff, or PINs.

### 3.6 Tenant isolation
- Every tenant-owned table has `restaurant_id`. Child tables reference parents with **composite FKs** `(restaurant_id, parent_id) → parent(restaurant_id, id)`, so cross-tenant references are impossible at the DB level.
- Every service function takes `restaurantId` from the verified session/token — **never** from client input.
- Never trust client-sent `restaurant_id`, `role`, `staff_id`, prices, VAT rates, totals, or allocations. The server recomputes everything from DB state.

### 3.7 Rate limiting (DB-backed, works on serverless)
- Table `rate_limits(bucket_key text primary key, window_start timestamptz, attempts int)` + RPC `check_rate_limit(p_key, p_max, p_window_seconds) returns boolean` (atomic upsert).
- Staff login and guest PIN: max 5 failed attempts / 5 min per `ip + slug` (and per `ip + qrToken` for guest PIN). Successful login resets. Show calm Hungarian message with wait time.
- Guest order submit: max 6 orders / 10 min per guest session or ip+table; service calls: 1 open call per reason per session.
- Demo wizard: max 3 tenants / hour per IP and a global cap of 25 active sandbox tenants.

### 3.8 Demo safeguards
- `restaurants.is_demo boolean default false`. Quick-login, demo reset, and the landing-page launcher work **only** where `is_demo = true` — enforced server-side, not by slug comparison.
- Sandbox tenants from the "Új étterem létrehozása" wizard: `is_demo = true`, `expires_at = now() + 24h`; expired sandboxes are deleted by the demo reset action and lazily on landing-page load.
- Production pilot restaurants run in a **separate Supabase project**; the demo project never holds real data.

---

## 4. Data model (reference schema)

Conventions: `uuid` PKs (`gen_random_uuid()`), `timestamptz` everywhere, `created_at default now()`, `updated_at` via trigger, money as `integer` HUF (gross, VAT-inclusive), soft-delete via `is_active` for menu/tables/staff (never hard-delete referenced rows). Every child table has `unique (restaurant_id, id)` to support composite FKs.

- `restaurants`: id, slug (unique, `^[a-z0-9-]{3,40}$`), name, ordering_mode (`pin_required`|`waiter_approval`), service_fee_pct numeric(4,2) check 0–15, business_day_cutoff_hour int default 4 check 0–11, timezone text default `Europe/Budapest`, kds_warn_minutes int default 15, kds_late_minutes int default 25, is_demo bool, expires_at timestamptz null.
- `staff_users`: restaurant_id, name, role (`admin`|`waiter`|`kitchen`|`bar`), pin_hash, is_active.
- `staff_sessions`: restaurant_id, staff_id, token_hash unique, expires_at, revoked_at, last_seen_at.
- `tables`: restaurant_id, number int, label, zone, capacity, qr_token unique, is_active; `unique (restaurant_id, number)`.
- `table_sessions`: restaurant_id, table_id, status (`open`|`paying`|`closed`), session_pin text (server-only, shown to staff), qr_ordering_enabled bool default false, opened_by_staff_id null, opened_at, closed_at; partial unique index `(table_id) where status in ('open','paying')`.
- `guest_sessions`: restaurant_id, table_session_id, token_hash unique, expires_at.
- `categories`: restaurant_id, name_hu, name_en, station (`kitchen`|`bar`), default_course (`drink`|`starter`|`main`|`dessert`), sort_order, is_active.
- `menu_items`: restaurant_id, category_id, name_hu, name_en, description_hu, description_en, price_huf int > 0, vat_rate smallint check in (5, 27), allergens text[] (EU codes, §5.6), is_available, image_url null, sort_order, is_active.
- `modifier_groups`: restaurant_id, menu_item_id, name_hu, name_en, min_select int, max_select int, sort_order.
- `modifier_options`: restaurant_id, group_id, label_hu, label_en, price_delta_huf int (may be 0 or negative but final unit price > 0), allergens text[], sort_order, is_available.
- `orders`: restaurant_id, table_session_id, ticket_no int (per restaurant, increments; shown as "#12"), source (`guest`|`waiter`), created_by_staff_id null, status (`pending_approval`|`active`|`rejected`|`completed`), consumption_mode (`dine_in`; `takeaway` reserved, not exposed in MVP), idempotency_key, approved_by_staff_id null, approved_at null, created_at; `unique (restaurant_id, idempotency_key)`.
- `order_items`: restaurant_id, order_id, table_session_id (denormalized), menu_item_id, name_hu_snapshot, name_en_snapshot, station, course, course_status (`held`|`fired`), fired_at, item_status (`queued`|`preparing`|`ready`|`served`|`cancelled`), quantity int > 0, cancelled_quantity int default 0 check `0 ≤ cancelled_quantity ≤ quantity`, unit_price_huf (base + modifiers, snapshot), vat_rate (snapshot), modifiers_snapshot jsonb, allergens_snapshot text[], note text (≤ 140 chars), version int default 1, created_at, started_at, ready_at, served_at.
- `order_events` (append-only): restaurant_id, order_id, order_item_id null, table_session_id, actor_type (`staff`|`guest`|`system`), actor_staff_id null, event_type, reason null, payload jsonb, created_at. A trigger raises on UPDATE/DELETE.
- `service_calls`: restaurant_id, table_id, table_session_id, reason (`waiter`|`cutlery`|`bill`), status (`open`|`resolved`), created_at, resolved_at, resolved_by_staff_id.
- `payments`: restaurant_id, table_session_id, method (`cash`|`card`|`szep_card`), status (`completed`|`refunded`), items_gross_huf, service_fee_huf, service_fee_waived bool, tip_huf, rounding_huf, total_huf, vat_breakdown jsonb, idempotency_key, created_by_staff_id, created_at, refunded_at, refunded_by_staff_id, refund_reason; `unique (restaurant_id, idempotency_key)`. Never deleted.
- `payment_allocations`: restaurant_id, payment_id, order_item_id, amount_huf int > 0.
- `rate_limits`, `schema_migrations` (see §3.7, §11).

Derived values (compute in SQL views or services, do not store redundantly):
- `active_qty = quantity - cancelled_quantity`; `line_gross = active_qty * unit_price_huf`
- `paid_huf(item) = sum(allocations of completed payments)`; `open_huf = line_gross - paid_huf` (must never be negative).

### Transactional RPCs (PL/pgSQL, one transaction each, `FOR UPDATE` on touched rows)
`create_order_tx`, `approve_order_tx`, `reject_order_tx`, `fire_course_tx`, `transition_item_status_tx`, `void_order_item_tx`, `open_table_session_tx`, `set_qr_ordering_tx`, `transfer_table_tx`, `close_table_session_tx`, `create_payment_tx`, `refund_payment_tx`, `check_rate_limit`. Each writes the matching `order_events` row(s). Each validates `restaurant_id` consistency for every referenced row. Each raises typed errors (`GF_<CODE>`) that services map to Hungarian messages.

---

## 5. Domain rules

### 5.1 Ordering modes
`pin_required` and `waiter_approval` as in §3.5. Guest ordering always requires an open, QR-enabled session opened by staff. Waiter-created orders are always `active` and work regardless of `qr_ordering_enabled`.

### 5.2 Station routing
Item station = its category's station (snapshotted on the order item).

### 5.3 Coursing (session-level)
- `drink` and `starter` → `fired` immediately.
- `main` → `held` by default **if** the cart OR the session's existing non-completed items contain a `starter` that is not yet `served`; otherwise `fired`. Guest/waiter can override with a toggle ("A főétel az előétel után induljon", default on when applicable).
- `dessert` → always `held` by default; toggle "Desszert azonnal indulhat".
- Firing: waiter buttons "Főétel indulhat" / "Desszert indulhat" fire all held items of that course in the session; KDS can fire a single held item ("Indítás most"). Firing sets `fired_at` and pings KDS.
- KDS work columns show only `fired` items of `active` orders; `held` items appear in a muted "Várakoztatva" section.

### 5.4 Item state machine (enforced in `transition_item_status_tx`)
| From | To | Who |
|---|---|---|
| queued | preparing | kitchen/bar (own station), admin |
| preparing | ready | kitchen/bar, admin |
| ready | served | waiter, admin |
| preparing | queued | undo window ≤ 10 s, same actor |
| ready | preparing | undo window ≤ 10 s, same actor |
| served | ready | waiter undo ≤ 10 s |
Optimistic locking: caller passes `expected_version`; mismatch → `GF_STALE` (UI refetches and shows "Időközben módosult — frissítettük."). Each transition increments `version` and sets the matching timestamp.

### 5.5 Voids (partial cancellation)
`void_order_item_tx(item_id, qty, reason)`; reason ∈ `guest_request`, `out_of_stock`, `wrong_order`, `kitchen_issue` (UI: "Vendég kérte", "Készlethiány", "Rossz rendelés", "Konyhai probléma"). Event payload records whether the item had started (`started_at is not null`). Cannot void quantity already covered by completed payments (refund first). When `cancelled_quantity = quantity`, status becomes `cancelled`.

### 5.6 Allergens
EU-14 codes: `gluten, crustaceans, eggs, fish, peanuts, soybeans, milk, nuts, celery, mustard, sesame, sulphites, lupin, molluscs`, with HU/EN labels in i18n. Item allergens = menu item ∪ selected modifier options (snapshotted). Allergen filter hides items containing excluded allergens and always shows a calm note: "A konyhában allergének keresztszennyeződése előfordulhat. Kérdés esetén szólj a pincérnek." Never claim "allergénmentes".

### 5.7 Availability (86)
`menu_items.is_available = false` → guest menu shows item dimmed with "Elfogyott", not orderable; server rejects orders containing unavailable items or options.

---

## 6. Money & Hungarian tax rules (`src/lib/money/calculator.ts`, pure, 100% unit-tested)

- All amounts are integer HUF. Menu prices are **gross** (VAT-inclusive). No floats in persisted values.
- Rounding helper `roundHalfUp(numerator, denominator)` on integers. No `Math.round` on floating money.
- **VAT summary** groups by rate (5, 27). For each group: `gross` = sum of group lines (+ allocated service fee portion), `net = roundHalfUp(gross * 100, 100 + rate)`, `vat = gross - net`. Compute per group, not per line.
- **Service fee** (`felszolgálási díj`): `fee = roundHalfUp(itemsGross * pct, 100)` unless waived; `pct` ≤ 15. Allocate the fee to VAT groups proportionally to their item gross (largest-remainder method so parts sum exactly). The fee is shown as its own line AND included per rate in the VAT summary.
- **Tip** (`borravaló`): separate line, outside the VAT summary.
- **Cash rounding** (cash method only, applied to the final payable incl. fee and tip): last digit 1–2 → down to 0; 3–4 → 5; 6–7 → 5; 8–9 → up to next 0. Store the difference in `rounding_huf`. Card/SZÉP: exact.
- **Split modes:** full table; by item/quantity; equal split of selected lines across N payers (`floor` share each, remainder to the last payer, deterministic).
- `create_payment_tx` re-validates allocations against `open_huf` under row locks; over-allocation → `GF_OVERPAY`.
- Refund marks the payment `refunded` with a required reason; its allocations stop counting toward `paid_huf`.
- Display: `Intl.NumberFormat('hu-HU')` → `4 290 Ft`, always `tabular-nums`.

---

## 7. Business day & analytics
"Ma" = from today's cutoff hour (restaurant timezone) to the next day's cutoff. Before the cutoff hour, "Ma" still means the previous business day. Implement once in `src/lib/time/business-day.ts` with tests (DST included).

---

## 8. Design system — Anti-Slop (MANDATORY)

### Hard bans
- No gradients (`bg-gradient-*`, `from-*`/`to-*` color stops).
- No purple, violet, indigo, fuchsia, or neon colors anywhere.
- No emojis in UI. Lucide icons only, 1.5px stroke, used sparingly for scannability.
- No heavy shadows or glassmorphism (`shadow-lg`, `shadow-xl`, `shadow-2xl`, `backdrop-blur-*` on surfaces). Use 1px borders and subtle surface contrast. `shadow-sm` allowed only on floating overlays (sheets, popovers).
- No card-inside-card. Flat hierarchy with `border-b` dividers and whitespace.
- No marketing fluff or fake stats ("Forradalmasítsd…", "Üdvözlünk a jövőben", "10x gyorsabb"). Dry, precise hospitality Hungarian.
- Radii: `rounded-md` (6px) buttons/inputs, `rounded-lg` (8px) panels/modals. Nothing rounder except avatars/toggles.
- Max 1–2 functional badges per row (status, allergen count).

### Surfaces
1. **Guest menu** `/r/[slug]/t/[qrToken]` — Warm Editorial: bg `#FAF9F6`, surface `#FFFFFF`, border `#E7E5E0`, text `#18181B` / secondary `#6B6860`, accent forest green `#1B4332` (hover `#143326`) for primary actions only. Horizontal editorial rows: text left, optional 88×88 `rounded-md` image right; missing/broken image → no placeholder box, text expands. Default seed has no images and must look complete.
2. **Waiter POS & Admin** — Utilitarian: bg `#F6F6F5`, surface `#FFFFFF`, border `#E4E4E7`, primary `#18181B` with white text. Semantic colors for operational state only: Free/Ready `#15803D` (tint `#F0FDF4`), Attention/Call/Pending `#B45309` (tint `#FFFBEB`), Urgent/Void `#B91C1C` (tint `#FEF2F2`). Dense, scannable, `p-3`/`p-4`.
3. **KDS** — Industrial dark: bg `#0E1013`, card `#171A1F`, border `#2A2F37`, text `#F4F4F5`; min 48px touch targets; 4–6px solid top status bar per ticket (green < warn, amber warn–late, red ≥ late). No glow.
4. **Landing `/`** — calm B2B product console, not a startup landing page.

Define colors as CSS variables / Tailwind theme tokens per surface; components use tokens, not raw hex.

### Typography & numbers
`tabular-nums` on every price, quantity, timer, ticket number, and table column with numbers. Mono font for timers, PINs, ticket numbers.

### Responsiveness & accessibility
Guest: 360–430 px first. Waiter: phone and tablet. KDS: tablet landscape ≥ 1024 px. Admin: desktop ≥ 1280 px, usable at 768 px. Visible focus rings, labels on all inputs, contrast ≥ WCAG AA, `prefers-reduced-motion` respected.

### States
Every async surface has Hungarian loading (skeleton, not spinner walls), empty, and error states with a retry action.

---

## 9. Hungarian UI glossary (use these exact terms)
Nyitott asztal · Szabad · QR-tábla kiadva · QR-rendelés · Rendeléshez szólj a pincérnek · Fizetés folyamatban · Asztal nyitása · Asztal lezárása · Átültetés · Főétel indulhat · Desszert indulhat · Várakoztatva · Várakozik · Készül · Kész · Kiadásra vár · Felszolgálva · Elkezdem · Visszavonás · Sztornó · Jóváhagyás · Elutasítás · Pincérhívás · Elfogyott · Kifogyott tételek · Tételenkénti fizetés · Egyenlő osztás · Teljes asztal · Készpénz · Bankkártya · SZÉP-kártya · Felszolgálási díj · Borravaló · Kerekítés · Végösszeg · ÁFA-összesítő · Nettó · ÁFA · Bruttó · Pénztári átadólap · Kosár · Asztal rendelései · Kijelentkezés.
Informal "te" form for guests ("Kérd a pincértől…"), neutral imperative for staff.

---

## 10. Testing requirements
- Vitest; tests under `tests/` mirroring `src/`. Integration tests hit the dev Supabase project via `SUPABASE_DB_URL`/secret key and clean up after themselves (use a throwaway tenant per test file).
- **Security (from 1A, extended each phase):** publishable key cannot SELECT/INSERT/UPDATE/DELETE any `public` table (assert error or zero rows AND that inserts fail) and cannot call any RPC. Add every new table/RPC to the list.
- **Auth (1B+):** wrong PIN, rate limit, revoked session, cross-tenant slug mismatch, role mismatch.
- **Money (4B):** VAT per group, fee allocation sums exactly, cash rounding table for every last digit 0–9, equal split remainders, overpay rejection, refund restoring open balance, concurrent payment attempts (one wins).
- **Domain:** coursing defaults, state machine allowed/forbidden transitions, stale version, partial void, idempotent order submit (same key → same order).

---

## 11. Project structure
```
src/app/                       routes (App Router)
src/components/{ui,guest,staff,kds,waiter,admin,landing}/
src/lib/env.ts
src/lib/supabase/{admin.ts,realtime-client.ts}
src/lib/auth/                  pin hashing, sessions, guards
src/lib/services/              one file per domain (orders, kds, tables, payments, menu, staff, demo)
src/lib/money/calculator.ts
src/lib/time/business-day.ts
src/lib/realtime/{topics.ts,emit.ts,use-live-sync.ts}
src/lib/i18n/{hu.ts,en.ts,allergens.ts}
src/lib/validation/            Zod schemas
supabase/migrations/NNNN_name.sql   (append-only; never edit an applied migration)
scripts/{migrate.ts,seed.ts}
tests/
DECISIONS.md
```
Migrations are applied with `npm run db:migrate` (`scripts/migrate.ts`, uses `SUPABASE_DB_URL`, records applied files in `schema_migrations`, each file in its own transaction). Seed: `npm run db:seed` (idempotent).

---

## 12. DECISIONS.md format
Append at the end of each phase:
```
## Phase <id> — <date>
- Built: …
- Decisions (with reason): …
- Deviations from CLAUDE.md (should be none; if any, why): …
- Migrations added: …
- Known limitations / TODO for later phases: …
- How to verify manually: …
```

---

## 13. Out of scope (do NOT build, do NOT suggest mid-phase)
AI chatbot or AI translation, upsell pop-ups, "Még egy kör" reorder, loyalty/gamification, happy hour or scheduled menus, COGS/menu engineering, online payment (Stripe/Barion/Apple Pay), review prompts of any kind (review-gating is prohibited permanently), table merging (`table_groups`), takeaway flow, ESC/POS printers, NTAK/POS integrations, `outbox_events`, `business_days` table, `tax_categories` table, Argon2/native modules, `postgres_changes` subscriptions.
