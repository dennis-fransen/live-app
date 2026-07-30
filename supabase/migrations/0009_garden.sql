-- Life App — 0009 garden (greenhouse / food production, ROADMAP Phase 4)
--
-- A "grow" is a crop planted in a place for a season (e.g. "Tomato 'Sungold' —
-- greenhouse — 2027"). It moves through a lifecycle:
--
--     planned → preparing → sowing → growing → harvesting → done
--
-- and it is the thing that *spawns work* into the two engines the app already
-- has, instead of inventing a third:
--
--   * the SCHEDULE (sow → pot on → harden off → plant out → feed → harvest)
--     becomes ordinary task_definitions (tagged with grow_id), so it flows
--     through the existing recurrence/completion machinery and shows up on
--     Today / Upcoming alongside the household chores.
--   * the SUPPLIES / COST (seed order, compost, netting) can hang off a linked
--     project (0005) — the parts/shopping/cost list, reused as-is.
--
-- Scheduling is anchored to the household's frost dates. A crop TEMPLATE encodes
-- steps as offsets from an anchor (last frost / sow / plant out / harvest);
-- creating a grow re-bases those offsets onto the chosen season and writes the
-- concrete dates. This is the short-season inland climate (Vuku / Verdal), so
-- the defaults are conservative.
--
-- A per-grow JOURNAL (with actual sow / germination / first-harvest dates and
-- logged yields) is the payoff: "what did we do last time, did it work, how
-- fast did it germinate?" — answerable year over year.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type grow_stage        as enum ('planned','preparing','sowing','growing','harvesting','done');
create type grow_anchor       as enum ('last_frost','sow','plant_out','harvest');
create type grow_journal_type as enum ('note','observation','germination','harvest','issue');

-- ---------------------------------------------------------------------------
-- Household garden settings — frost dates drive every computed schedule.
-- Stored as real dates; only the month/day matter (re-based onto each season's
-- year at grow-creation time).
-- ---------------------------------------------------------------------------
create table garden_settings (
  household_id         uuid primary key references households(id) on delete cascade,
  last_frost_date      date not null,   -- avg last spring frost (safe to plant out)
  first_fall_frost_date date not null,  -- avg first autumn frost (season closes)
  updated_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Crop templates — the reusable plan. Anchors resolve in this order:
--   last_frost (from settings) → sow_date → plant_out_date → harvest_start.
--   * direct_sow: seed goes straight in the ground at plant-out (no indoor
--     start); sow_date == plant_out_date and sow_offset_days is ignored.
--   * days_to_maturity counts from the transplant (or from sowing for direct).
-- ---------------------------------------------------------------------------
create table grow_templates (
  id                     uuid primary key default gen_random_uuid(),
  household_id           uuid not null references households(id) on delete cascade,
  crop                   text not null,
  name                   text not null,                 -- e.g. "Tomato — indoor start"
  direct_sow             boolean not null default false,
  sow_offset_days        int,                           -- from last frost (e.g. -56)
  plant_out_offset_days  int not null default 0,        -- from last frost
  days_to_maturity       int not null default 60,
  harvest_window_days    int not null default 30,
  default_location       text,
  notes                  text,
  sort_order             int not null default 0,
  created_at             timestamptz not null default now()
);

create index grow_templates_household_idx on grow_templates (household_id, sort_order);

-- Template steps — each becomes a task_definition on a grow, dated as
--   (anchor base date) + offset_days.
-- A step is either one-off (recurrence_type='none') or recurring care
-- (recurrence_type='fixed' + interval); recurring steps run from their start to
-- an end bound (harvest steps → end of harvest window; others → repeat_until_days
-- after start, or the first fall frost).
create table grow_template_steps (
  id                uuid primary key default gen_random_uuid(),
  template_id       uuid not null references grow_templates(id) on delete cascade,
  household_id      uuid not null references households(id) on delete cascade,
  title             text not null,                       -- e.g. "Pot on"
  stage             grow_stage not null,
  anchor            grow_anchor not null,
  offset_days       int not null default 0,
  recurrence_type   recurrence_type not null default 'none',
  interval_count    int,
  interval_unit     interval_unit,
  repeat_until_days int,                                 -- recurring: window length from start
  sort_order        int not null default 0
);

create index grow_template_steps_template_idx on grow_template_steps (template_id, sort_order);

-- ---------------------------------------------------------------------------
-- Grows — the first-class object.
-- ---------------------------------------------------------------------------
create table grows (
  id                     uuid primary key default gen_random_uuid(),
  household_id           uuid not null references households(id) on delete cascade,
  crop                   text not null,
  variety                text,
  location               text,                            -- bed / greenhouse (free text)
  season_year            int not null,
  template_id            uuid references grow_templates(id) on delete set null,
  stage                  grow_stage not null default 'planned',

  -- Resolved plan dates (snapshotted at creation so they stay stable).
  last_frost_date        date,
  sow_date               date,
  plant_out_date         date,
  expected_harvest_start date,
  expected_harvest_end   date,
  days_to_maturity       int,

  -- Actual milestones (hand-recorded) — the year-over-year learning fields.
  sown_on                date,
  germinated_on          date,
  first_harvest_on       date,

  notes                  text,
  project_id             uuid references projects(id) on delete set null, -- supplies/cost
  is_archived            boolean not null default false,
  sort_order             int not null default 0,
  created_at             timestamptz not null default now()
);

create index grows_household_idx on grows (household_id, is_archived, sort_order);

-- Tie garden tasks back to their grow. Nullable: ordinary household tasks keep
-- it null. On grow delete the task_definitions (and their occurrences) cascade.
alter table task_definitions
  add column grow_id    uuid references grows(id) on delete cascade,
  add column grow_stage grow_stage;

create index task_definitions_grow_idx on task_definitions (grow_id);

-- ---------------------------------------------------------------------------
-- Grow journal — dated observations + logged yields, per grow.
-- ---------------------------------------------------------------------------
create table grow_journal (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  grow_id       uuid not null references grows(id) on delete cascade,
  entry_date    date not null,
  entry_type    grow_journal_type not null default 'note',
  body          text,
  yield_amount  numeric(10,2),                            -- for entry_type='harvest'
  yield_unit    text,                                     -- kg, pcs, punnets…
  created_by    uuid references members(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index grow_journal_grow_idx on grow_journal (grow_id, entry_date desc);

-- ---------------------------------------------------------------------------
-- Row Level Security — every row scoped to the caller's household(s).
-- ---------------------------------------------------------------------------
alter table garden_settings     enable row level security;
alter table grow_templates      enable row level security;
alter table grow_template_steps enable row level security;
alter table grows               enable row level security;
alter table grow_journal        enable row level security;

create policy garden_settings_rw on garden_settings
  for all using (household_id in (select current_household_ids()))
  with check (household_id in (select current_household_ids()));
create policy grow_templates_rw on grow_templates
  for all using (household_id in (select current_household_ids()))
  with check (household_id in (select current_household_ids()));
create policy grow_template_steps_rw on grow_template_steps
  for all using (household_id in (select current_household_ids()))
  with check (household_id in (select current_household_ids()));
create policy grows_rw on grows
  for all using (household_id in (select current_household_ids()))
  with check (household_id in (select current_household_ids()));
create policy grow_journal_rw on grow_journal
  for all using (household_id in (select current_household_ids()))
  with check (household_id in (select current_household_ids()));

-- ---------------------------------------------------------------------------
-- Realtime — keep the mounted tablet in sync. Guarded no-op where the
-- publication is unavailable (plain Postgres in CI), matching 0004/0005.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['grows','grow_journal','garden_settings'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Deactivate a grow's tasks when it is archived or marked done, so stale
-- occurrences stop cluttering the board. Reopening the grow does not
-- auto-revive them (V1 keeps undo simple).
-- ---------------------------------------------------------------------------
create or replace function deactivate_grow_tasks()
returns trigger
language plpgsql
as $$
begin
  if (new.is_archived and not old.is_archived)
     or (new.stage = 'done' and old.stage <> 'done') then
    update task_definitions set is_active = false where grow_id = new.id;
    update task_occurrences o
       set status = 'skipped'
      from task_definitions d
     where o.definition_id = d.id and d.grow_id = new.id and o.status = 'open';
  end if;
  return new;
end;
$$;

create trigger grows_deactivate
  after update on grows
  for each row execute function deactivate_grow_tasks();

-- ---------------------------------------------------------------------------
-- Seed the starter crop templates for a household (idempotent: no-op if any
-- template already exists). Offsets tuned for a short inland season.
-- ---------------------------------------------------------------------------
create or replace function seed_garden_templates(p_household uuid)
returns void
language plpgsql
as $$
declare
  t uuid;
begin
  if exists (select 1 from grow_templates where household_id = p_household) then
    return;
  end if;

  -- helper-free: one insert per template, then its steps.

  -- 1. Tomato — indoor start (greenhouse)
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Tomato', 'Tomato — indoor start', false, -56, 7, 60, 45,
    'Greenhouse', 'Start early indoors; plant out once the greenhouse holds overnight warmth.', 0)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Sow indoors',       'sowing',     'last_frost', -56, 'none',  null,  null,   null, 0),
    (t, p_household, 'Pot on',            'sowing',     'sow',         21, 'none',  null,  null,   null, 1),
    (t, p_household, 'Harden off',        'sowing',     'plant_out',   -7, 'none',  null,  null,   null, 2),
    (t, p_household, 'Plant out',         'growing',    'plant_out',    0, 'none',  null,  null,   null, 3),
    (t, p_household, 'Feed & water',      'growing',    'plant_out',   14, 'fixed', 1,    'week',  null, 4),
    (t, p_household, 'Pinch side shoots', 'growing',    'plant_out',   21, 'fixed', 1,    'week',  null, 5),
    (t, p_household, 'Harvest',           'harvesting', 'harvest',      0, 'fixed', 3,    'day',   null, 6);

  -- 2. Cucumber — indoor start (greenhouse)
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Cucumber', 'Cucumber — indoor start', false, -28, 7, 55, 40,
    'Greenhouse', 'Hates cold roots — keep warm until well after last frost.', 1)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Sow indoors',  'sowing',     'last_frost', -28, 'none',  null, null,  null, 0),
    (t, p_household, 'Pot on',       'sowing',     'sow',         14, 'none',  null, null,  null, 1),
    (t, p_household, 'Harden off',   'sowing',     'plant_out',   -5, 'none',  null, null,  null, 2),
    (t, p_household, 'Plant out',    'growing',    'plant_out',    0, 'none',  null, null,  null, 3),
    (t, p_household, 'Feed & water', 'growing',    'plant_out',   14, 'fixed', 1,   'week', null, 4),
    (t, p_household, 'Harvest',      'harvesting', 'harvest',      0, 'fixed', 2,   'day',  null, 5);

  -- 3. Lettuce — succession (transplant)
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Lettuce', 'Lettuce — succession', false, -28, 0, 45, 21,
    'Outdoor bed', 'Sow a fresh tray every 2–3 weeks for a continuous supply.', 2)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Sow indoors',  'sowing',     'last_frost', -28, 'none',  null, null, null, 0),
    (t, p_household, 'Prick out',    'sowing',     'sow',         14, 'none',  null, null, null, 1),
    (t, p_household, 'Plant out',    'growing',    'plant_out',    0, 'none',  null, null, null, 2),
    (t, p_household, 'Harvest',      'harvesting', 'harvest',      0, 'fixed', 3,   'day', null, 3);

  -- 4. Beans (bush) — direct sow
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Beans', 'Bush beans — direct sow', true, null, 3, 55, 30,
    'Outdoor bed', 'Sow into warm soil only; they rot in the cold.', 3)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Direct sow',     'sowing',     'plant_out', 0,  'none',  null, null, null, 0),
    (t, p_household, 'Thin seedlings', 'growing',    'plant_out', 14, 'none',  null, null, null, 1),
    (t, p_household, 'Harvest',        'harvesting', 'harvest',   0,  'fixed', 2,   'day', null, 2);

  -- 5. Squash / courgette — indoor start
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Squash', 'Squash / courgette — indoor start', false, -21, 7, 50, 45,
    'Outdoor bed', 'Big plants — one or two go a long way.', 4)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Sow indoors',  'sowing',     'last_frost', -21, 'none',  null, null,  null, 0),
    (t, p_household, 'Pot on',       'sowing',     'sow',         14, 'none',  null, null,  null, 1),
    (t, p_household, 'Harden off',   'sowing',     'plant_out',   -5, 'none',  null, null,  null, 2),
    (t, p_household, 'Plant out',    'growing',    'plant_out',    0, 'none',  null, null,  null, 3),
    (t, p_household, 'Feed & water', 'growing',    'plant_out',   14, 'fixed', 1,   'week', null, 4),
    (t, p_household, 'Harvest',      'harvesting', 'harvest',      0, 'fixed', 2,   'day',  null, 5);

  -- 6. Carrots — direct sow
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Carrots', 'Carrots — direct sow', true, null, -7, 75, 30,
    'Outdoor bed', 'Sow thinly straight into the bed; keep evenly moist to germinate.', 5)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Direct sow', 'sowing',     'plant_out', 0,  'none', null, null, null, 0),
    (t, p_household, 'Thin',       'growing',    'sow',       21, 'none', null, null, null, 1),
    (t, p_household, 'Harvest',    'harvesting', 'harvest',   0,  'none', null, null, null, 2);

  -- 7. Strawberry — perennial bed
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Strawberry', 'Strawberry — perennial bed', true, null, 0, 40, 30,
    'Berry bed', 'Established bed: tidy in spring, net against birds, pick for jam.', 6)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Tidy & feed bed',     'preparing',  'plant_out', 0,  'none',  null, null, null, 0),
    (t, p_household, 'Mulch & net',         'growing',    'plant_out', 7,  'none',  null, null, null, 1),
    (t, p_household, 'Harvest',             'harvesting', 'harvest',   0,  'fixed', 2,   'day', null, 2),
    (t, p_household, 'Renovate after fruit','done',       'harvest',   35, 'none',  null, null, null, 3);

  -- 8. Cauliflower — indoor start
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Cauliflower', 'Cauliflower — indoor start', false, -35, 0, 70, 14,
    'Outdoor bed', 'Steady moisture and feeding, or the curds stay small.', 7)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Sow indoors',  'sowing',     'last_frost', -35, 'none',  null, null,  null, 0),
    (t, p_household, 'Pot on',       'sowing',     'sow',         14, 'none',  null, null,  null, 1),
    (t, p_household, 'Harden off',   'sowing',     'plant_out',   -7, 'none',  null, null,  null, 2),
    (t, p_household, 'Plant out',    'growing',    'plant_out',    0, 'none',  null, null,  null, 3),
    (t, p_household, 'Feed & water', 'growing',    'plant_out',   14, 'fixed', 1,   'week', null, 4),
    (t, p_household, 'Harvest',      'harvesting', 'harvest',      0, 'none',  null, null,  null, 5);

  -- 9. Broccoli — indoor start
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Broccoli', 'Broccoli — indoor start', false, -35, 0, 65, 21,
    'Outdoor bed', 'Cut the main head, then keep picking side shoots.', 8)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Sow indoors',  'sowing',     'last_frost', -35, 'none',  null, null,  null, 0),
    (t, p_household, 'Pot on',       'sowing',     'sow',         14, 'none',  null, null,  null, 1),
    (t, p_household, 'Harden off',   'sowing',     'plant_out',   -7, 'none',  null, null,  null, 2),
    (t, p_household, 'Plant out',    'growing',    'plant_out',    0, 'none',  null, null,  null, 3),
    (t, p_household, 'Feed & water', 'growing',    'plant_out',   14, 'fixed', 1,   'week', null, 4),
    (t, p_household, 'Harvest',      'harvesting', 'harvest',      0, 'fixed', 3,   'day',  null, 5);

  -- 10. Red beets — direct sow
  insert into grow_templates (household_id, crop, name, direct_sow, sow_offset_days,
    plant_out_offset_days, days_to_maturity, harvest_window_days, default_location, notes, sort_order)
  values (p_household, 'Red beets', 'Red beets — direct sow', true, null, -7, 55, 30,
    'Outdoor bed', 'Each seed is a cluster — thin to one seedling per station.', 9)
  returning id into t;
  insert into grow_template_steps (template_id, household_id, title, stage, anchor, offset_days,
    recurrence_type, interval_count, interval_unit, repeat_until_days, sort_order) values
    (t, p_household, 'Direct sow', 'sowing',     'plant_out', 0,  'none', null, null, null, 0),
    (t, p_household, 'Thin',       'growing',    'sow',       21, 'none', null, null, null, 1),
    (t, p_household, 'Harvest',    'harvesting', 'harvest',   0,  'none', null, null, null, 2);
