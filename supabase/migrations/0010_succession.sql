-- Life App — 0010 succession sowing
--
-- Succession sowing: for cut-and-come-again crops (lettuce, beans, beets…) you
-- don't sow once — you sow a fresh batch every couple of weeks so the supply is
-- continuous rather than one glut. This adds a helper that stamps out several
-- staggered grows of the same template in one go.
--
-- Mechanically it reuses 0009's frost-anchored engine unchanged: each batch is
-- the same template shifted later by (batch_index * interval) days. The core of
-- create_grow_from_template is refactored into an internal, shift-aware helper
-- so both the single-grow RPC and the succession RPC share exactly one code path
-- (no drift between "one grow" and "one batch").

-- ---------------------------------------------------------------------------
-- Internal: create one grow from a template, with every resolved schedule date
-- pushed later by p_shift_days (0 = the plain single grow). p_note seeds the
-- grow's notes (used to label succession batches). Not granted to clients — it
-- is called only through the security-definer wrappers below.
-- ---------------------------------------------------------------------------
create or replace function _create_grow_shifted(
  p_household   uuid,
  p_template    uuid,
  p_season_year int,
  p_variety     text,
  p_location    text,
  p_shift_days  int,
  p_note        text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  tpl           grow_templates%rowtype;
  gs            garden_settings%rowtype;
  cat_garden    uuid;
  v_real_frost  date;   -- household's actual last frost (stored on the grow)
  v_anchor      date;   -- shifted frost anchor that drives this batch's schedule
  v_fall_frost  date;
  v_sow         date;
  v_plant_out   date;
  v_harv_start  date;
  v_harv_end    date;
  v_stage       grow_stage;
  v_grow        uuid;
  v_location    text;
  today         date;
  step          record;
  base          date;
  step_start    date;
  step_end      date;
  dates         jsonb;
  def_rule      jsonb;
  def_start     date;
  def_recur     recurrence_type;
begin
  select * into tpl from grow_templates where id = p_template and household_id = p_household;
  if not found then
    raise exception 'template % not found', p_template;
  end if;

  select * into gs from garden_settings where household_id = p_household;
  if not found then
    raise exception 'garden settings missing — call ensure_garden first';
  end if;

  -- Real frost (for storage) and the shifted anchor that drives this batch.
  v_real_frost := make_date(p_season_year,
                            extract(month from gs.last_frost_date)::int,
                            extract(day   from gs.last_frost_date)::int);
  v_fall_frost := make_date(p_season_year,
                            extract(month from gs.first_fall_frost_date)::int,
                            extract(day   from gs.first_fall_frost_date)::int);
  v_anchor := v_real_frost + coalesce(p_shift_days, 0);

  v_plant_out  := v_anchor + tpl.plant_out_offset_days;
  if tpl.direct_sow or tpl.sow_offset_days is null then
    v_sow := v_plant_out;
  else
    v_sow := v_anchor + tpl.sow_offset_days;
  end if;
  v_harv_start := (case when tpl.direct_sow then v_sow else v_plant_out end) + tpl.days_to_maturity;
  v_harv_end   := v_harv_start + tpl.harvest_window_days;

  today := household_today(p_household);
  v_stage := case
    when today < coalesce(v_sow, v_plant_out) then 'planned'
    when today < v_plant_out                   then 'sowing'
    when today < v_harv_start                  then 'growing'
    when today <= v_harv_end                   then 'harvesting'
    else 'done'
  end;

  v_location := coalesce(p_location, tpl.default_location);

  insert into grows (household_id, crop, variety, location, season_year, template_id, stage,
    last_frost_date, sow_date, plant_out_date, expected_harvest_start, expected_harvest_end,
    days_to_maturity, notes, sort_order)
  values (p_household, tpl.crop, p_variety, v_location, p_season_year, tpl.id, v_stage,
    v_real_frost, v_sow, v_plant_out, v_harv_start, v_harv_end, tpl.days_to_maturity, p_note,
    coalesce((select max(sort_order) + 1 from grows where household_id = p_household and not is_archived), 0))
  returning id into v_grow;

  select id into cat_garden from categories where household_id = p_household and name = 'Garden' limit 1;

  for step in
    select * from grow_template_steps where template_id = tpl.id order by sort_order
  loop
    base := case step.anchor
      when 'last_frost' then v_anchor
      when 'sow'        then v_sow
      when 'plant_out'  then v_plant_out
      when 'harvest'    then v_harv_start
    end;
    step_start := base + step.offset_days;

    if step.recurrence_type = 'fixed'
       and step.interval_count is not null and step.interval_unit is not null then
      if step.stage = 'harvesting' then
        step_end := v_harv_end;
      elsif step.repeat_until_days is not null then
        step_end := step_start + step.repeat_until_days;
      else
        step_end := v_fall_frost;
      end if;
      if step_end < step_start then
        step_end := step_start;
      end if;

      select coalesce(jsonb_agg(to_char(d, 'YYYY-MM-DD') order by d), '[]'::jsonb)
        into dates
      from generate_series(
             step_start::timestamp,
             step_end::timestamp,
             make_interval(
               days   => case step.interval_unit when 'day'   then step.interval_count else 0 end,
               weeks  => case step.interval_unit when 'week'  then step.interval_count else 0 end,
               months => case step.interval_unit when 'month' then step.interval_count else 0 end
             )
           ) as g(d);

      if dates = '[]'::jsonb then
        continue;
      end if;
      def_recur := 'fixed';
      def_rule  := jsonb_build_object('dates', dates);
      def_start := null;
    else
      def_recur := 'none';
      def_rule  := null;
      def_start := step_start;
    end if;

    insert into task_definitions (household_id, title, category_id, kind, scope,
      recurrence_type, start_date, fixed_rule, grow_id, grow_stage)
    values (p_household, tpl.crop || ' — ' || step.title, cat_garden, 'task', 'group',
      def_recur, def_start, def_rule, v_grow, step.stage);
  end loop;

  return v_grow;
end;
$$;

-- ---------------------------------------------------------------------------
-- Public single-grow RPC — now a thin wrapper over the shared helper (shift 0),
-- keeping the same signature so 0009's callers are unaffected.
-- ---------------------------------------------------------------------------
create or replace function create_grow_from_template(
  p_template     uuid,
  p_season_year  int,
  p_variety      text default null,
  p_location     text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  hh uuid;
begin
  select household_id into hh from household_users where auth_user_id = auth.uid() limit 1;
  if hh is null then
    raise exception 'no household for current user';
  end if;
  return _create_grow_shifted(hh, p_template, p_season_year, p_variety, p_location, 0, null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Succession RPC — stamp out staggered batches of one template, each shifted a
-- further p_interval_days later. Stops early once a batch would be sown after
-- the season's first fall frost (no point), and is hard-capped at 24 batches.
-- Returns the number of grows actually created.
-- ---------------------------------------------------------------------------
create or replace function create_succession_grows(
  p_template      uuid,
  p_season_year   int,
  p_variety       text,
  p_location      text,
  p_interval_days int,
  p_batches       int
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  hh          uuid;
  tpl         grow_templates%rowtype;
  gs          garden_settings%rowtype;
  base_frost  date;
  fall_frost  date;
  batch_sow   date;
  n_batches   int;
  step_days   int;
  k           int;
  made        int := 0;
begin
  select household_id into hh from household_users where auth_user_id = auth.uid() limit 1;
  if hh is null then
    raise exception 'no household for current user';
  end if;

  step_days := coalesce(p_interval_days, 0);
  if step_days < 1 then
    raise exception 'succession interval must be at least 1 day';
  end if;
  n_batches := least(greatest(coalesce(p_batches, 1), 1), 24);

  select * into tpl from grow_templates where id = p_template and household_id = hh;
  if not found then
    raise exception 'template % not found', p_template;
  end if;
  select * into gs from garden_settings where household_id = hh;
  if not found then
    raise exception 'garden settings missing — call ensure_garden first';
  end if;

  base_frost := make_date(p_season_year,
                          extract(month from gs.last_frost_date)::int,
                          extract(day   from gs.last_frost_date)::int);
  fall_frost := make_date(p_season_year,
                          extract(month from gs.first_fall_frost_date)::int,
                          extract(day   from gs.first_fall_frost_date)::int);

  for k in 0 .. n_batches - 1 loop
    -- The batch's sow date, mirroring the helper's own derivation.
    if tpl.direct_sow or tpl.sow_offset_days is null then
      batch_sow := base_frost + (k * step_days) + tpl.plant_out_offset_days;
    else
      batch_sow := base_frost + (k * step_days) + tpl.sow_offset_days;
    end if;
    exit when batch_sow > fall_frost;  -- season has closed; stop stamping batches

    perform _create_grow_shifted(
      hh, p_template, p_season_year, p_variety, p_location,
      k * step_days, 'Succession batch ' || (k + 1));
    made := made + 1;
  end loop;

  return made;
end;
$$;

grant execute on function create_grow_from_template(uuid, int, text, text)             to authenticated;
grant execute on function create_succession_grows(uuid, int, text, text, int, int)     to authenticated;
