-- GastroFlow 0008: keyset index for the admin event log (Phase 5, step 2).
--
-- The Eseménynapló pages through one restaurant's events newest first with a
-- (created_at, id) cursor. 0007 was already applied when this was added, so it
-- gets its own file (migrations are append-only).

create index order_events_log_idx on public.order_events (restaurant_id, created_at desc, id desc);
