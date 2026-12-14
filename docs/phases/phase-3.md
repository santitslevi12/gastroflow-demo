Phase 3 — Kitchen & Bar KDS (/r/[slug]/staff/kitchen and /r/[slug]/staff/bar).

Read CLAUDE.md and DECISIONS.md, inspect existing code. Plan first, list open questions, wait for approval.

Scope:
1. RPCs + services: transition_item_status_tx (state machine and undo windows per CLAUDE.md §5.4, expected_version optimistic locking, GF_STALE), void_order_item_tx (partial void per §5.5, reason required, records whether started), fire_course_tx for single-item "Indítás most". All write order_events and ping the KDS topic, staff topic, and session topic.
2. Reusable KDS board component with station prop, Industrial Dark theme, server-fetched data refreshed via useLiveSync on gf:{rid}:kds:{station}. Shows only fired items of active orders for that station; held items in a muted "Várakoztatva" section with "Indítás most".
3. Two switchable views (persist choice in localStorage with try/catch): "Oszlopok" (Várakozik / Készül / Kész) and "Rendelésenként" (tickets grouped by order: table label, ticket_no, source, elapsed). Ticket shows quantity (active_qty), item name in Hungarian, modifiers as compact lines, note in a high-contrast callout, allergen codes as one small badge.
4. Timers: live elapsed mm:ss from fired_at, 4–6px top status bar using restaurant kds_warn_minutes / kds_late_minutes.
5. Header: station title, active ticket count, live clock, <LiveStatus/>, "Hang bekapcsolása" button (unlocks Web Audio; short chime on new fired items; visual flash of the new ticket for 2 s), Screen Wake Lock toggle with graceful fallback message, "Kifogyott tételek" drawer button, "Kijelentkezés".
6. Actions: one large primary button per item/ticket ("Elkezdem" → preparing, "Kész" → ready), min 48px; every transition shows a 5 s "Visszavonás" toast; "Sztornó" only inside the "…" menu → dialog with quantity selector and required reason.
7. "Kifogyott tételek" drawer: this station's menu items with search and instant is_available toggles, pings menu topic.
8. Kitchen ticket print: per-order print button using @media print (narrow 80 mm friendly layout, black on white, large table label and ticket number).
9. Tests: allowed/forbidden transitions, stale version, undo window expiry, partial void math, void blocked when paid (stub allocation in test), station isolation (bar cannot transition kitchen items), role guard.
10. Update DECISIONS.md.

Acceptance: tablet landscape ≥1024 px usable by touch; quality gate green.
Do NOT build waiter POS or admin.
