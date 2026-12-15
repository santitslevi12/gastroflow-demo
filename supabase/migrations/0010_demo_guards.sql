-- 0010_demo_guards.sql
-- Hardening: the seed helpers demo_restore_seed and demo_open_seed_table
-- refuse non-demo restaurants as their first step (GF_NOT_DEMO), so they are
-- safe even when called directly with the service key, not only through
-- reset_demo_tenant_tx / create_sandbox_tenant_tx (which already check or
-- create is_demo = true). Bodies are otherwise unchanged from 0009.
-- demo_restore_seed keeps its null-argument check first so a null id still
-- reports GF_INVALID_INPUT.

create or replace function public.demo_restore_seed(p_restaurant_id uuid, p_seed jsonb)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_is_demo boolean;
  v_row jsonb;
  v_staff_ids uuid[];
  v_table_numbers integer[];
  v_category_ids uuid[];
  v_item_ids uuid[];
begin
  if p_restaurant_id is null or p_seed is null or jsonb_typeof(p_seed) <> 'object' then
    raise exception 'GF_INVALID_INPUT: demo_restore_seed arguments missing' using errcode = 'P0001';
  end if;

  -- Guard (0010): only demo restaurants, even when called directly with the service key.
  select r.is_demo into v_is_demo from public.restaurants r where r.id = p_restaurant_id;
  if not found then
    raise exception 'GF_NOT_FOUND: restaurant not found' using errcode = 'P0001';
  end if;
  if not v_is_demo then
    raise exception 'GF_NOT_DEMO: seed helpers run only on demo restaurants' using errcode = 'P0001';
  end if;

  update public.restaurants r
     set name = p_seed #>> '{restaurant,name}',
         ordering_mode = p_seed #>> '{restaurant,ordering_mode}',
         service_fee_pct = (p_seed #>> '{restaurant,service_fee_pct}')::numeric,
         business_day_cutoff_hour = (p_seed #>> '{restaurant,business_day_cutoff_hour}')::integer,
         timezone = p_seed #>> '{restaurant,timezone}',
         kds_warn_minutes = (p_seed #>> '{restaurant,kds_warn_minutes}')::integer,
         kds_late_minutes = (p_seed #>> '{restaurant,kds_late_minutes}')::integer
   where r.id = p_restaurant_id;

  -- Staff: seed members upserted (PIN restored); others deactivated and logged out.
  select coalesce(array_agg((s ->> 'id')::uuid), '{}') into v_staff_ids
    from jsonb_array_elements(p_seed -> 'staff') s;
  update public.staff_users su set is_active = false
   where su.restaurant_id = p_restaurant_id and su.is_active and not (su.id = any (v_staff_ids));
  update public.staff_sessions ss set revoked_at = now()
   where ss.restaurant_id = p_restaurant_id and ss.revoked_at is null and not (ss.staff_id = any (v_staff_ids));
  for v_row in select * from jsonb_array_elements(p_seed -> 'staff') loop
    insert into public.staff_users (id, restaurant_id, name, role, pin_hash, is_active)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, v_row ->> 'name', v_row ->> 'role', v_row ->> 'pin_hash', true)
    on conflict (id) do update
      set name = excluded.name, role = excluded.role, pin_hash = excluded.pin_hash, is_active = true
      where public.staff_users.restaurant_id = p_restaurant_id;
  end loop;

  -- Tables: upsert by number, keep existing QR tokens; others deactivated.
  select coalesce(array_agg((t ->> 'number')::integer), '{}') into v_table_numbers
    from jsonb_array_elements(p_seed -> 'tables') t;
  update public.tables tb set is_active = false
   where tb.restaurant_id = p_restaurant_id and tb.is_active and not (tb.number = any (v_table_numbers));
  for v_row in select * from jsonb_array_elements(p_seed -> 'tables') loop
    insert into public.tables (restaurant_id, number, label, zone, capacity, qr_token, is_active)
    values (p_restaurant_id, (v_row ->> 'number')::integer, v_row ->> 'label', v_row ->> 'zone',
            (v_row ->> 'capacity')::integer, v_row ->> 'qr_token', true)
    on conflict (restaurant_id, number) do update
      set label = excluded.label, zone = excluded.zone, capacity = excluded.capacity, is_active = true;
  end loop;

  -- Menu: modifiers replaced, categories / items upserted, the rest deactivated.
  delete from public.modifier_options mo where mo.restaurant_id = p_restaurant_id;
  delete from public.modifier_groups mg where mg.restaurant_id = p_restaurant_id;

  select coalesce(array_agg((c ->> 'id')::uuid), '{}') into v_category_ids
    from jsonb_array_elements(p_seed -> 'categories') c;
  select coalesce(array_agg((i ->> 'id')::uuid), '{}') into v_item_ids
    from jsonb_array_elements(p_seed -> 'items') i;
  update public.menu_items mi set is_active = false
   where mi.restaurant_id = p_restaurant_id and mi.is_active and not (mi.id = any (v_item_ids));
  update public.categories c set is_active = false
   where c.restaurant_id = p_restaurant_id and c.is_active and not (c.id = any (v_category_ids));

  for v_row in select * from jsonb_array_elements(p_seed -> 'categories') loop
    insert into public.categories (id, restaurant_id, name_hu, name_en, station, default_course, sort_order, is_active)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, v_row ->> 'name_hu', v_row ->> 'name_en', v_row ->> 'station',
            v_row ->> 'default_course', (v_row ->> 'sort_order')::integer, true)
    on conflict (id) do update
      set name_hu = excluded.name_hu, name_en = excluded.name_en, station = excluded.station,
          default_course = excluded.default_course, sort_order = excluded.sort_order, is_active = true
      where public.categories.restaurant_id = p_restaurant_id;
  end loop;

  for v_row in select * from jsonb_array_elements(p_seed -> 'items') loop
    insert into public.menu_items (id, restaurant_id, category_id, name_hu, name_en, description_hu, description_en,
                                   price_huf, vat_rate, allergens, is_available, image_url, sort_order, is_active)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, (v_row ->> 'category_id')::uuid, v_row ->> 'name_hu',
            v_row ->> 'name_en', v_row ->> 'description_hu', v_row ->> 'description_en',
            (v_row ->> 'price_huf')::integer, (v_row ->> 'vat_rate')::smallint,
            array(select jsonb_array_elements_text(v_row -> 'allergens')), true, null,
            (v_row ->> 'sort_order')::integer, true)
    on conflict (id) do update
      set category_id = excluded.category_id, name_hu = excluded.name_hu, name_en = excluded.name_en,
          description_hu = excluded.description_hu, description_en = excluded.description_en,
          price_huf = excluded.price_huf, vat_rate = excluded.vat_rate, allergens = excluded.allergens,
          is_available = true, image_url = null, sort_order = excluded.sort_order, is_active = true
      where public.menu_items.restaurant_id = p_restaurant_id;
  end loop;

  for v_row in select * from jsonb_array_elements(p_seed -> 'groups') loop
    insert into public.modifier_groups (id, restaurant_id, menu_item_id, name_hu, name_en, min_select, max_select, sort_order)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, (v_row ->> 'menu_item_id')::uuid, v_row ->> 'name_hu',
            v_row ->> 'name_en', (v_row ->> 'min_select')::integer, (v_row ->> 'max_select')::integer,
            (v_row ->> 'sort_order')::integer);
  end loop;

  for v_row in select * from jsonb_array_elements(p_seed -> 'options') loop
    insert into public.modifier_options (id, restaurant_id, group_id, label_hu, label_en, price_delta_huf,
                                         allergens, sort_order, is_available)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, (v_row ->> 'group_id')::uuid, v_row ->> 'label_hu',
            v_row ->> 'label_en', (v_row ->> 'price_delta_huf')::integer,
            array(select jsonb_array_elements_text(v_row -> 'allergens')), (v_row ->> 'sort_order')::integer, true);
  end loop;
