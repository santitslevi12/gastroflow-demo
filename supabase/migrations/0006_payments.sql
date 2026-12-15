-- GastroFlow 0006: payments, refunds and split bill (Phase 4B).
--
-- 1. money_round_half_up: integer half-up rounding, the SQL twin of
--    roundHalfUp() in src/lib/money/calculator.ts.
-- 2. order_item_paid_huf: the ONE definition of "paid" (sum of allocations of
--    completed payments). Used by void_order_item_tx, close_table_session_tx,
--    create_payment_tx and session_item_balances.
-- 3. void_order_item_tx / close_table_session_tx: replaced (same signatures,
--    same behaviour) so both use order_item_paid_huf. close_table_session_tx
--    stays the only closing path.
-- 4. create_order_tx: replaced (same signature). Waiter orders are accepted in a
--    `paying` session (one guest pays and leaves, the others order coffee);
--    guest orders still need an `open` session.
-- 5. session_item_balances: line gross / paid / open per item of a session.
-- 6. create_payment_tx / refund_payment_tx.
--
-- Errors are raised as 'GF_<CODE>: message' with SQLSTATE P0001.

-- ---------------------------------------------------------------------------
-- money_round_half_up
-- ---------------------------------------------------------------------------
-- numerator / denominator rounded half away from zero, on integers.
create function public.money_round_half_up(p_numerator bigint, p_denominator bigint)
returns bigint
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_n bigint := abs(p_numerator);
  v_d bigint := abs(p_denominator);
  v_q bigint;
begin
  if p_numerator is null or p_denominator is null or p_denominator = 0 then
    raise exception 'GF_INVALID_INPUT: money_round_half_up arguments out of range' using errcode = 'P0001';
  end if;
  v_q := v_n / v_d;
  if (v_n - v_q * v_d) * 2 >= v_d then
    v_q := v_q + 1;
  end if;
  return sign(p_numerator) * sign(p_denominator) * v_q;
end;
$$;

-- ---------------------------------------------------------------------------
-- order_item_paid_huf: the shared definition of "paid"
-- ---------------------------------------------------------------------------
create function public.order_item_paid_huf(p_restaurant_id uuid, p_item_id uuid)
returns integer
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(sum(pa.amount_huf), 0)::integer
    from public.payment_allocations pa
    join public.payments p on p.restaurant_id = pa.restaurant_id and p.id = pa.payment_id
   where pa.restaurant_id = p_restaurant_id
     and pa.order_item_id = p_item_id
     and p.status = 'completed';
$$;

-- ---------------------------------------------------------------------------
-- session_item_balances
-- ---------------------------------------------------------------------------
-- One row per item of an active/completed order of the session.
-- open_huf = (quantity - cancelled_quantity) * unit_price_huf - paid.
create function public.session_item_balances(p_restaurant_id uuid, p_table_session_id uuid)
returns table (order_item_id uuid, line_gross_huf integer, paid_huf integer, open_huf integer)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select b.id, b.line_gross, b.paid, b.line_gross - b.paid
    from (
      select oi.id,
             ((oi.quantity - oi.cancelled_quantity) * oi.unit_price_huf)::integer as line_gross,
             public.order_item_paid_huf(oi.restaurant_id, oi.id) as paid
        from public.order_items oi
        join public.orders o on o.restaurant_id = oi.restaurant_id and o.id = oi.order_id
       where oi.restaurant_id = p_restaurant_id
         and oi.table_session_id = p_table_session_id
         and o.status in ('active', 'completed')
    ) b
   order by b.id;
$$;

