-- GastroFlow 0004: Kitchen & Bar KDS (Phase 3).
--
-- 1. kds_assert_actor: shared actor check (active staff of the tenant, role
--    allowed, kitchen/bar staff only on their own station).
-- 2. transition_item_status_tx: item state machine with undo windows and
--    optimistic locking (CLAUDE.md §5.4).
-- 3. void_order_item_tx: partial cancellation with a required reason; never
--    voids quantity already covered by completed payments (CLAUDE.md §5.5).
-- 4. fire_course_tx: fire one held item ("Indítás most", CLAUDE.md §5.3). The
--    session-level course mode ("Főétel indulhat") is added in Phase 4 as an
--    overload.
--
-- Every RPC acts only on items of `active` orders in an open/paying session:
-- items of `pending_approval` orders (whose drinks/starters are stored as
-- fired, see DECISIONS.md Phase 2) never reach or change on the KDS.
--
-- Errors are raised as 'GF_<CODE>: message' with SQLSTATE P0001.

-- ---------------------------------------------------------------------------
-- kds_assert_actor
-- ---------------------------------------------------------------------------
-- Returns the actor's role. Raises GF_STAFF_INVALID for an unknown/inactive
-- staff user of this restaurant, GF_FORBIDDEN when the role is not in
-- p_roles or a kitchen/bar user acts on another station's item.
create function public.kds_assert_actor(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_station text,
  p_roles text[]
)
returns text
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  if p_staff_id is null then
    raise exception 'GF_STAFF_INVALID: staff id missing' using errcode = 'P0001';
  end if;
  select su.role
    into v_role
    from public.staff_users su
   where su.restaurant_id = p_restaurant_id and su.id = p_staff_id and su.is_active;
  if not found then
    raise exception 'GF_STAFF_INVALID: staff user not found or inactive' using errcode = 'P0001';
  end if;
  if not (v_role = any (p_roles)) then
    raise exception 'GF_FORBIDDEN: role not allowed' using errcode = 'P0001';
  end if;
  if v_role in ('kitchen', 'bar') and v_role <> p_station then
    raise exception 'GF_FORBIDDEN: other station' using errcode = 'P0001';
  end if;
  return v_role;
end;
$$;

