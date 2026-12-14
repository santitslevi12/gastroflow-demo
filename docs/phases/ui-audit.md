UI audit for the pages touched in the current phase. Do not change behavior, data flow, or remove any feature. Plan first: produce the audit table, then wait for my approval before fixing.

1. Run automated checks and report counts per file:
   - grep src/ for: bg-gradient, from-, via-, to- color stops, purple|violet|indigo|fuchsia, shadow-lg|shadow-xl|shadow-2xl, backdrop-blur, rounded-xl|rounded-2xl|rounded-3xl|rounded-full (allowed only on avatars/toggles/pills you justify), raw hex colors outside the theme token file, emoji code points (regex over \p{Extended_Pictographic}), hardcoded user-facing strings outside src/lib/i18n.
   - Target: every count = 0 or explicitly justified.
2. Manual review checklist, one row per page with PASS/FAIL and evidence:
   - No card nested inside a card; hierarchy uses dividers and spacing.
   - Every price, quantity, timer, ticket number, and numeric table column uses tabular-nums; prices formatted via the shared hu-HU formatter.
   - Max 1–2 badges per row; badges only for functional state.
   - Primary action per screen is visually unique (one primary button per view).
   - Touch targets: guest ≥ 44px, KDS ≥ 48px, PIN pad ≥ 56px.
   - Loading (skeleton), empty, and error states exist and are in Hungarian.
   - Hungarian copy uses the CLAUDE.md §9 glossary; no marketing tone, no English leftovers, correct accents.
   - Layout verified at 390px and 1280px (KDS at 1024px landscape): no horizontal scroll, no clipped text, no overlapping sticky elements.
   - Contrast meets WCAG AA; focus rings visible.
3. Fix only FAIL items with the smallest change, rerun the greps, then run the quality gate. Summarize before/after counts.