-- ---------------------------------------------------------------------------
-- void_order_item_tx (replaced: paid via order_item_paid_huf)
-- ---------------------------------------------------------------------------
create or replace function public.void_order_item_tx(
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

  v_paid := public.order_item_paid_huf(p_restaurant_id, p_item_id);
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
-- close_table_session_tx (replaced: open balance via order_item_paid_huf)
-- ---------------------------------------------------------------------------
-- Refuses while an order is pending (GF_PENDING_ORDERS) or any item of an
-- active/completed order has open_huf > 0 (GF_OPEN_BALANCE). Completes active
-- orders, resolves open service calls, closes the session (the 0003 trigger
-- deletes its guest sessions).
-- Returns jsonb { table_session_id, table_id, qr_ordering_enabled, completed_orders }.
create or replace function public.close_table_session_tx(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_table_session_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_session record;
  v_completed integer;
begin
  if p_restaurant_id is null or p_table_session_id is null then
    raise exception 'GF_INVALID_INPUT: close_table_session_tx arguments out of range' using errcode = 'P0001';
  end if;

  perform public.kds_assert_actor(p_restaurant_id, p_staff_id, null, array['admin', 'waiter']);

  select ts.id, ts.table_id, ts.status, ts.qr_ordering_enabled
    into v_session
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = p_table_session_id
   for update;
  if not found then
    raise exception 'GF_NOT_FOUND: table session not found' using errcode = 'P0001';
  end if;
  if v_session.status not in ('open', 'paying') then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  perform 1
     from public.orders o
    where o.restaurant_id = p_restaurant_id and o.table_session_id = p_table_session_id
    order by o.id
      for update;

  if exists (
    select 1 from public.orders o
     where o.restaurant_id = p_restaurant_id
       and o.table_session_id = p_table_session_id
       and o.status = 'pending_approval'
  ) then
    raise exception 'GF_PENDING_ORDERS: orders are waiting for approval' using errcode = 'P0001';
  end if;

  if exists (
    select 1
      from public.order_items oi
      join public.orders o on o.restaurant_id = oi.restaurant_id and o.id = oi.order_id
     where oi.restaurant_id = p_restaurant_id
       and oi.table_session_id = p_table_session_id
       and o.status in ('active', 'completed')
       and (oi.quantity - oi.cancelled_quantity) * oi.unit_price_huf
           > public.order_item_paid_huf(oi.restaurant_id, oi.id)
  ) then
    raise exception 'GF_OPEN_BALANCE: the table has unpaid items' using errcode = 'P0001';
  end if;

  update public.orders o
     set status = 'completed'
   where o.restaurant_id = p_restaurant_id and o.table_session_id = p_table_session_id and o.status = 'active';
  get diagnostics v_completed = row_count;

  update public.service_calls sc
     set status = 'resolved', resolved_at = v_now, resolved_by_staff_id = p_staff_id
   where sc.restaurant_id = p_restaurant_id and sc.table_session_id = p_table_session_id and sc.status = 'open';

  update public.table_sessions ts
     set status = 'closed', closed_at = v_now
   where ts.restaurant_id = p_restaurant_id and ts.id = p_table_session_id;

  insert into public.order_events (
    restaurant_id, table_session_id, actor_type, actor_staff_id, event_type, payload
  ) values (
    p_restaurant_id, p_table_session_id, 'staff', p_staff_id, 'session_closed',
    jsonb_build_object('completed_orders', v_completed, 'qr_ordering_enabled', v_session.qr_ordering_enabled)
  );

  return jsonb_build_object(
    'table_session_id', p_table_session_id,
    'table_id', v_session.table_id,
    'qr_ordering_enabled', v_session.qr_ordering_enabled,
    'completed_orders', v_completed
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- create_order_tx (replaced: waiter orders allowed in a `paying` session)
-- ---------------------------------------------------------------------------
-- Identical to 0003 except the session check: guest orders need `open`,
-- waiter orders accept `open` or `paying`.
create or replace function public.create_order_tx(
  p_restaurant_id uuid,
  p_table_session_id uuid,
  p_source text,
  p_staff_id uuid,
  p_guest_session_id uuid,
  p_idempotency_key text,
  p_items jsonb,
  p_main_after_starter boolean default true,
  p_dessert_now boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_restaurant record;
  v_session record;
  v_existing record;
  v_status text;
  v_ticket integer;
  v_order_id uuid;
  v_item jsonb;
  v_line jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_menu_item_id uuid;
  v_qty integer;
  v_note text;
  v_option_ids uuid[];
  v_option_count integer;
  v_mi record;
  v_unit integer;
  v_allergens text[];
  v_mods jsonb;
  v_found integer;
  v_cart_has_starter boolean := false;
  v_session_has_starter boolean;
  v_hold_mains boolean;
  v_course text;
  v_course_status text;
  v_stations text[];
begin
  -- Argument shape ----------------------------------------------------------
  if p_restaurant_id is null or p_table_session_id is null
     or p_source is null or p_source not in ('guest', 'waiter')
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'GF_INVALID_INPUT: create_order_tx arguments out of range' using errcode = 'P0001';
  end if;
  if p_source = 'waiter' and p_staff_id is null then
    raise exception 'GF_INVALID_INPUT: waiter orders need a staff id' using errcode = 'P0001';
  end if;
  if p_source = 'guest' and p_guest_session_id is null then
    raise exception 'GF_INVALID_INPUT: guest orders need a guest session id' using errcode = 'P0001';
  end if;

  -- Restaurant lock: serializes ticket numbers and idempotency checks per
  -- tenant. NO KEY UPDATE does not block FK inserts (KEY SHARE) elsewhere.
  select r.id, r.ordering_mode, r.expires_at
    into v_restaurant
    from public.restaurants r
   where r.id = p_restaurant_id
   for no key update;
  if not found or (v_restaurant.expires_at is not null and v_restaurant.expires_at <= v_now) then
    raise exception 'GF_NOT_FOUND: restaurant not found' using errcode = 'P0001';
  end if;

  -- Idempotency: the same key returns the order it already created.
  select o.id, o.ticket_no, o.status, o.table_session_id
    into v_existing
    from public.orders o
   where o.restaurant_id = p_restaurant_id and o.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.table_session_id <> p_table_session_id then
      raise exception 'GF_IDEMPOTENCY_CONFLICT: key already used for another session' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(distinct oi.station order by oi.station), '{}')
      into v_stations
      from public.order_items oi
     where oi.restaurant_id = p_restaurant_id and oi.order_id = v_existing.id and oi.course_status = 'fired';
    return jsonb_build_object(
      'order_id', v_existing.id,
      'ticket_no', v_existing.ticket_no,
      'status', v_existing.status,
      'created', false,
      'stations', to_jsonb(v_stations)
    );
  end if;

  -- Session ------------------------------------------------------------------
  select ts.id, ts.status, ts.qr_ordering_enabled
    into v_session
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = p_table_session_id
   for update;
  if not found then
    raise exception 'GF_SESSION_NOT_FOUND: table session not found' using errcode = 'P0001';
  end if;
  if not (
    v_session.status = 'open'
    or (p_source = 'waiter' and v_session.status = 'paying')
  ) then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  if p_source = 'guest' then
    if not v_session.qr_ordering_enabled then
      raise exception 'GF_QR_DISABLED: QR ordering is off for this session' using errcode = 'P0001';
    end if;
    perform 1
       from public.guest_sessions gs
      where gs.restaurant_id = p_restaurant_id
        and gs.id = p_guest_session_id
        and gs.table_session_id = p_table_session_id
        and gs.expires_at > v_now;
    if not found then
      raise exception 'GF_GUEST_SESSION_INVALID: guest session invalid' using errcode = 'P0001';
    end if;
    v_status := case when v_restaurant.ordering_mode = 'waiter_approval' then 'pending_approval' else 'active' end;
  else
    perform 1
       from public.staff_users su
      where su.restaurant_id = p_restaurant_id
        and su.id = p_staff_id
        and su.is_active
        and su.role in ('admin', 'waiter');
    if not found then
      raise exception 'GF_STAFF_INVALID: staff user cannot create orders' using errcode = 'P0001';
    end if;
    v_status := 'active';
  end if;

  -- Pass 1: validate and price every line from DB state ---------------------
  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or jsonb_typeof(v_item -> 'menu_item_id') is distinct from 'string'
       or jsonb_typeof(v_item -> 'quantity') is distinct from 'number'
       or (v_item ? 'option_ids' and jsonb_typeof(v_item -> 'option_ids') <> 'array')
       or (v_item ? 'note' and jsonb_typeof(v_item -> 'note') not in ('string', 'null')) then
      raise exception 'GF_INVALID_INPUT: malformed order line' using errcode = 'P0001';
    end if;

    begin
      v_menu_item_id := (v_item ->> 'menu_item_id')::uuid;
      v_qty := (v_item ->> 'quantity')::integer;
      select coalesce(array_agg(x::uuid), '{}') into v_option_ids
        from jsonb_array_elements_text(coalesce(v_item -> 'option_ids', '[]'::jsonb)) as t(x);
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'GF_INVALID_INPUT: malformed order line' using errcode = 'P0001';
    end;

    if v_qty is null or v_qty not between 1 and 99 or (v_item ->> 'quantity') !~ '^[0-9]+$' then
      raise exception 'GF_INVALID_INPUT: quantity out of range' using errcode = 'P0001';
    end if;
    v_option_count := cardinality(v_option_ids);
    if v_option_count > 40
       or v_option_count <> (select count(distinct o) from unnest(v_option_ids) as u(o)) then
      raise exception 'GF_INVALID_INPUT: duplicate or too many options' using errcode = 'P0001';
    end if;
    v_note := nullif(btrim(v_item ->> 'note'), '');
    if v_note is not null and char_length(v_note) > 140 then
      raise exception 'GF_INVALID_INPUT: note longer than 140 characters' using errcode = 'P0001';
    end if;

    select mi.id, mi.name_hu, mi.name_en, mi.price_huf, mi.vat_rate, mi.allergens, mi.is_available,
           c.station, c.default_course
      into v_mi
      from public.menu_items mi
      join public.categories c on c.restaurant_id = mi.restaurant_id and c.id = mi.category_id
     where mi.restaurant_id = p_restaurant_id
       and mi.id = v_menu_item_id
       and mi.is_active
       and c.is_active;
    if not found then
      raise exception 'GF_ITEM_NOT_FOUND: menu item not found' using errcode = 'P0001';
    end if;
    if not v_mi.is_available then
      raise exception 'GF_ITEM_UNAVAILABLE: menu item is unavailable' using errcode = 'P0001';
    end if;

    -- Every chosen option must belong to one of this item's groups.
    select count(*)
      into v_found
      from public.modifier_options mo
      join public.modifier_groups mg on mg.restaurant_id = mo.restaurant_id and mg.id = mo.group_id
     where mo.restaurant_id = p_restaurant_id
       and mo.id = any (v_option_ids)
       and mg.menu_item_id = v_menu_item_id;
    if v_found <> v_option_count then
      raise exception 'GF_OPTION_INVALID: option does not belong to this item' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.modifier_options mo
       where mo.restaurant_id = p_restaurant_id and mo.id = any (v_option_ids) and not mo.is_available
    ) then
      raise exception 'GF_OPTION_UNAVAILABLE: option is unavailable' using errcode = 'P0001';
    end if;

    -- min/max per group.
    if exists (
      select 1
        from public.modifier_groups mg
       where mg.restaurant_id = p_restaurant_id
         and mg.menu_item_id = v_menu_item_id
         and (
           select count(*) from public.modifier_options mo
            where mo.restaurant_id = mg.restaurant_id and mo.group_id = mg.id and mo.id = any (v_option_ids)
         ) not between mg.min_select and mg.max_select
    ) then
      raise exception 'GF_MODIFIER_SELECTION: modifier selection out of range' using errcode = 'P0001';
    end if;

    select v_mi.price_huf + coalesce(sum(mo.price_delta_huf), 0)
      into v_unit
      from public.modifier_options mo
     where mo.restaurant_id = p_restaurant_id and mo.id = any (v_option_ids);
    if v_unit is null or v_unit <= 0 or v_unit > 10000000 then
      raise exception 'GF_INVALID_PRICE: unit price must be positive' using errcode = 'P0001';
    end if;

    select coalesce(array_agg(distinct a order by a), '{}')
      into v_allergens
      from (
        select unnest(v_mi.allergens) as a
        union
        select unnest(mo.allergens)
          from public.modifier_options mo
         where mo.restaurant_id = p_restaurant_id and mo.id = any (v_option_ids)
      ) s;

    select coalesce(jsonb_agg(jsonb_build_object(
             'option_id', mo.id,
             'group_id', mg.id,
             'group_hu', mg.name_hu,
             'group_en', mg.name_en,
             'label_hu', mo.label_hu,
             'label_en', mo.label_en,
             'price_delta_huf', mo.price_delta_huf
           ) order by mg.sort_order, mg.id, mo.sort_order, mo.id), '[]'::jsonb)
      into v_mods
      from public.modifier_options mo
      join public.modifier_groups mg on mg.restaurant_id = mo.restaurant_id and mg.id = mo.group_id
     where mo.restaurant_id = p_restaurant_id and mo.id = any (v_option_ids);

    if v_mi.default_course = 'starter' then
      v_cart_has_starter := true;
    end if;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'menu_item_id', v_mi.id,
      'name_hu', v_mi.name_hu,
      'name_en', v_mi.name_en,
      'station', v_mi.station,
      'course', v_mi.default_course,
      'quantity', v_qty,
      'unit_price_huf', v_unit,
      'vat_rate', v_mi.vat_rate,
      'modifiers', v_mods,
      'allergens', to_jsonb(v_allergens),
      'note', v_note
    ));
  end loop;

  -- Coursing (CLAUDE.md §5.3) -------------------------------------------------
  select exists (
    select 1
      from public.order_items oi
      join public.orders o
        on o.restaurant_id = oi.restaurant_id and o.id = oi.order_id
     where oi.restaurant_id = p_restaurant_id
       and oi.table_session_id = p_table_session_id
       and oi.course = 'starter'
       and oi.item_status not in ('served', 'cancelled')
       and o.status in ('pending_approval', 'active')
  ) into v_session_has_starter;
  v_hold_mains := coalesce(p_main_after_starter, true) and (v_cart_has_starter or v_session_has_starter);

  -- Order + lines --------------------------------------------------------------
  select coalesce(max(o.ticket_no), 0) + 1
    into v_ticket
    from public.orders o
   where o.restaurant_id = p_restaurant_id;

  insert into public.orders (
    restaurant_id, table_session_id, ticket_no, source, created_by_staff_id, status, idempotency_key
  ) values (
    p_restaurant_id, p_table_session_id, v_ticket, p_source,
    case when p_source = 'waiter' then p_staff_id end, v_status, p_idempotency_key
  )
  returning id into v_order_id;

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    v_course := v_line ->> 'course';
    v_course_status := case
      when v_course in ('drink', 'starter') then 'fired'
      when v_course = 'main' then case when v_hold_mains then 'held' else 'fired' end
      else case when coalesce(p_dessert_now, false) then 'fired' else 'held' end
    end;

    insert into public.order_items (
      restaurant_id, order_id, table_session_id, menu_item_id,
      name_hu_snapshot, name_en_snapshot, station, course, course_status, fired_at,
      quantity, unit_price_huf, vat_rate, modifiers_snapshot, allergens_snapshot, note
    ) values (
      p_restaurant_id, v_order_id, p_table_session_id, (v_line ->> 'menu_item_id')::uuid,
      v_line ->> 'name_hu', v_line ->> 'name_en', v_line ->> 'station', v_course, v_course_status,
      case when v_course_status = 'fired' then v_now end,
      (v_line ->> 'quantity')::integer, (v_line ->> 'unit_price_huf')::integer,
      (v_line ->> 'vat_rate')::smallint, v_line -> 'modifiers',
      array(select jsonb_array_elements_text(v_line -> 'allergens')),
      v_line ->> 'note'
    );
  end loop;

  insert into public.order_events (
    restaurant_id, order_id, table_session_id, actor_type, actor_staff_id, event_type, payload
  ) values (
    p_restaurant_id, v_order_id, p_table_session_id,
    case when p_source = 'waiter' then 'staff' else 'guest' end,
    case when p_source = 'waiter' then p_staff_id end,
    'order_created',
    jsonb_build_object(
      'ticket_no', v_ticket,
      'source', p_source,
      'status', v_status,
      'line_count', jsonb_array_length(v_lines),
      'guest_session_id', p_guest_session_id,
      'main_after_starter', coalesce(p_main_after_starter, true),
      'dessert_now', coalesce(p_dessert_now, false)
    )
  );

  select coalesce(array_agg(distinct oi.station order by oi.station), '{}')
    into v_stations
    from public.order_items oi
   where oi.restaurant_id = p_restaurant_id and oi.order_id = v_order_id and oi.course_status = 'fired';

  return jsonb_build_object(
    'order_id', v_order_id,
    'ticket_no', v_ticket,
    'status', v_status,
    'created', true,
    'stations', to_jsonb(v_stations)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- create_payment_tx
-- ---------------------------------------------------------------------------
-- p_allocations: jsonb array (1..200) of { "order_item_id": uuid, "amount_huf": int > 0 }
-- p_vat_breakdown: jsonb array, one object per VAT rate of the allocated items,
--   ascending by rate: { rate, items_gross_huf, service_fee_huf, gross_huf, net_huf, vat_huf }
--
-- The amounts are computed by src/lib/money/calculator.ts from DB state. This
-- function re-derives every one of them under row locks and rejects any
-- mismatch (GF_PAYMENT_MISMATCH) or any allocation above the item's open
-- amount (GF_OVERPAY). Nothing is trusted.
--
-- Returns jsonb { payment_id, created, total_huf, session_status, session_open_huf }.
create function public.create_payment_tx(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_table_session_id uuid,
  p_method text,
  p_idempotency_key text,
  p_allocations jsonb,
  p_items_gross_huf integer,
  p_service_fee_huf integer,
  p_service_fee_waived boolean,
  p_tip_huf integer,
  p_rounding_huf integer,
  p_total_huf integer,
  p_vat_breakdown jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_session record;
  v_existing record;
  v_fee_bp integer;
  v_alloc jsonb;
  v_item_ids uuid[] := '{}';
  v_amounts integer[] := '{}';
  v_item_id uuid;
  v_amount integer;
  v_item record;
  v_open integer;
  v_items_gross bigint := 0;
  v_fee integer;
  v_payable bigint;
  v_digit integer;
  v_rounding integer;
  v_expected_vat jsonb;
  v_payment_id uuid;
  v_session_open integer;
  i integer;
begin
  -- Argument shape ----------------------------------------------------------
  if p_restaurant_id is null or p_table_session_id is null
     or p_method is null or p_method not in ('cash', 'card', 'szep_card')
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100
     or p_allocations is null or jsonb_typeof(p_allocations) <> 'array'
     or jsonb_array_length(p_allocations) not between 1 and 200
     or p_items_gross_huf is null or p_items_gross_huf <= 0
     or p_service_fee_huf is null or p_service_fee_huf < 0
     or p_service_fee_waived is null
     or p_tip_huf is null or p_tip_huf not between 0 and 999999
     or p_rounding_huf is null or p_rounding_huf not between -2 and 2
     or p_total_huf is null or p_total_huf < 0
     or p_vat_breakdown is null or jsonb_typeof(p_vat_breakdown) <> 'array' then
    raise exception 'GF_INVALID_INPUT: create_payment_tx arguments out of range' using errcode = 'P0001';
  end if;

  perform public.kds_assert_actor(p_restaurant_id, p_staff_id, null, array['admin', 'waiter']);

  -- Session lock: serializes every payment, refund and close of this table.
  select ts.id, ts.status
    into v_session
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = p_table_session_id
   for update;
  if not found then
    raise exception 'GF_NOT_FOUND: table session not found' using errcode = 'P0001';
  end if;

  -- Idempotency: the same key returns the payment it already created.
  select p.id, p.table_session_id, p.total_huf
    into v_existing
    from public.payments p
   where p.restaurant_id = p_restaurant_id and p.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.table_session_id <> p_table_session_id then
      raise exception 'GF_IDEMPOTENCY_CONFLICT: key already used for another session' using errcode = 'P0001';
    end if;
    select coalesce(sum(b.open_huf), 0)::integer into v_session_open
      from public.session_item_balances(p_restaurant_id, p_table_session_id) b;
    return jsonb_build_object(
      'payment_id', v_existing.id,
      'created', false,
      'total_huf', v_existing.total_huf,
      'session_status', v_session.status,
      'session_open_huf', v_session_open
    );
  end if;

  if v_session.status not in ('open', 'paying') then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  -- Parse allocations ---------------------------------------------------------
  for v_alloc in select value from jsonb_array_elements(p_allocations)
  loop
    if jsonb_typeof(v_alloc) <> 'object'
       or jsonb_typeof(v_alloc -> 'order_item_id') is distinct from 'string'
       or jsonb_typeof(v_alloc -> 'amount_huf') is distinct from 'number'
       or (v_alloc ->> 'amount_huf') !~ '^[0-9]{1,9}$' then
      raise exception 'GF_INVALID_INPUT: malformed allocation' using errcode = 'P0001';
    end if;
    begin
      v_item_id := (v_alloc ->> 'order_item_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'GF_INVALID_INPUT: malformed allocation' using errcode = 'P0001';
    end;
    v_amount := (v_alloc ->> 'amount_huf')::integer;
    if v_amount <= 0 then
      raise exception 'GF_INVALID_INPUT: allocation must be positive' using errcode = 'P0001';
    end if;
    if v_item_id = any (v_item_ids) then
      raise exception 'GF_INVALID_INPUT: duplicate allocation' using errcode = 'P0001';
    end if;
    v_item_ids := v_item_ids || v_item_id;
    v_amounts := v_amounts || v_amount;
  end loop;

  -- Lock the allocated items (id order) and re-validate against open_huf ----
  perform 1
     from public.order_items oi
    where oi.restaurant_id = p_restaurant_id and oi.id = any (v_item_ids)
    order by oi.id
      for update;

  for i in 1 .. cardinality(v_item_ids)
  loop
    select oi.id, oi.table_session_id, oi.item_status, oi.quantity, oi.cancelled_quantity,
           oi.unit_price_huf, o.status as order_status
      into v_item
      from public.order_items oi
      join public.orders o on o.restaurant_id = oi.restaurant_id and o.id = oi.order_id
     where oi.restaurant_id = p_restaurant_id and oi.id = v_item_ids[i];
    if not found or v_item.table_session_id <> p_table_session_id then
      raise exception 'GF_NOT_FOUND: order item not found in this session' using errcode = 'P0001';
    end if;
    if v_item.order_status <> 'active' or v_item.item_status = 'cancelled' then
      raise exception 'GF_OVERPAY: item is not payable' using errcode = 'P0001';
    end if;
    v_open := (v_item.quantity - v_item.cancelled_quantity) * v_item.unit_price_huf
              - public.order_item_paid_huf(p_restaurant_id, v_item.id);
    if v_amounts[i] > v_open then
      raise exception 'GF_OVERPAY: allocation exceeds the open amount' using errcode = 'P0001';
    end if;
    v_items_gross := v_items_gross + v_amounts[i];
  end loop;

  -- Re-derive every amount ------------------------------------------------------
  if v_items_gross <> p_items_gross_huf then
    raise exception 'GF_PAYMENT_MISMATCH: items gross' using errcode = 'P0001';
  end if;

  select (r.service_fee_pct * 100)::integer into v_fee_bp
    from public.restaurants r where r.id = p_restaurant_id;
  v_fee := case
    when p_service_fee_waived or v_fee_bp = 0 then 0
    else public.money_round_half_up(v_items_gross * v_fee_bp, 10000)::integer
  end;
  if v_fee <> p_service_fee_huf then
    raise exception 'GF_PAYMENT_MISMATCH: service fee' using errcode = 'P0001';
  end if;

  v_payable := v_items_gross + v_fee + p_tip_huf;
  v_rounding := 0;
  if p_method = 'cash' then
    v_digit := (v_payable % 10)::integer;
    v_rounding := (array[0, -1, -2, 2, 1, 0, -1, -2, 2, 1])[v_digit + 1];
  end if;
  if v_rounding <> p_rounding_huf or v_payable + v_rounding <> p_total_huf then
    raise exception 'GF_PAYMENT_MISMATCH: rounding or total' using errcode = 'P0001';
  end if;

  -- VAT summary: group item gross by rate, fee split by largest remainder
  -- (ties to the lower rate), net = round_half_up(gross * 100, 100 + rate).
  with alloc as (
    select u.item_id, u.amount
      from unnest(v_item_ids, v_amounts) as u(item_id, amount)
  ),
  groups as (
    select oi.vat_rate::integer as rate, sum(a.amount)::bigint as items_gross
      from alloc a
      join public.order_items oi on oi.restaurant_id = p_restaurant_id and oi.id = a.item_id
     group by oi.vat_rate
  ),
  shares as (
    select g.rate, g.items_gross,
           (v_fee::bigint * g.items_gross) / v_items_gross as fee_floor,
           (v_fee::bigint * g.items_gross) % v_items_gross as fee_rem
      from groups g
  ),
  ranked as (
    select s.*, row_number() over (order by s.fee_rem desc, s.rate asc) as rn,
           v_fee - sum(s.fee_floor) over () as leftover
      from shares s
  ),
  fee_parts as (
    select r.rate, r.items_gross,
           r.fee_floor + case when r.rn <= r.leftover then 1 else 0 end as fee_part
      from ranked r
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rate', f.rate,
           'items_gross_huf', f.items_gross,
           'service_fee_huf', f.fee_part,
           'gross_huf', f.items_gross + f.fee_part,
           'net_huf', public.money_round_half_up((f.items_gross + f.fee_part) * 100, 100 + f.rate),
           'vat_huf', (f.items_gross + f.fee_part)
                      - public.money_round_half_up((f.items_gross + f.fee_part) * 100, 100 + f.rate)
         ) order by f.rate), '[]'::jsonb)
    into v_expected_vat
    from fee_parts f;

  if v_expected_vat <> p_vat_breakdown then
    raise exception 'GF_PAYMENT_MISMATCH: VAT breakdown' using errcode = 'P0001';
  end if;

  -- Write ------------------------------------------------------------------------
  insert into public.payments (
    restaurant_id, table_session_id, method, status, items_gross_huf, service_fee_huf,
    service_fee_waived, tip_huf, rounding_huf, total_huf, vat_breakdown, idempotency_key,
    created_by_staff_id
  ) values (
    p_restaurant_id, p_table_session_id, p_method, 'completed', v_items_gross, v_fee,
    p_service_fee_waived, p_tip_huf, v_rounding, p_total_huf, v_expected_vat, p_idempotency_key,
    p_staff_id
  )
  returning id into v_payment_id;

  insert into public.payment_allocations (restaurant_id, payment_id, order_item_id, amount_huf)
  select p_restaurant_id, v_payment_id, u.item_id, u.amount
    from unnest(v_item_ids, v_amounts) as u(item_id, amount);

  if v_session.status = 'open' then
    update public.table_sessions ts
       set status = 'paying'
     where ts.restaurant_id = p_restaurant_id and ts.id = p_table_session_id;
  end if;

  insert into public.order_events (
    restaurant_id, table_session_id, actor_type, actor_staff_id, event_type, payload
  ) values (
    p_restaurant_id, p_table_session_id, 'staff', p_staff_id, 'payment_created',
    jsonb_build_object(
      'payment_id', v_payment_id,
      'method', p_method,
      'items_gross_huf', v_items_gross,
      'service_fee_huf', v_fee,
      'service_fee_waived', p_service_fee_waived,
      'tip_huf', p_tip_huf,
      'rounding_huf', v_rounding,
      'total_huf', p_total_huf,
      'allocation_count', cardinality(v_item_ids)
    )
  );

  select coalesce(sum(b.open_huf), 0)::integer into v_session_open
    from public.session_item_balances(p_restaurant_id, p_table_session_id) b;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'created', true,
    'total_huf', p_total_huf,
    'session_status', 'paying',
    'session_open_huf', v_session_open
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- refund_payment_tx
-- ---------------------------------------------------------------------------
-- p_reason: wrong_method | wrong_amount | guest_request | duplicate | other
-- Only while the session is open/paying. When no completed payment remains,
-- a `paying` session returns to `open`.
-- Returns jsonb { payment_id, table_session_id, session_status, session_open_huf }.
create function public.refund_payment_tx(
  p_restaurant_id uuid,
  p_staff_id uuid,
  p_payment_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_session_id uuid;
  v_session record;
  v_payment record;
  v_status text;
  v_session_open integer;
begin
  if p_restaurant_id is null or p_payment_id is null
     or p_reason is null or p_reason not in ('wrong_method', 'wrong_amount', 'guest_request', 'duplicate', 'other') then
    raise exception 'GF_INVALID_INPUT: refund_payment_tx arguments out of range' using errcode = 'P0001';
  end if;

  perform public.kds_assert_actor(p_restaurant_id, p_staff_id, null, array['admin', 'waiter']);

  select p.table_session_id into v_session_id
    from public.payments p
   where p.restaurant_id = p_restaurant_id and p.id = p_payment_id;
  if not found then
    raise exception 'GF_NOT_FOUND: payment not found' using errcode = 'P0001';
  end if;

  select ts.id, ts.status
    into v_session
    from public.table_sessions ts
   where ts.restaurant_id = p_restaurant_id and ts.id = v_session_id
   for update;
  if v_session.status not in ('open', 'paying') then
    raise exception 'GF_SESSION_NOT_OPEN: table session is not open' using errcode = 'P0001';
  end if;

  select p.id, p.status, p.method, p.total_huf
    into v_payment
    from public.payments p
   where p.restaurant_id = p_restaurant_id and p.id = p_payment_id
   for update;
  if v_payment.status <> 'completed' then
    raise exception 'GF_ALREADY_REFUNDED: payment is already refunded' using errcode = 'P0001';
  end if;

  update public.payments p
     set status = 'refunded', refunded_at = v_now, refunded_by_staff_id = p_staff_id, refund_reason = p_reason
   where p.restaurant_id = p_restaurant_id and p.id = p_payment_id;

  v_status := v_session.status;
  if v_status = 'paying' and not exists (
    select 1 from public.payments p
     where p.restaurant_id = p_restaurant_id and p.table_session_id = v_session_id and p.status = 'completed'
  ) then
    update public.table_sessions ts
       set status = 'open'
     where ts.restaurant_id = p_restaurant_id and ts.id = v_session_id;
    v_status := 'open';
  end if;

  insert into public.order_events (
    restaurant_id, table_session_id, actor_type, actor_staff_id, event_type, reason, payload
  ) values (
    p_restaurant_id, v_session_id, 'staff', p_staff_id, 'payment_refunded', p_reason,
    jsonb_build_object('payment_id', p_payment_id, 'method', v_payment.method, 'total_huf', v_payment.total_huf,
                       'session_status', v_status)
  );

  select coalesce(sum(b.open_huf), 0)::integer into v_session_open
    from public.session_item_balances(p_restaurant_id, v_session_id) b;

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'table_session_id', v_session_id,
    'session_status', v_status,
    'session_open_huf', v_session_open
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Lockdown (CLAUDE.md §3.2). `create or replace` keeps existing ACLs; the
-- statements are repeated for the replaced functions so this file is
-- self-describing.
-- ---------------------------------------------------------------------------

revoke execute on function public.money_round_half_up(bigint, bigint) from public, anon, authenticated;
grant execute on function public.money_round_half_up(bigint, bigint) to service_role;
revoke execute on function public.order_item_paid_huf(uuid, uuid) from public, anon, authenticated;
grant execute on function public.order_item_paid_huf(uuid, uuid) to service_role;
revoke execute on function public.session_item_balances(uuid, uuid) from public, anon, authenticated;
grant execute on function public.session_item_balances(uuid, uuid) to service_role;
revoke execute on function public.void_order_item_tx(uuid, uuid, uuid, integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.void_order_item_tx(uuid, uuid, uuid, integer, text, integer) to service_role;
revoke execute on function public.close_table_session_tx(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.close_table_session_tx(uuid, uuid, uuid) to service_role;
revoke execute on function public.create_order_tx(uuid, uuid, text, uuid, uuid, text, jsonb, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.create_order_tx(uuid, uuid, text, uuid, uuid, text, jsonb, boolean, boolean)
  to service_role;
revoke execute on function public.create_payment_tx(
  uuid, uuid, uuid, text, text, jsonb, integer, integer, boolean, integer, integer, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.create_payment_tx(
  uuid, uuid, uuid, text, text, jsonb, integer, integer, boolean, integer, integer, integer, jsonb
) to service_role;
revoke execute on function public.refund_payment_tx(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.refund_payment_tx(uuid, uuid, uuid, text) to service_role;
