Phase 2 — Mobile-First Guest Menu & Idempotent Ordering (/r/[slug]/t/[qrToken]).

Read CLAUDE.md and DECISIONS.md, inspect existing code. Plan first, list open questions, wait for approval.

Scope:
1. Realtime plumbing: implement src/lib/realtime/emit.ts (server-only emitSync(topics), decide per CLAUDE.md §3.3 and log the choice) and use-live-sync.ts (status indicator, debounced refetch, refetch on resubscribe/visibility/online, 15 s polling fallback). Small shared <LiveStatus/> component.
2. Guest access per CLAUDE.md §3.5 (portable QR board concept): guests never open sessions. Browsing always works. If there is no open session with qr_ordering_enabled = true, hide ordering, table orders and service calls, and show the calm banner "Rendeléshez szólj a pincérnek." In waiter_approval mode with an open QR-enabled session, issue gf_guest on page load so every guest at the table sees shared orders and can call the waiter before ordering. In pin_required mode, issue gf_guest only after the PIN dialog (rate limited). Disabling QR ordering or closing the session invalidates guest sessions; the guest UI then falls back to browse-only on the next sync.
3. Menu UI (Warm Editorial theme): sticky header (restaurant name, table label, HU | EN toggle persisted in a cookie), horizontal scrollable category tabs with scroll-spy, allergen exclusion filter (EU-14, with the cross-contamination note), editorial item rows per CLAUDE.md §8, "Elfogyott" state live via the menu topic.
4. Item bottom sheet: modifier groups with min/max validation, live price, merged allergen display, note (max 140 chars, counter), quantity stepper, "Kosárba · 4 290 Ft".
5. Cart drawer with two tabs: "Kosár" (edit/remove, coursing toggles per CLAUDE.md §5.3 shown only when applicable) and "Asztal rendelései" (all orders of this table session with per-item status labels, running subtotal, service fee preview line, live via session topic; requires gf_guest).
6. create_order_tx migration + service: idempotency_key (client generates UUID per submit attempt, reused on retry), server-side price/VAT/allergen/modifier snapshot from DB, availability check, coursing defaults, order status by ordering_mode, ticket_no, order_events rows, pings to staff + relevant KDS topics + session topic. Submit button disabled while pending; on network failure retry with the same key.
7. Service call sheet ("Pincért kérek", "Evőeszközt / szalvétát kérek", "Kérem a számlát"): one open call per reason per session, confirmation state "Jelezve a pincérnek", ping staff topic.
8. Tests: create_order_tx idempotency (same key twice → one order), unavailable item rejected, price tampering ignored (server price wins), coursing defaults (starter in cart / starter already in session / dessert held), guest cookie for session A cannot read session B, order rate limit, no session / QR disabled → order and service call rejected server-side, waiter_approval + QR-enabled session → second device gets gf_guest without ordering and sees the shared list. Extend lockdown test to the new RPCs.
9. Update DECISIONS.md.

Acceptance: works at 360–430 px; quality gate green; zero emojis/gradients.
Do NOT build KDS, waiter POS, or admin.
