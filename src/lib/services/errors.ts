import "server-only";

/**
 * Typed RPC errors (CLAUDE.md §4): PL/pgSQL raises 'GF_<CODE>: message'.
 * Services map the code to a UI-level result; the message never reaches the UI.
 */
export class GfError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GfError";
  }
}

const GF_CODE = /\b(GF_[A-Z_]+)\b/;

export function gfCodeOf(message: string | undefined | null): string | null {
  return message ? (GF_CODE.exec(message)?.[1] ?? null) : null;
}