end;
$$;

-- Opens the seed's Table 1 for QR ordering and writes session_opened.
create or replace function public.demo_open_seed_table(p_restaurant_id uuid, p_seed jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_is_demo boolean;
  v_table_id uuid;
  v_staff_id uuid := (p_seed #>> '{session,opened_by_staff_id}')::uuid;
  v_session_id uuid;
begin
  -- Guard (0010): only demo restaurants, even when called directly with the service key.
  select r.is_demo into v_is_demo from public.restaurants r where r.id = p_restaurant_id;
  if not found then
    raise exception 'GF_NOT_FOUND: restaurant not found' using errcode = 'P0001';
  end if;
  if not v_is_demo then
    raise exception 'GF_NOT_DEMO: seed helpers run only on demo restaurants' using errcode = 'P0001';
  end if;

  select tb.id into v_table_id
    from public.tables tb
   where tb.restaurant_id = p_restaurant_id and tb.number = (p_seed #>> '{session,table_number}')::integer;
  if v_table_id is null then
    raise exception 'GF_INVALID_INPUT: seed table missing' using errcode = 'P0001';
  end if;

  insert into public.table_sessions (restaurant_id, table_id, status, session_pin, qr_ordering_enabled, opened_by_staff_id)
  values (p_restaurant_id, v_table_id, 'open', p_seed #>> '{session,session_pin}', true, v_staff_id)
  returning id into v_session_id;

  insert into public.order_events (restaurant_id, table_session_id, actor_type, event_type, payload)
  values (p_restaurant_id, v_session_id, 'system', 'session_opened',
          jsonb_build_object('table_id', v_table_id, 'qr_ordering_enabled', true));
  return v_session_id;
end;
$$;

revoke execute on function public.demo_restore_seed(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.demo_restore_seed(uuid, jsonb) to service_role;
revoke execute on function public.demo_open_seed_table(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.demo_open_seed_table(uuid, jsonb) to service_role;