end;
$$;

-- ---------------------------------------------------------------------------
-- ensure_garden(): idempotently provision garden defaults for the current
-- household — a "Garden" category, frost-date settings, and the starter
-- templates. Safe to call on every visit to the Garden tab (existing
-- households get seeded on first open). Returns the household id.
-- ---------------------------------------------------------------------------
create or replace function ensure_garden()
returns uuid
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

  -- A "Garden" category so garden tasks carry a colour on Today / All.
  if not exists (select 1 from categories where household_id = hh and name = 'Garden') then
    insert into categories (household_id, name, color, icon, sort_order)
    values (hh, 'Garden', '#22c55e', 'sprout',
            coalesce((select max(sort_order) + 1 from categories where household_id = hh), 0));
  end if;

  -- Frost dates for the inland season (Vuku / Verdal). Last frost is set early
  -- May rather than the outdoor ~June average: a heatable greenhouse can bridge
  -- an incidental night frost, so plant-out / sow anchors can run earlier.
  -- Editable per household in the Garden tab.
  if not exists (select 1 from garden_settings where household_id = hh) then
    insert into garden_settings (household_id, last_frost_date, first_fall_frost_date)
    values (hh,
            make_date(extract(year from now())::int, 5, 5),
            make_date(extract(year from now())::int, 9, 20));
  end if;

  perform seed_garden_templates(hh);
  return hh;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_grow_from_template(): the heart of the feature. Resolves the anchor
