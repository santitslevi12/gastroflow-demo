/**
 * Structural proof of the lockdown (CLAUDE.md §3.2), read from the catalog:
 * RLS on with zero policies, no privileges for API roles, functions not
 * executable by PUBLIC/anon/authenticated, search_path pinned, and explicit
 * grants to service_role.
 */
import { afterAll, describe, expect, it } from "vitest";
import { connectDb } from "../helpers/supabase";

const sql = connectDb();

afterAll(async () => {
  await sql.end({ timeout: 5 });
});

const API_ROLES = ["anon", "authenticated"] as const;

/**
 * Functions Supabase itself installs in `public`, exempt from the
 * "search_path = public, pg_temp" and "security invoker" rules (they are not
 * ours and are not callable as RPCs). They are still checked for EXECUTE
 * grants and must still pin some search_path.
 *
 * - rls_auto_enable(): event-trigger function behind the project setting
 *   "Enable automatic RLS" (event trigger `ensure_rls`). It must be SECURITY
 *   DEFINER to ALTER new tables; it pins search_path=pg_catalog.
 */
const PLATFORM_FUNCTIONS = ["rls_auto_enable()"];
const TABLE_PRIVILEGES = "SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER";

describe("database lockdown (catalog)", () => {
  it("enables RLS on every public table", async () => {
    const rows = await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
    `;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("defines zero RLS policies (default deny)", async () => {
    const rows = await sql<{ tablename: string; policyname: string }[]>`
      select tablename, policyname from pg_policies where schemaname = 'public'
    `;
    expect(rows).toEqual([]);
  });

  it.each(API_ROLES)("grants %s no table privileges", async (role) => {
    const rows = await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
        and has_table_privilege(${role}, c.oid, ${TABLE_PRIVILEGES})
    `;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it.each(API_ROLES)("grants %s no sequence privileges", async (role) => {
    const rows = await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and case when c.relkind = 'S'
              then has_sequence_privilege(${role}, c.oid, 'USAGE, SELECT, UPDATE')
              else false
            end
    `;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it.each(API_ROLES)("does not let %s execute any public function", async (role) => {
    const rows = await sql<{ fn: string }[]>`
      select p.oid::regprocedure::text as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege(${role}, p.oid, 'EXECUTE')
    `;
    expect(rows.map((r) => r.fn)).toEqual([]);
  });

  it("does not grant EXECUTE to PUBLIC on any public function", async () => {
    const rows = await sql<{ fn: string }[]>`
      select p.oid::regprocedure::text as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and (
          p.proacl is null -- default ACL includes EXECUTE for PUBLIC
          or exists (
            select 1 from aclexplode(p.proacl) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE'
          )
        )
    `;
    expect(rows.map((r) => r.fn)).toEqual([]);
  });

  it("pins search_path = public, pg_temp on every public function", async () => {
    const rows = await sql<{ fn: string }[]>`
      select p.oid::regprocedure::text as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and not exists (
          select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) cfg
          where cfg = 'search_path=public, pg_temp'
        )
    `;
    expect(rows.map((r) => r.fn).filter((fn) => !PLATFORM_FUNCTIONS.includes(fn))).toEqual([]);
  });

  it("pins some search_path even on platform functions", async () => {
    const rows = await sql<{ fn: string }[]>`
      select p.oid::regprocedure::text as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and not exists (
          select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) cfg
          where cfg like 'search_path=%'
        )
    `;
    expect(rows.map((r) => r.fn)).toEqual([]);
  });

  it("uses security invoker for every public function", async () => {
    const rows = await sql<{ fn: string }[]>`
      select p.oid::regprocedure::text as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
    `;
    expect(rows.map((r) => r.fn).filter((fn) => !PLATFORM_FUNCTIONS.includes(fn))).toEqual([]);
  });

  it("grants service_role full DML on every public table", async () => {
    const rows = await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and not (
          has_table_privilege('service_role', c.oid, 'SELECT')
          and has_table_privilege('service_role', c.oid, 'INSERT')
          and has_table_privilege('service_role', c.oid, 'UPDATE')
          and has_table_privilege('service_role', c.oid, 'DELETE')
        )
    `;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("lets service_role execute check_rate_limit", async () => {
    const [row] = await sql<{ ok: boolean }[]>`
      select has_function_privilege(
        'service_role', 'public.check_rate_limit(text, integer, integer)', 'EXECUTE'
      ) as ok
    `;
    expect(row.ok).toBe(true);
  });

  it("does not grant API roles anything by default for future objects (migration owner)", async () => {
    const rows = await sql<{ objtype: string; grantee: string }[]>`
      select d.defaclobjtype::text as objtype, r.rolname as grantee
      from pg_default_acl d
      join pg_namespace n on n.oid = d.defaclnamespace
      cross join lateral aclexplode(d.defaclacl) a
      join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public'
        and d.defaclrole = (select oid from pg_roles where rolname = current_user)
        and r.rolname in ('anon', 'authenticated')
    `;
    expect(rows).toEqual([]);
  });
});
