-- Phase 1: venue catalogue, operating hours, pricing rules, resource blocks, app settings, audit log.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  timezone text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sports (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete restrict,
  slug text not null check (slug ~ '^[a-z][a-z0-9_]{1,39}$'),
  name_en text not null check (char_length(btrim(name_en)) between 2 and 60),
  name_hi text not null check (char_length(btrim(name_hi)) between 1 and 60),
  slot_minutes integer not null default 60
    check (slot_minutes between 15 and 240 and 1440 % slot_minutes = 0),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (venue_id, slug)
);

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  sport_id uuid not null references public.sports (id) on delete restrict,
  name_en text not null check (char_length(btrim(name_en)) between 1 and 60),
  name_hi text not null check (char_length(btrim(name_hi)) between 1 and 60),
  capacity integer not null default 1 check (capacity between 1 and 500),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sport_id, name_en)
);

create index resources_sport_idx on public.resources (sport_id);

-- day_of_week follows extract(dow): 0 = Sunday ... 6 = Saturday.
create table public.operating_hours (
  id uuid primary key default gen_random_uuid(),
  sport_id uuid not null references public.sports (id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  open_time time not null,
  close_time time not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (close_time > open_time),
  unique (sport_id, day_of_week)
);

-- sport_id null = venue-wide default; resource_id set = rule for one court.
create table public.pricing_rules (
  id uuid primary key default gen_random_uuid(),
  sport_id uuid references public.sports (id) on delete cascade,
  resource_id uuid references public.resources (id) on delete cascade,
  day_of_week smallint check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null,
  daypart text not null check (daypart in ('peak', 'offpeak')),
  price_paise integer not null check (price_paise >= 0),
  valid_from date,
  valid_to date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time),
  check (valid_to is null or valid_from is null or valid_to >= valid_from),
  check (resource_id is null or sport_id is not null)
);

create index pricing_rules_sport_idx on public.pricing_rules (sport_id);
create index pricing_rules_resource_idx on public.pricing_rules (resource_id);

create table public.resource_blocks (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources (id) on delete cascade,
  time_range tstzrange not null check (
    not isempty(time_range)
    and lower(time_range) is not null
    and upper(time_range) is not null
    and lower_inc(time_range)
    and not upper_inc(time_range)
  ),
  reason text check (reason is null or char_length(reason) <= 200),
  source text not null default 'maintenance'
    check (source in ('maintenance', 'batch', 'event', 'holiday')),
  source_ref uuid,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resource_blocks_no_overlap
    exclude using gist (resource_id with =, time_range with &&)
);

create table public.app_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]*$'),
  value jsonb not null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (action in ('insert', 'update', 'delete')),
  entity text not null,
  entity_id text,
  diff jsonb,
  at timestamptz not null default now()
);

create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_at_idx on public.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------

create or replace function public.pricing_rule_check_resource_sport()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.resource_id is not null and not exists (
    select 1 from public.resources r where r.id = new.resource_id and r.sport_id = new.sport_id
  ) then
    raise exception 'resource % does not belong to sport %', new.resource_id, new.sport_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pricing_rules_check_resource_sport
  before insert or update on public.pricing_rules
  for each row execute function public.pricing_rule_check_resource_sport();

-- Settings keep their JSON type; numeric settings must be non-negative integers.
create or replace function public.app_settings_check_value()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and jsonb_typeof(new.value) <> jsonb_typeof(old.value) then
    raise exception 'setting % must stay of type %', new.key, jsonb_typeof(old.value)
      using errcode = '23514';
  end if;
  if jsonb_typeof(new.value) = 'number'
     and ((new.value)::numeric < 0 or (new.value)::numeric <> trunc((new.value)::numeric)) then
    raise exception 'setting % must be a non-negative integer', new.key using errcode = '23514';
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

create trigger app_settings_check_value
  before insert or update on public.app_settings
  for each row execute function public.app_settings_check_value();

create trigger venues_set_updated_at before update on public.venues
  for each row execute function public.set_updated_at();
create trigger sports_set_updated_at before update on public.sports
  for each row execute function public.set_updated_at();
create trigger resources_set_updated_at before update on public.resources
  for each row execute function public.set_updated_at();
create trigger operating_hours_set_updated_at before update on public.operating_hours
  for each row execute function public.set_updated_at();
create trigger pricing_rules_set_updated_at before update on public.pricing_rules
  for each row execute function public.set_updated_at();
create trigger resource_blocks_set_updated_at before update on public.resource_blocks
  for each row execute function public.set_updated_at();