-- dates for the chosen season, creates the grow, and spawns one
-- task_definition per template step with computed dates. Recurring care steps
-- become 'fixed' definitions with a generated, self-terminating date list.
-- Returns the new grow id.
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
  hh            uuid;
  tpl           grow_templates%rowtype;
  gs            garden_settings%rowtype;
  cat_garden    uuid;
  v_last_frost  date;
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
  select household_id into hh from household_users where auth_user_id = auth.uid() limit 1;
  if hh is null then
    raise exception 'no household for current user';
  end if;

  select * into tpl from grow_templates where id = p_template and household_id = hh;
  if not found then
    raise exception 'template % not found', p_template;
  end if;

  select * into gs from garden_settings where household_id = hh;
  if not found then
    raise exception 'garden settings missing — call ensure_garden first';
  end if;

  -- Re-base the frost dates onto the requested season year.
  v_last_frost := make_date(p_season_year,
                            extract(month from gs.last_frost_date)::int,
                            extract(day   from gs.last_frost_date)::int);
  v_fall_frost := make_date(p_season_year,
                            extract(month from gs.first_fall_frost_date)::int,
                            extract(day   from gs.first_fall_frost_date)::int);

  v_plant_out  := v_last_frost + tpl.plant_out_offset_days;
  if tpl.direct_sow or tpl.sow_offset_days is null then
    v_sow := v_plant_out;
  else
    v_sow := v_last_frost + tpl.sow_offset_days;
  end if;
  v_harv_start := (case when tpl.direct_sow then v_sow else v_plant_out end) + tpl.days_to_maturity;
  v_harv_end   := v_harv_start + tpl.harvest_window_days;

  today := household_today(hh);
  v_stage := case
    when today < coalesce(v_sow, v_plant_out)      then 'planned'
    when today < v_plant_out                        then 'sowing'
    when today < v_harv_start                       then 'growing'
    when today <= v_harv_end                        then 'harvesting'
    else 'done'
  end;

  v_location := coalesce(p_location, tpl.default_location);

  insert into grows (household_id, crop, variety, location, season_year, template_id, stage,
    last_frost_date, sow_date, plant_out_date, expected_harvest_start, expected_harvest_end,
    days_to_maturity, sort_order)
  values (hh, tpl.crop, p_variety, v_location, p_season_year, tpl.id, v_stage,
    v_last_frost, v_sow, v_plant_out, v_harv_start, v_harv_end, tpl.days_to_maturity,
    coalesce((select max(sort_order) + 1 from grows where household_id = hh and not is_archived), 0))
  returning id into v_grow;

  select id into cat_garden from categories where household_id = hh and name = 'Garden' limit 1;

  for step in
    select * from grow_template_steps where template_id = tpl.id order by sort_order
  loop
    base := case step.anchor
      when 'last_frost' then v_last_frost
      when 'sow'        then v_sow
      when 'plant_out'  then v_plant_out
      when 'harvest'    then v_harv_start
    end;
    step_start := base + step.offset_days;

    if step.recurrence_type = 'fixed'
       and step.interval_count is not null and step.interval_unit is not null then
      -- Bounded recurring care → explicit self-terminating date list.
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
    values (hh, tpl.crop || ' — ' || step.title, cat_garden, 'task', 'group',
      def_recur, def_start, def_rule, v_grow, step.stage);
  end loop;

  return v_grow;
end;
$$;

grant execute on function ensure_garden()                                  to authenticated;
grant execute on function create_grow_from_template(uuid, int, text, text) to authenticated;
