/**
 * Applies supabase/migrations/NNNN_*.sql in order (CLAUDE.md §11).
 *
 * - Each file runs in its own transaction together with its bookkeeping row.
 * - Applied files are recorded in public.schema_migrations (filename + sha256).
 * - Refuses to run if an applied file was changed or removed (append-only).
 * - A session advisory lock prevents concurrent runs.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { connectDb } from "./lib/db";

const MIGRATIONS_DIR = resolve(process.cwd(), "supabase", "migrations");
const FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;
// Arbitrary constant key for pg_advisory_lock ("gf_migrate").
const LOCK_KEY = 0x67666d69;

interface MigrationFile {
  filename: string;
  sql: string;
  checksum: string;
}

/** sha256 of the content with CRLF normalized, so Windows checkouts match. */
function checksumOf(content: string): string {
  return createHash("sha256").update(content.replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

function readMigrationFiles(): MigrationFile[] {
  const names = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort();
  for (const name of names) {
    if (!FILE_PATTERN.test(name)) {
      throw new Error(`Invalid migration filename "${name}" (expected NNNN_snake_case.sql).`);
    }
  }
  return names.map((filename) => {
    const sql = readFileSync(join(MIGRATIONS_DIR, filename), "utf8");
    return { filename, sql, checksum: checksumOf(sql) };
  });
}

async function main(): Promise<void> {
  const files = readMigrationFiles();
  const sql = connectDb({ max: 1 });

  try {
    await sql`select pg_advisory_lock(${LOCK_KEY})`;

    await sql.unsafe(`
      create table if not exists public.schema_migrations (
        filename text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      );
      alter table public.schema_migrations enable row level security;
      revoke all on table public.schema_migrations from anon, authenticated;
    `);

    const applied = await sql<{ filename: string; checksum: string }[]>`
      select filename, checksum from public.schema_migrations order by filename
    `;
    const byName = new Map(files.map((file) => [file.filename, file]));

    const problems: string[] = [];
    for (const row of applied) {
      const file = byName.get(row.filename);
      if (!file) problems.push(`applied migration ${row.filename} is missing on disk`);
      else if (file.checksum !== row.checksum) problems.push(`applied migration ${row.filename} was modified`);
    }
    if (problems.length > 0) {
      throw new Error(
        `Refusing to migrate — migrations are append-only:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
      );
    }

    const appliedNames = new Set(applied.map((row) => row.filename));
    const pending = files.filter((file) => !appliedNames.has(file.filename));

    if (pending.length === 0) {
      console.log(`Database is up to date (${applied.length} migration(s) applied). Nothing to apply.`);
      return;
    }

    for (const file of pending) {
      process.stdout.write(`Applying ${file.filename} … `);
      await sql.begin(async (tx) => {
        await tx.unsafe(file.sql);
        await tx`
          insert into public.schema_migrations (filename, checksum)
          values (${file.filename}, ${file.checksum})
        `;
      });
      console.log("done");
    }
    console.log(`Applied ${pending.length} migration(s).`);
  } finally {
    await sql`select pg_advisory_unlock(${LOCK_KEY})`.catch(() => undefined);
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nMigration failed: ${message}`);
  process.exit(1);
});