-- ---------------------------------------------------------------------------
-- transition_item_status_tx
-- ---------------------------------------------------------------------------
--
-- Forward (event item_status_changed):
--   queued    -> preparing  kitchen/bar (own station), admin   sets started_at
--   preparing -> ready      kitchen/bar (own station), admin   sets ready_at
--   ready     -> served     waiter, admin                      sets served_at
-- Undo (event item_status_undone), same actor, <= 10 s after the forward move:
--   preparing -> queued     clears started_at
--   ready     -> preparing  clears ready_at
--   served    -> ready      clears served_at
-- The undo window is measured on the item's own timestamp; the actor is taken
-- from the item's latest status event, which must be that forward move.
--
-- Returns jsonb { item_id, order_id, table_session_id, station, item_status,
--                 course_status, version }.
create function public.transition_item_status_tx(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_item_id uuid,
  p_to_status text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_item record;
  v_order_status text;
  v_session_status text;
  v_from text;
  v_undo boolean := false;
  v_roles text[];
  v_stamp timestamptz;
  v_last record;
  v_version integer;
begin
  if p_restaurant_id is null or p_item_id is null or p_expected_version is null
     or p_to_status is null or p_to_status not in ('queued', 'preparing', 'ready', 'served') then
    raise exception 'GF_INVALID_INPUT: transition_item_status_tx arguments out of range' using errcode = 'P0001';
  end if;

  select oi.id, oi.order_id, oi.table_session_id, oi.station, oi.course_status, oi.item_status,
         oi.version, oi.started_at, oi.ready_at, oi.served_at
    into v_item
    from public.order_items oi
   where oi.restaurant_id = p_restaurant_id and oi.id = p_item_id
   for update;
  if not found then
    raise exception 'GF_NOT_FOUND: order item not found' using errcode = 'P0001';
  end if;

  select o.status into v_order_status
    from public.orders o
   where o.restaurant_id = p_restaurant_id and o.id = v_item.order_id
   for share;
  if v_order_status is distinct from 'active' then
    raise exception 'GF_ORDER_NOT_ACTIVE: order is not active' using errcode = 'P0001';
  end if;

  select ts.status into v_session_status
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = v_item.table_session_id;
  if v_session_status is distinct from 'open' and v_session_status is distinct from 'paying' then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  v_from := v_item.item_status;
  if v_from = 'cancelled' then
    raise exception 'GF_INVALID_TRANSITION: item is cancelled' using errcode = 'P0001';
  end if;
  if v_item.course_status <> 'fired' then
    raise exception 'GF_NOT_FIRED: item is held' using errcode = 'P0001';
  end if;
  if v_item.version <> p_expected_version then
    raise exception 'GF_STALE: item version changed' using errcode = 'P0001';
  end if;

  if v_from = 'queued' and p_to_status = 'preparing' then
    v_roles := array['kitchen', 'bar', 'admin'];
  elsif v_from = 'preparing' and p_to_status = 'ready' then
    v_roles := array['kitchen', 'bar', 'admin'];
  elsif v_from = 'ready' and p_to_status = 'served' then
    v_roles := array['waiter', 'admin'];
  elsif v_from = 'preparing' and p_to_status = 'queued' then
    v_roles := array['kitchen', 'bar', 'admin'];
    v_undo := true;
    v_stamp := v_item.started_at;
  elsif v_from = 'ready' and p_to_status = 'preparing' then
    v_roles := array['kitchen', 'bar', 'admin'];
    v_undo := true;
    v_stamp := v_item.ready_at;
  elsif v_from = 'served' and p_to_status = 'ready' then
    v_roles := array['waiter', 'admin'];
    v_undo := true;
    v_stamp := v_item.served_at;
  else
    raise exception 'GF_INVALID_TRANSITION: % -> % is not allowed', v_from, p_to_status using errcode = 'P0001';
  end if;

  perform public.kds_assert_actor(p_restaurant_id, p_staff_id, v_item.station, v_roles);

  if v_undo then
    select e.event_type, e.actor_staff_id, e.payload ->> 'to' as to_status
      into v_last
      from public.order_events e
     where e.restaurant_id = p_restaurant_id
       and e.order_item_id = p_item_id
       and e.event_type in ('item_status_changed', 'item_status_undone')
     order by e.created_at desc
     limit 1;
    if not found
       or v_last.event_type <> 'item_status_changed'
       or v_last.to_status is distinct from v_from
       or v_last.actor_staff_id is distinct from p_staff_id then
      raise exception 'GF_FORBIDDEN: only the same staff user can undo the last change' using errcode = 'P0001';
    end if;
    if v_stamp is null or v_stamp <= v_now - interval '10 seconds' then
      raise exception 'GF_UNDO_EXPIRED: undo window passed' using errcode = 'P0001';
    end if;
  end if;

  update public.order_items oi
     set item_status = p_to_status,
         version = oi.version + 1,
         started_at = case
           when not v_undo and p_to_status = 'preparing' then v_now
           when v_undo and v_from = 'preparing' then null
           else oi.started_at end,
         ready_at = case
           when not v_undo and p_to_status = 'ready' then v_now
           when v_undo and v_from = 'ready' then null
           else oi.ready_at end,
         served_at = case
           when not v_undo and p_to_status = 'served' then v_now
           when v_undo and v_from = 'served' then null
           else oi.served_at end
   where oi.restaurant_id = p_restaurant_id and oi.id = p_item_id
  returning oi.version into v_version;

  insert into public.order_events (
    restaurant_id, order_id, order_item_id, table_session_id, actor_type, actor_staff_id, event_type, payload
  ) values (
    p_restaurant_id, v_item.order_id, p_item_id, v_item.table_session_id, 'staff', p_staff_id,
    case when v_undo then 'item_status_undone' else 'item_status_changed' end,
    jsonb_build_object('from', v_from, 'to', p_to_status, 'version', v_version)
  );

  return jsonb_build_object(
    'item_id', p_item_id,
    'order_id', v_item.order_id,
    'table_session_id', v_item.table_session_id,
    'station', v_item.station,
    'item_status', p_to_status,
    'course_status', v_item.course_status,
    'version', v_version
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- void_order_item_tx
-- ---------------------------------------------------------------------------
-- p_reason: guest_request | out_of_stock | wrong_order | kitchen_issue
-- p_expected_version: optional optimistic lock (null = not checked)
-- Voidable quantity = floor((active_qty * unit_price - paid) / unit_price),
-- where paid = allocations of completed payments (refunded ones do not count).
create function public.void_order_item_tx(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_item_id uuid,
  p_quantity integer,
  p_reason text,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_item record;
  v_order_status text;
  v_session_status text;
  v_active integer;
  v_paid integer;
  v_voidable integer;
  v_new_cancelled integer;
  v_status text;
  v_version integer;
begin
  if p_restaurant_id is null or p_item_id is null
     or p_quantity is null or p_quantity not between 1 and 99
     or p_reason is null or p_reason not in ('guest_request', 'out_of_stock', 'wrong_order', 'kitchen_issue') then
    raise exception 'GF_INVALID_INPUT: void_order_item_tx arguments out of range' using errcode = 'P0001';
  end if;

  select oi.id, oi.order_id, oi.table_session_id, oi.station, oi.course_status, oi.item_status,
         oi.quantity, oi.cancelled_quantity, oi.unit_price_huf, oi.version, oi.started_at
    into v_item
    from public.order_items oi
   where oi.restaurant_id = p_restaurant_id and oi.id = p_item_id
   for update;
  if not found then
    raise exception 'GF_NOT_FOUND: order item not found' using errcode = 'P0001';
  end if;

  perform public.kds_assert_actor(p_restaurant_id, p_staff_id, v_item.station,
                                  array['admin', 'waiter', 'kitchen', 'bar']);

  select o.status into v_order_status
    from public.orders o
   where o.restaurant_id = p_restaurant_id and o.id = v_item.order_id
   for share;
  if v_order_status is distinct from 'active' then
    raise exception 'GF_ORDER_NOT_ACTIVE: order is not active' using errcode = 'P0001';
  end if;

  select ts.status into v_session_status
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = v_item.table_session_id;
  if v_session_status is distinct from 'open' and v_session_status is distinct from 'paying' then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  if v_item.item_status = 'cancelled' then
    raise exception 'GF_INVALID_TRANSITION: item is already cancelled' using errcode = 'P0001';
  end if;
  if p_expected_version is not null and v_item.version <> p_expected_version then
    raise exception 'GF_STALE: item version changed' using errcode = 'P0001';
  end if;

  v_active := v_item.quantity - v_item.cancelled_quantity;
  if p_quantity > v_active then
    raise exception 'GF_INVALID_INPUT: quantity exceeds the active quantity' using errcode = 'P0001';
  end if;

  select coalesce(sum(pa.amount_huf), 0)::integer
    into v_paid
    from public.payment_allocations pa
    join public.payments p on p.restaurant_id = pa.restaurant_id and p.id = pa.payment_id
   where pa.restaurant_id = p_restaurant_id
     and pa.order_item_id = p_item_id
     and p.status = 'completed';
  v_voidable := greatest(0, (v_active * v_item.unit_price_huf - v_paid) / v_item.unit_price_huf);
  if p_quantity > v_voidable then
    raise exception 'GF_VOID_PAID: quantity is already paid; refund first' using errcode = 'P0001';
  end if;

  v_new_cancelled := v_item.cancelled_quantity + p_quantity;
  v_status := case when v_new_cancelled = v_item.quantity then 'cancelled' else v_item.item_status end;

  update public.order_items oi
     set cancelled_quantity = v_new_cancelled,
         item_status = v_status,
         version = oi.version + 1
   where oi.restaurant_id = p_restaurant_id and oi.id = p_item_id
  returning oi.version into v_version;

  insert into public.order_events (
    restaurant_id, order_id, order_item_id, table_session_id, actor_type, actor_staff_id,
    event_type, reason, payload
  ) values (
    p_restaurant_id, v_item.order_id, p_item_id, v_item.table_session_id, 'staff', p_staff_id,
    'item_voided', p_reason,
    jsonb_build_object(
      'quantity', p_quantity,
      'cancelled_before', v_item.cancelled_quantity,
      'cancelled_after', v_new_cancelled,
      'started', v_item.started_at is not null,
      'item_status_before', v_item.item_status,
      'version', v_version
    )
  );

  return jsonb_build_object(
    'item_id', p_item_id,
    'order_id', v_item.order_id,
    'table_session_id', v_item.table_session_id,
    'station', v_item.station,
    'item_status', v_status,
    'course_status', v_item.course_status,
    'version', v_version
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- fire_course_tx (single item)
-- ---------------------------------------------------------------------------
create function public.fire_course_tx(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_item_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_item record;
  v_order_status text;
  v_session_status text;
  v_version integer;
begin
  if p_restaurant_id is null or p_item_id is null then
    raise exception 'GF_INVALID_INPUT: fire_course_tx arguments out of range' using errcode = 'P0001';
  end if;

  select oi.id, oi.order_id, oi.table_session_id, oi.station, oi.course, oi.course_status, oi.item_status
    into v_item
    from public.order_items oi
   where oi.restaurant_id = p_restaurant_id and oi.id = p_item_id
   for update;
  if not found then
    raise exception 'GF_NOT_FOUND: order item not found' using errcode = 'P0001';
  end if;

  perform public.kds_assert_actor(p_restaurant_id, p_staff_id, v_item.station, array['kitchen', 'bar', 'admin']);

  select o.status into v_order_status
    from public.orders o
   where o.restaurant_id = p_restaurant_id and o.id = v_item.order_id
   for share;
  if v_order_status is distinct from 'active' then
    raise exception 'GF_ORDER_NOT_ACTIVE: order is not active' using errcode = 'P0001';
  end if;

  select ts.status into v_session_status
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = v_item.table_session_id;
  if v_session_status is distinct from 'open' and v_session_status is distinct from 'paying' then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  if v_item.item_status = 'cancelled' then
    raise exception 'GF_INVALID_TRANSITION: item is cancelled' using errcode = 'P0001';
  end if;
  if v_item.course_status <> 'held' then
    raise exception 'GF_NOT_HELD: item is already fired' using errcode = 'P0001';
  end if;

  update public.order_items oi
     set course_status = 'fired',
         fired_at = now(),
         version = oi.version + 1
   where oi.restaurant_id = p_restaurant_id and oi.id = p_item_id
  returning oi.version into v_version;

  insert into public.order_events (
    restaurant_id, order_id, order_item_id, table_session_id, actor_type, actor_staff_id, event_type, payload
  ) values (
    p_restaurant_id, v_item.order_id, p_item_id, v_item.table_session_id, 'staff', p_staff_id,
    'item_fired', jsonb_build_object('course', v_item.course, 'mode', 'single', 'version', v_version)
  );

  return jsonb_build_object(
    'item_id', p_item_id,
    'order_id', v_item.order_id,
    'table_session_id', v_item.table_session_id,
    'station', v_item.station,
    'item_status', v_item.item_status,
    'course_status', 'fired',
    'version', v_version
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Lockdown (CLAUDE.md §3.2)
-- ---------------------------------------------------------------------------

revoke execute on function public.kds_assert_actor(uuid, uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.kds_assert_actor(uuid, uuid, text, text[]) to service_role;
revoke execute on function public.transition_item_status_tx(uuid, uuid, uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.transition_item_status_tx(uuid, uuid, uuid, text, integer) to service_role;
revoke execute on function public.void_order_item_tx(uuid, uuid, uuid, integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.void_order_item_tx(uuid, uuid, uuid, integer, text, integer) to service_role;
revoke execute on function public.fire_course_tx(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.fire_course_tx(uuid, uuid, uuid) to service_role;
