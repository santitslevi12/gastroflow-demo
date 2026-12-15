# GastroFlow

Multi-tenant restaurant service layer that runs next to an existing fiscal POS: QR guest ordering, kitchen/bar KDS, waiter POS, split-bill helper and an admin area. It is not a cash register and issues no receipts or invoices; the payment document is an informational handover sheet.

`CLAUDE.md` is the engineering constitution; `DECISIONS.md` logs every phase.

## Stack

Next.js (App Router, TypeScript strict), React Server Components and Server Actions, Tailwind CSS + shadcn/ui, Zod, Supabase (PostgreSQL + Realtime Broadcast), Vitest. Versions are pinned in `package.json`.

## Setup

1. Node.js ≥ 22.12.
2. `npm install`
3. Create `.env.local` (never commit it):

   | Name | Purpose |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key; used in the browser only to subscribe to Broadcast pings |
   | `SUPABASE_SECRET_KEY` | Secret key; all database access (server only) |
   | `SUPABASE_DB_URL` | Postgres connection string (session pooler) for migrations, seed and tests |
   | `APP_SECRET` | 32+ byte random string; HMAC pepper for session tokens |
   | `NEXT_PUBLIC_APP_URL` | Public base URL, used in QR codes |

4. `npm run db:migrate` applies `supabase/migrations/*.sql` in order (each file in its own transaction, recorded in `schema_migrations`).
5. `npm run db:seed` creates or refreshes the demo tenant "Korzó Bisztró" (idempotent).
6. `npm run dev` and open `http://localhost:3000`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` | Route type generation + `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` (`npx vitest run`) | Unit, integration (against the dev Supabase project) and security tests |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Seed the demo tenant |

Quality gate for every change: `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run build`.

## Demo

The landing page (`/`) shows the live Korzó Bisztró demo: the Table 1 QR code (guest ordering), one-click logins for Pincér / Konyha / Bár / Admin, "Demó adatok visszaállítása", and the "Új étterem létrehozása (SaaS teszt)" wizard, which creates an isolated sandbox tenant that is deleted after 24 hours. Demo features work only for restaurants with `is_demo = true`, checked on the server. The demo project must never hold real data; pilot restaurants run in a separate Supabase project.

## Security model (summary)

- **Server-only data layer.** All reads and writes go through `src/lib/services/*`, called from Server Components, Server Actions and Route Handlers with the secret key. The browser never queries tables or calls RPCs.
- **Database lockdown.** RLS is enabled on every table with no policies; `anon` and `authenticated` have no grants on tables, sequences or functions; every function is `security invoker` with a pinned `search_path` and is executable only by `service_role`. `tests/security/anon-lockdown.test.ts` discovers every table and function and proves the publishable key is refused.
- **Tenant isolation.** Composite foreign keys `(restaurant_id, id)`; the restaurant always comes from the verified session or QR token, never from client input.
- **Staff auth.** 4-digit PINs hashed with scrypt; HttpOnly session cookie whose token is stored only as an HMAC; DB-backed rate limits; sessions revoked on deactivation, PIN change and role change.
- **Guests.** Unguessable per-table QR tokens; ordering only in a staff-opened, QR-enabled session; in `waiter_approval` mode nothing reaches the kitchen without waiter approval.
- **Realtime.** Broadcast payloads are only `{ type: "sync", ts }`; clients refetch from authenticated endpoints.
- **Audit log.** `order_events` is append-only (trigger). The only direct delete path is the demo reset: a transaction-local flag naming the restaurant, honoured only when that restaurant has `is_demo = true`.
