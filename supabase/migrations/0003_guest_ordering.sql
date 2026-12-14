-- GastroFlow 0003: guest ordering (Phase 2).
--
-- 1. create_order_tx: the only way an order enters the database. One
--    transaction; prices, VAT, names, allergens and modifiers are snapshotted
--    from DB state (client-sent prices do not exist in the input at all).
--    Idempotent on (restaurant_id, idempotency_key).
-- 2. Guest-session invalidation trigger: switching QR ordering off or closing a
--    table session deletes its guest sessions, whatever code path does it
--    (CLAUDE.md §3.5).
--
-- Errors are raised as 'GF_<CODE>: message' with SQLSTATE P0001; services map
-- the code to Hungarian UI messages.

-- ---------------------------------------------------------------------------
-- create_order_tx
-- ---------------------------------------------------------------------------
--
-- p_items: jsonb array (1..50) of
--   { "menu_item_id": uuid, "quantity": 1..99, "option_ids": [uuid, ...], "note": text|null }
-- p_main_after_starter: hold mains while a starter is pending (default on, CLAUDE.md §5.3)
-- p_dessert_now:        fire desserts immediately (default off)
--
-- Returns jsonb: { order_id, ticket_no, status, created, stations }
--   created = false when the idempotency key already produced an order.
--   stations = distinct stations of the order's fired items (for KDS pings).
create function public.create_order_tx(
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
  if v_session.status <> 'open' then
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
  -- A starter is "pending" when it is in this cart, or in a non-finished order
  -- of the session and not yet served/cancelled.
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
-- Guest-session invalidation (CLAUDE.md §3.5)
-- ---------------------------------------------------------------------------

create function public.invalidate_guest_sessions()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if (new.status = 'closed' and old.status <> 'closed')
     or (old.qr_ordering_enabled and not new.qr_ordering_enabled) then
    delete from public.guest_sessions gs
     where gs.restaurant_id = new.restaurant_id and gs.table_session_id = new.id;
  end if;
  return new;
end;
$$;

create trigger table_sessions_invalidate_guest_sessions
  after update of status, qr_ordering_enabled on public.table_sessions
  for each row execute function public.invalidate_guest_sessions();

-- ---------------------------------------------------------------------------
-- Lockdown (CLAUDE.md §3.2)
-- ---------------------------------------------------------------------------

revoke execute on function public.create_order_tx(uuid, uuid, text, uuid, uuid, text, jsonb, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.create_order_tx(uuid, uuid, text, uuid, uuid, text, jsonb, boolean, boolean)
  to service_role;
revoke execute on function public.invalidate_guest_sessions() from public, anon, authenticated;
grant execute on function public.invalidate_guest_sessions() to service_role;
