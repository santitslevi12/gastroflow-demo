Phase 4A — Waiter POS & Live Service Operations (/r/[slug]/staff/waiter).

Read CLAUDE.md and DECISIONS.md, inspect existing code. Plan first, list open questions, wait for approval.

Scope:
1. RPCs + services: open_table_session_tx (random 4-digit session_pin via CSPRNG, partial unique index respected, qr_ordering_enabled parameter), set_qr_ordering_tx (toggle on an open session; disabling revokes guest sessions and pings the session topic), approve_order_tx / reject_order_tx (reject requires reason; rejected orders never reach KDS), fire_course_tx for course-level firing ("Főétel indulhat" / "Desszert indulhat"), transfer_table_tx (only to a free active table; moves the session; guest sessions follow; old QR stops showing the session), mark served via transition_item_status_tx, resolve service call. All with order_events + pings.
2. Waiter layout (Utilitarian theme), phone-first but good on tablet:
   - Live notification strip + drawer: open service calls ("Intézve"), pending guest orders with item summary ("Jóváhagyás" / "Elutasítás"), ready items from kitchen and bar ("Felszolgálva"). Newest first, counts in the strip, subtle chime option.
   - Zone filter (Összes / per zone from data) and table grid with clear states: Szabad, Nyitott, Jóváhagyásra vár, Kész tétel, Hívás, Fizetés folyamatban. Show running total and elapsed time on open tables.
3. Opening a table follows the greeting flow: "Asztal nyitása" dialog asks "Hogyan rendelnek?" with two large choices, "Pincér veszi fel" (QR off) and "QR-tábla kiadva" (QR on). The table grid shows a small QR indicator on tables with a board out; when closing a session, remind "Vidd vissza a QR-táblát" if QR was on.
   Table detail workspace: label, QR ordering switch ("QR-rendelés"), session PIN (large mono, tap to show/hide; relevant only in pin_required mode), duration, running total, items grouped by course with statuses, course fire buttons only when held items exist, "Átültetés" dialog listing free tables, "Új tétel felvétele".
4. Manual POS entry: fast picker (category chips + search + recent/popular items), reuse the guest modifier sheet logic in a staff-themed variant, cart, submit via create_order_tx with source = waiter (status active, same idempotency + coursing rules). Target: a simple item in 3–4 taps.
5. Tests: open session twice → one session; approve/reject flows; transfer to occupied table rejected; course fire affects only that session and course; cross-tenant and role guards.
6. Update DECISIONS.md.

Payments/checkout are NOT in this phase: leave a disabled "Fizetés" button with tooltip "Következő fázis".
Do NOT build admin or landing.
