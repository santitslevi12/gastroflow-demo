---
description: Run the next GastroFlow phase (reads DECISIONS.md, loads docs/phases/<phase>.md, stops at the manual checkpoint)
argument-hint: "[optional phase id, e.g. 2 or 4B]"
---

You are continuing the GastroFlow build. Phase order: 1A, 1B, 2, 3, 4A, 4B, 5.

1. Determine the phase to run:
   - If an argument was given ($ARGUMENTS), use that phase id.
   - Otherwise read DECISIONS.md, find the last "## Phase <id>" entry, and pick the next phase in the order above. If the last phase has no DECISIONS.md entry or `git status` shows uncommitted work from it, STOP and tell me what is unfinished instead of starting a new phase.
   - If all phases are done, say so and stop.
2. Tell me in one line which phase you are starting, then read `docs/phases/phase-<id lowercase>.md` and execute it exactly as written, including its "plan first, wait for my approval" step. CLAUDE.md remains binding.
3. After implementation, run the full quality gate (typecheck, lint, vitest, build). If the phase built or changed UI (phases 2, 3, 4A, 4B, 5), also run the automated grep part of `docs/phases/ui-audit.md` and report the counts; fix only clear violations.
4. Update DECISIONS.md for this phase.
5. STOP. Do not start the next phase and do not commit. End with:
   - a short summary of what was built,
   - any migrations I must apply or that you applied,
   - the reminder: "Végezd el a kézi checklistet az útmutatóban, utána írd: Commit this phase."