create trigger app_settings_set_updated_at before update on public.app_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Audit log (README Â§13: admin actions written to audit_log)
-- ---------------------------------------------------------------------------

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  new_row jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  row_ref jsonb := coalesce(new_row, old_row);
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, diff)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(row_ref ->> 'id', row_ref ->> 'key'),
    jsonb_strip_nulls(jsonb_build_object('old', old_row, 'new', new_row))
  );
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'venues', 'sports', 'resources', 'operating_hours', 'pricing_rules', 'resource_blocks', 'app_settings'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I
         for each row execute function public.audit_row_change()',
      t || '_audit', t
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Price resolution (mirrors resolvePrice in packages/shared/src/pricing.ts)
-- Most specific wins: resource > sport > venue default; then day-of-week; then narrowest window.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_price(
  _resource_id uuid,
  _starts_at timestamptz,
  _ends_at timestamptz
)
returns table (price_paise integer, daypart text, rule_id uuid)
language sql
stable
set search_path = ''
as $$
  with ctx as (
    select
      r.id as resource_id,
      r.sport_id,
      (_starts_at at time zone v.timezone) as local_start,
      (_ends_at at time zone v.timezone) as local_end
    from public.resources r
    join public.sports s on s.id = r.sport_id
    join public.venues v on v.id = s.venue_id
    where r.id = _resource_id and _ends_at > _starts_at
  ),
  window_ctx as (
    select
      ctx.*,
      ctx.local_start::date as local_date,
      extract(dow from ctx.local_start)::smallint as dow,
      ctx.local_start::time as start_t,
      -- A slot ending exactly at midnight ends at 24:00 of the same day.
      case
        when ctx.local_end = date_trunc('day', ctx.local_start) + interval '1 day' then time '24:00'
        when ctx.local_end::date = ctx.local_start::date then ctx.local_end::time
      end as end_t
    from ctx
  )
  select pr.price_paise, pr.daypart, pr.id
  from window_ctx w
  join public.pricing_rules pr
    on pr.is_active
   and (pr.resource_id is null or pr.resource_id = w.resource_id)
   and (pr.sport_id is null or pr.sport_id = w.sport_id)
   and (pr.day_of_week is null or pr.day_of_week = w.dow)
   and (pr.valid_from is null or w.local_date >= pr.valid_from)
   and (pr.valid_to is null or w.local_date <= pr.valid_to)
   and w.end_t is not null
   and w.start_t >= pr.start_time
   and w.end_t <= pr.end_time
  order by
    (pr.resource_id is not null) desc,
    (pr.sport_id is not null) desc,
    (pr.day_of_week is not null) desc,
    (pr.end_time - pr.start_time) asc,
    pr.valid_from desc nulls last,
    pr.id
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------

alter table public.venues enable row level security;
alter table public.sports enable row level security;
alter table public.resources enable row level security;
alter table public.operating_hours enable row level security;
alter table public.pricing_rules enable row level security;
alter table public.resource_blocks enable row level security;
alter table public.app_settings enable row level security;
alter table public.audit_log enable row level security;

-- Public catalogue is readable by everyone; only admins write.
grant select on public.venues, public.sports, public.resources, public.operating_hours,
  public.pricing_rules, public.app_settings to anon, authenticated;
grant insert, update, delete on public.sports, public.resources, public.operating_hours,
  public.pricing_rules, public.resource_blocks to authenticated;
grant update (name, timezone) on public.venues to authenticated;
grant update (value) on public.app_settings to authenticated;
grant select on public.resource_blocks, public.audit_log to authenticated;

revoke all on function public.pricing_rule_check_resource_sport() from public, anon, authenticated;
revoke all on function public.app_settings_check_value() from public, anon, authenticated;
revoke all on function public.audit_row_change() from public, anon, authenticated;
grant execute on function public.resolve_price(uuid, timestamptz, timestamptz)
  to anon, authenticated, service_role;

create policy "venues: public read" on public.venues for select to anon, authenticated
  using (true);
create policy "venues: admin update" on public.venues for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

-- Inactive sports/courts/rules are hidden from customers but visible to admins.
create policy "sports: public read active" on public.sports for select to anon
  using (is_active);
create policy "sports: read" on public.sports for select to authenticated
  using (is_active or public.has_role((select auth.uid()), 'admin'));
create policy "sports: admin write" on public.sports for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "resources: public read active" on public.resources for select to anon
  using (is_active);
create policy "resources: read" on public.resources for select to authenticated
  using (is_active or public.has_role((select auth.uid()), 'admin'));
create policy "resources: admin write" on public.resources for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "operating_hours: public read" on public.operating_hours for select
  to anon, authenticated using (true);
create policy "operating_hours: admin write" on public.operating_hours for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "pricing_rules: public read active" on public.pricing_rules for select to anon
  using (is_active);
create policy "pricing_rules: read" on public.pricing_rules for select to authenticated
  using (is_active or public.has_role((select auth.uid()), 'admin'));
create policy "pricing_rules: admin write" on public.pricing_rules for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

-- Block reasons are internal; customers see blocked slots via the availability RPC (Phase 2).
create policy "resource_blocks: staff read" on public.resource_blocks for select to authenticated
  using (
    public.has_role((select auth.uid()), 'admin') or public.has_role((select auth.uid()), 'staff')
  );
create policy "resource_blocks: admin write" on public.resource_blocks for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "app_settings: public read" on public.app_settings for select
  to anon, authenticated using (true);
create policy "app_settings: admin update" on public.app_settings for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "audit_log: admin read" on public.audit_log for select to authenticated
  using (public.has_role((select auth.uid()), 'admin'));

-- ---------------------------------------------------------------------------
-- Production defaults (README Â§7.2, Â§7.4). Venue/sports/courts/prices are configured by the admin.
-- ---------------------------------------------------------------------------

insert into public.venues (id, name) values
  ('00000000-0000-4000-8000-0000000000a1', 'Sports Arena');

insert into public.app_settings (key, value) values
  ('booking.window_days.non_member', '2'),
  ('booking.window_days.member', '7'),
  ('booking.max_hours_per_day.non_member', '2'),
  ('booking.max_hours_per_day.member', '3'),
  ('booking.hold_minutes', '5'),
  ('cancellation.free_before_hours', '4'),
  ('no_show.grace_minutes', '15'),
  ('no_show.restrict_threshold', '3'),
  ('no_show.window_days', '30'),
  ('pricing.price_includes_tax', 'false');
