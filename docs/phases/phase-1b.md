Phase 1B — PIN Auth, Revocable Sessions, Seed & Role Shells.

Read CLAUDE.md and DECISIONS.md, inspect the Phase 1A code. Plan first, list open questions, wait for approval.

Scope:
1. src/lib/auth/pin.ts: scrypt hashing/verification per CLAUDE.md §3.4 (self-describing format, timingSafeEqual), trivial-PIN check, uniqueness check helper (verify candidate PIN against all other active staff of the restaurant).
2. src/lib/auth/session.ts + guards: staff_sessions create/verify/revoke, HMAC token hashing with APP_SECRET, gf_staff cookie (HttpOnly, SameSite=Lax, Secure in production, 8h). requireStaff({ slug, roles }) enforcing session validity, active staff, restaurant match with URL slug, role matrix. revokeAllSessionsForStaff(staffId).
3. Rate limiting via check_rate_limit for login (5 failures / 5 min per ip+slug). Use the x-forwarded-for first hop (Vercel) with a safe local fallback.
4. /r/[slug]/staff/login: large PIN pad (4 dots, 0–9, backspace, mono digits, min 56px keys), restaurant name in header, Hungarian errors ("Hibás PIN.", "Túl sok próbálkozás. Próbáld újra X perc múlva."). After login redirect by role: admin → /r/[slug]/admin, waiter → /staff/waiter, kitchen → /staff/kitchen, bar → /staff/bar.
5. Protected shell pages (server-guarded, utilitarian or KDS theme as appropriate) for /r/[slug]/staff/waiter, /staff/kitchen, /staff/bar, /admin, each showing role, staff name, restaurant, and a "Kijelentkezés" action. Guest route /r/[slug]/t/[qrToken]: resolve token, show restaurant + table label placeholder, neutral 404 on unknown token.
6. scripts/seed.ts (idempotent; npm run db:seed): restaurant slug korzo-bisztro, name "Korzó Bisztró", is_demo = true, ordering_mode = 'waiter_approval', service_fee_pct 10. Staff: Admin 1111, Pincér 2222, Konyha 3333, Bár 4444 (trivial-PIN rule exempted for this demo seed only). 8 tables: zone "Belső tér" 1–5, zone "Terasz" 6–8, labels "Asztal N", CSPRNG qr_tokens generated once and kept stable on re-seed. Categories: Előételek & levesek (kitchen, starter), Főételek (kitchen, main), Desszertek (kitchen, dessert), Üdítők & kávék (bar, drink), Borok & sörök (bar, drink). 16 realistic Hungarian bistro items with HU/EN names and short descriptions, realistic 2026 Budapest bistro HUF prices, correct VAT (5% food and locally made non-alcoholic drinks, 27% alcohol and bottled/canned drinks), EU-14 allergen codes, no images. Modifier groups on at least 5 items (e.g. doneness, side choice, extra sauce with price delta, coffee milk choice, wine 1 dl/2 dl). One open table session on Table 1 with session_pin 4821 and qr_ordering_enabled = true (the demo board is "handed out"). Print the Table 1 guest URL at the end.
7. Tests: pin hashing roundtrip + wrong PIN; uniqueness rejection; session revoke on deactivate; expired session rejected; cross-tenant (staff of tenant A requesting /r/B guard → denied); role mismatch denied; rate limit after 5 failures. Extend the lockdown test automatically (it should already cover new tables).
8. Update DECISIONS.md.

Acceptance: quality gate green; seed runs twice without duplicates; all role logins work in the browser.
Do NOT build menu, ordering, KDS, POS, or admin features.
