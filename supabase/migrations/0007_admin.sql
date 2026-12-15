-- GastroFlow 0007: admin (Phase 5, step 2).
--
-- 1. admin_overview_stats: read-only KPIs for the Áttekintés page over one
--    instant range [p_from, p_to) (business-day boundaries are computed in
--    src/lib/time/business-day.ts).
-- 2. delete_modifier_group_tx: hard delete of a modifier group and all of its
--    options in one transaction (DECISIONS.md Phase 5: modifier rows are not
--    referenced by FK; order items keep jsonb snapshots).
--
-- Errors are raised as 'GF_<CODE>: message' with SQLSTATE P0001.

-- ---------------------------------------------------------------------------
-- admin_overview_stats
-- ---------------------------------------------------------------------------
-- Returns:
--   payments:  [{ method, count, total_huf, service_fee_huf, tip_huf }]   completed only (refunds excluded)
--   sessions:  { closed_count, paid_total_huf }                           sessions closed in range, their completed payments
--   stations:  [{ station, prep_count, prep_avg_seconds, wait_count, wait_avg_seconds }]
--              prep = started_at → ready_at, wait = fired_at → ready_at, items with ready_at in range, not cancelled
--   top_items: [{ menu_item_id, name_hu, quantity }]                     top 5 by active quantity, orders created in range, not rejected
--   voids:     [{ reason, count }]                                       item_voided events in range
create function public.admin_overview_stats(p_restaurant_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_payments jsonb;
  v_sessions jsonb;
  v_stations jsonb;
  v_top jsonb;
  v_voids jsonb;
begin
  if p_restaurant_id is null or p_from is null or p_to is null or p_from >= p_to
     or p_to - p_from > interval '40 days' then
    raise exception 'GF_INVALID_INPUT: admin_overview_stats range out of bounds' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'method', t.method, 'count', t.n, 'total_huf', t.total,
           'service_fee_huf', t.fee, 'tip_huf', t.tip) order by t.method), '[]'::jsonb)
    into v_payments
    from (
      select p.method, count(*)::int as n, sum(p.total_huf)::bigint as total,
             sum(p.service_fee_huf)::bigint as fee, sum(p.tip_huf)::bigint as tip
        from public.payments p
       where p.restaurant_id = p_restaurant_id and p.status = 'completed'
         and p.created_at >= p_from and p.created_at < p_to
       group by p.method
    ) t;

  select jsonb_build_object(
           'closed_count', count(*)::int,
           'paid_total_huf', coalesce(sum(paid.total), 0)::bigint)
    into v_sessions
    from public.table_sessions ts
    left join lateral (
      select sum(p.total_huf) as total
        from public.payments p
       where p.restaurant_id = ts.restaurant_id and p.table_session_id = ts.id and p.status = 'completed'
    ) paid on true
   where ts.restaurant_id = p_restaurant_id and ts.status = 'closed'
     and ts.closed_at >= p_from and ts.closed_at < p_to;

  select coalesce(jsonb_agg(jsonb_build_object(
           'station', t.station,
           'prep_count', t.prep_count, 'prep_avg_seconds', t.prep_avg,
           'wait_count', t.wait_count, 'wait_avg_seconds', t.wait_avg) order by t.station), '[]'::jsonb)
    into v_stations
    from (
      select oi.station,
             count(oi.started_at)::int as prep_count,
             round(avg(extract(epoch from oi.ready_at - oi.started_at)) filter (where oi.started_at is not null))::int as prep_avg,
             count(oi.fired_at)::int as wait_count,
             round(avg(extract(epoch from oi.ready_at - oi.fired_at)) filter (where oi.fired_at is not null))::int as wait_avg
        from public.order_items oi
       where oi.restaurant_id = p_restaurant_id and oi.ready_at is not null
         and oi.ready_at >= p_from and oi.ready_at < p_to
         and oi.item_status <> 'cancelled'
       group by oi.station
    ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
           'menu_item_id', t.menu_item_id, 'name_hu', t.name_hu, 'quantity', t.qty) order by t.qty desc, t.name_hu), '[]'::jsonb)
    into v_top
    from (
      select oi.menu_item_id, max(oi.name_hu_snapshot) as name_hu,
             sum(oi.quantity - oi.cancelled_quantity)::int as qty
        from public.order_items oi
        join public.orders o on o.restaurant_id = oi.restaurant_id and o.id = oi.order_id
       where oi.restaurant_id = p_restaurant_id
         and o.status in ('active', 'completed')
         and o.created_at >= p_from and o.created_at < p_to
       group by oi.menu_item_id
      having sum(oi.quantity - oi.cancelled_quantity) > 0
       order by qty desc, name_hu
       limit 5
    ) t;

  select coalesce(jsonb_agg(jsonb_build_object('reason', t.reason, 'count', t.n) order by t.n desc, t.reason), '[]'::jsonb)
    into v_voids
    from (
      select coalesce(e.reason, 'unknown') as reason, count(*)::int as n
        from public.order_events e
       where e.restaurant_id = p_restaurant_id and e.event_type = 'item_voided'
         and e.created_at >= p_from and e.created_at < p_to
       group by coalesce(e.reason, 'unknown')
    ) t;

  return jsonb_build_object(
    'payments', v_payments,
    'sessions', v_sessions,
    'stations', v_stations,
    'top_items', v_top,
    'voids', v_voids
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_modifier_group_tx
-- ---------------------------------------------------------------------------
-- Locks the group (tenant-checked), deletes its options, then the group. One
-- function call = one statement = one transaction: any failure rolls back both.
create function public.delete_modifier_group_tx(p_restaurant_id uuid, p_group_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_options integer;
begin
  if p_restaurant_id is null or p_group_id is null then
    raise exception 'GF_INVALID_INPUT: delete_modifier_group_tx arguments missing' using errcode = 'P0001';
  end if;

  perform 1
    from public.modifier_groups mg
   where mg.restaurant_id = p_restaurant_id and mg.id = p_group_id
   for update;
  if not found then
    raise exception 'GF_NOT_FOUND: modifier group not found' using errcode = 'P0001';
  end if;

  delete from public.modifier_options mo
   where mo.restaurant_id = p_restaurant_id and mo.group_id = p_group_id;
  get diagnostics v_options = row_count;

  delete from public.modifier_groups mg
   where mg.restaurant_id = p_restaurant_id and mg.id = p_group_id;

  return jsonb_build_object('group_id', p_group_id, 'deleted_options', v_options);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lockdown (CLAUDE.md §3.2)
-- ---------------------------------------------------------------------------

revoke execute on function public.admin_overview_stats(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_overview_stats(uuid, timestamptz, timestamptz) to service_role;
revoke execute on function public.delete_modifier_group_tx(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_modifier_group_tx(uuid, uuid) to service_role;
