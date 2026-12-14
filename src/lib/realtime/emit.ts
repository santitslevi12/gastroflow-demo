import "server-only";

/**
 * Server-side sync ping after a successful commit (CLAUDE.md §3.3).
 *
 * Typed stub until the realtime phase. The choice between this helper and
 * `realtime.send()` inside RPCs is made then and logged in DECISIONS.md.
 */
export async function emitSync(topics: readonly string[]): Promise<void> {
  void topics;
  throw new Error("emitSync is not implemented yet (realtime phase).");
}
