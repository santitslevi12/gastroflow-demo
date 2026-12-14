Phase 4B — Financial Engine (payment_allocations), Split Bill & "Pénztári átadólap".

Read CLAUDE.md (especially §6) and DECISIONS.md, inspect existing code. This phase handles money: be conservative. Plan first; in the plan include a worked numeric example for (a) mixed 5%/27% table with 10% service fee, (b) equal split of 8 000 Ft across 3 payers, (c) cash rounding of 12 343 Ft. Wait for approval.

Scope:
1. src/lib/money/calculator.ts — pure functions only: line totals, open balances, VAT summary per rate, service fee with largest-remainder allocation across VAT groups, tip, cash rounding table, the three split modes, deterministic remainder handling. No I/O. Exported types for a PaymentQuote.
2. Server quote endpoint/action: given a table session and a selection (full / item+quantity / equal split of selected lines with N and payer index), returns a PaymentQuote computed from DB state only.
3. create_payment_tx: idempotency_key, FOR UPDATE on involved order_items and existing allocations, re-validates open_huf, inserts payment + allocations + order_events, rejects over-allocation (GF_OVERPAY), sets session status 'paying' on first payment. refund_payment_tx: admin or waiter, required reason, marks refunded, writes events. close_table_session_tx: only when open_huf = 0 for all non-cancelled items; closes session, completes orders, invalidates guest sessions. All ping staff + session topics.
4. Checkout modal (Utilitarian theme) from the table workspace:
   - Mode tabs: "Teljes asztal", "Tételenkénti fizetés" (per-line quantity steppers showing remaining open amount), "Egyenlő osztás" (select lines, N payers, shows which payer number is being paid and the remaining payers).
   - Service fee line with "Elengedés" switch; optional tip input; method buttons Készpénz / Bankkártya / SZÉP-kártya; cash shows rounding line ("Kerekítés").
   - Clear totals block with tabular numbers; confirm button shows the exact amount ("Fizetés rögzítése · 12 345 Ft").
   - After each payment: remaining balance; when zero, primary action "Asztal lezárása".
5. "Pénztári átadólap" view per payment, printable with @media print (A6/80 mm friendly): restaurant, table, date/time (Europe/Budapest), method, itemized lines with quantities, service fee line, tip line, rounding line, ÁFA-összesítő table (Kulcs / Nettó / ÁFA / Bruttó for 5% and 27%, service fee included per rate), Végösszeg, and the exact footer text from CLAUDE.md §1. Also a session-level "Fizetések" list with refund action (reason dialog).
6. Tests (tests/money/*): every case listed in CLAUDE.md §10 Money, plus property-style checks (allocations always sum exactly; VAT net+vat = gross per group; no negative open balances), and an integration test firing two concurrent create_payment_tx calls for the same last open amount (exactly one succeeds).
7. Update DECISIONS.md including the worked examples.

Acceptance: quality gate green; the word "NTAK" appears only in the footer string (add a test that greps src/ for it).
Do NOT build admin or landing.
