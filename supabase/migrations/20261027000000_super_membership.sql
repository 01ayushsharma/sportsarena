-- Super membership (README §7.3). A plan's `sports` lists the sports it covers; null = every
-- sport (a "Super" plan). Capacity sports (pool sessions) are priced per seat and never covered.

alter table public.membership_plans
  add constraint membership_plans_sports_not_empty check (sports is null or cardinality(sports) > 0);

-- The starting plans were priced for badminton courts. seed.sql does the same for fresh databases.
update public.membership_plans
set sports = array(select id from public.sports where slug = 'badminton')
where code in ('monthly', 'quarterly', 'half_yearly', 'yearly')
  and sports is null
  and exists (select 1 from public.sports where slug = 'badminton');

-- Placeholder Super plan: inactive until more sports open; admin sets the real price and sports.
insert into public.membership_plans
  (code, name_en, name_hi, duration_days, price_paise, benefit_type, benefit_config,
   max_freeze_days, allows_recurring, is_active, sort_order)
values
  ('super_monthly', 'Super Monthly', 'सुपर मासिक', 30, 350000, 'included_hours',
   '{"hours": 10, "overage_price_paise": 27000}', 7, false, false, 10)
on conflict (code) do nothing;

-- Same as the Phase 4 definition, except the included-hours overage is an hourly rate scaled to
-- the sport's slot length (a 30-minute table tennis slot costs half the hourly overage).
create or replace function private.price_booking(
  _user_id uuid,
  _resource_id uuid,
  _starts_at timestamptz,
  _ends_at timestamptz
)
returns table (
  price_paise integer,
  list_price_paise integer,
  membership_id uuid,
  covered_minutes integer
)
language plpgsql
stable
set search_path = ''
as $$
declare
  r record;
  m public.memberships;
  p public.membership_plans;
  list_total integer;
  total integer := 0;
  covered integer := 0;
  remaining integer := 0;
  step interval;
  slot_start timestamptz;
  rp record;
begin
  list_total := public.booking_slot_price(_resource_id, _starts_at, _ends_at);
  select s.id as sport_id, s.slot_minutes, v.timezone into r
  from public.resources res
  join public.sports s on s.id = res.sport_id
  join public.venues v on v.id = s.venue_id
  where res.id = _resource_id;

  if _user_id is not null then
    m := private.membership_on(_user_id, (_starts_at at time zone r.timezone)::date);
  end if;
  if m.id is not null then
    select * into p from public.membership_plans where id = m.plan_id;
  end if;
  if m.id is null or (p.sports is not null and not (r.sport_id = any (p.sports))) then
    return query select list_total, list_total, null::uuid, 0;
    return;
  end if;

  if p.benefit_type = 'included_hours' then
    remaining := private.json_int(p.benefit_config, 'hours') * 60 - private.included_minutes_used(m.id);
  end if;

  step := make_interval(mins => r.slot_minutes);
  slot_start := _starts_at;
  while slot_start < _ends_at loop
    select x.price_paise, x.daypart into rp
    from public.resolve_price(_resource_id, slot_start, slot_start + step) x;
    total := total + case p.benefit_type
      when 'percent_discount' then
        rp.price_paise * (100 - private.json_int(p.benefit_config, 'percent')) / 100
      when 'unlimited_offpeak' then
        case when rp.daypart = 'peak'
          then rp.price_paise * (100 - private.json_int(p.benefit_config, 'peak_percent')) / 100
          else 0 end
      when 'included_hours' then
        case when remaining >= r.slot_minutes then 0
          else least(
            private.json_int(p.benefit_config, 'overage_price_paise') * r.slot_minutes / 60,
            rp.price_paise) end
    end;
    if p.benefit_type = 'included_hours' and remaining >= r.slot_minutes then
      remaining := remaining - r.slot_minutes;
      covered := covered + r.slot_minutes;
    end if;
    slot_start := slot_start + step;
  end loop;

  return query select total, list_total, m.id, covered;
end;
$$;
