-- Phase 6: more sports and capacity-based pool sessions (README §6, §7.8, §8.6).
-- Exclusive sports (table tennis, snooker, air hockey, turf) reuse the court model unchanged.
-- Capacity sports (pool) sell seats in sessions; a seat is a `bookings` row with session_id and
-- seats, so payments, coupons, wallet, cancellation, QR check-in and notifications all apply.

insert into public.app_settings (key, value) values ('sessions.horizon_days', '14');

alter table public.sports
  add column booking_mode text not null default 'exclusive'
    check (booking_mode in ('exclusive', 'capacity'));

-- ---------------------------------------------------------------------------
-- Session schedule and sessions
-- ---------------------------------------------------------------------------

create table public.session_schedule (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources (id) on delete cascade,
  day_of_week integer not null check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  capacity integer not null check (capacity between 1 and 500),
  audience text not null default 'all' check (audience in ('all', 'kids', 'adults', 'women')),
  lifeguard_name text check (lifeguard_name is null or char_length(btrim(lifeguard_name)) between 2 and 80),
  valid_from date not null default current_date,
  valid_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from)
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources (id) on delete cascade,
  schedule_id uuid references public.session_schedule (id) on delete set null,
  time_range tstzrange not null check (
    not isempty(time_range) and lower_inc(time_range) and not upper_inc(time_range)
  ),
  capacity integer not null check (capacity between 1 and 500),
  audience text not null default 'all' check (audience in ('all', 'kids', 'adults', 'women')),
  -- README §7.8: lifeguard on duty; seats cannot be sold without one.
  lifeguard_name text check (lifeguard_name is null or char_length(btrim(lifeguard_name)) between 2 and 80),
  is_cancelled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sessions_no_overlap exclude using gist (resource_id with =, time_range with &&)
    where (not is_cancelled)
);

create index sessions_resource_time_idx on public.sessions using gist (resource_id, time_range);

alter table public.bookings
  add column session_id uuid references public.sessions (id) on delete restrict,
  add column seats integer not null default 1 check (seats between 1 and 20),
  add column declaration_at timestamptz,
  add constraint bookings_seats_only_for_sessions check (session_id is not null or seats = 1);

create index bookings_session_idx on public.bookings (session_id) where session_id is not null;

-- Seats in one session share the time range, so they are exempt from the court overlap guard;
-- capacity is enforced by bookings_check_capacity instead.
alter table public.bookings drop constraint bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (resource_id with =, time_range with &&)
  where (status in ('held', 'confirmed', 'checked_in', 'completed') and session_id is null);

-- README §8.6: sum(seats) <= capacity, serialised by a row lock on the session.
-- Over-capacity raises 23P01 so existing handlers treat it like a taken slot.
create or replace function private.bookings_check_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.sessions;
  used integer;
begin
  if new.session_id is null then
    if tg_op = 'INSERT' and exists (
      select 1 from public.resources r join public.sports sp on sp.id = r.sport_id
      where r.id = new.resource_id and sp.booking_mode = 'capacity'
    ) then
      perform public.app_error('use_sessions');
    end if;
    return new;
  end if;
  if new.status not in ('held', 'confirmed', 'checked_in', 'completed') then
    return new;
  end if;

  select * into s from public.sessions where id = new.session_id for update;
  if not found or s.is_cancelled then
    perform public.app_error('session_unavailable');
  end if;
  new.resource_id := s.resource_id;
  new.time_range := s.time_range;
  select coalesce(sum(b.seats), 0) into used
  from public.bookings b
  where b.session_id = s.id and b.id <> new.id
    and (b.status in ('confirmed', 'checked_in', 'completed')
         or (b.status = 'held' and b.hold_expires_at > now()));
  if used + new.seats > s.capacity then
    raise exception 'session is full' using errcode = '23P01';
  end if;
  return new;
end;
$$;

create trigger bookings_check_capacity
  before insert or update of status, seats, session_id on public.bookings
  for each row execute function private.bookings_check_capacity();

-- Sessions for the next N days from each schedule; existing or clashing sessions are skipped.
create or replace function private.generate_sessions_for(_schedule_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  ss public.session_schedule;
  tz text;
  today date;
  horizon date;
  d date;
  made integer := 0;
begin
  select * into ss from public.session_schedule where id = _schedule_id;
  if not found then
    return 0;
  end if;
  tz := public.resource_timezone(ss.resource_id);
  today := (now() at time zone tz)::date;
  horizon := today + public.setting_int('sessions.horizon_days');
  for d in
    select g::date from generate_series(
      greatest(today, ss.valid_from), least(horizon, coalesce(ss.valid_to, horizon)), interval '1 day') g
    where extract(dow from g) = ss.day_of_week
  loop
    continue when (d + ss.start_time) at time zone tz <= now();
    continue when exists (
      select 1 from public.sessions x
      where x.schedule_id = ss.id and lower(x.time_range) = (d + ss.start_time) at time zone tz);
    begin
      insert into public.sessions (resource_id, schedule_id, time_range, capacity, audience, lifeguard_name)
      values (ss.resource_id, ss.id,
              tstzrange((d + ss.start_time) at time zone tz, (d + ss.end_time) at time zone tz),
              ss.capacity, ss.audience, ss.lifeguard_name);
      made := made + 1;
    exception when exclusion_violation then
      null;
    end;
  end loop;
  return made;
end;
$$;

-- Future sessions without any active seat are replaced when a schedule changes or is removed.
create or replace function private.session_schedule_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.sessions s
  where s.schedule_id = coalesce(new.id, old.id)
    and lower(s.time_range) > now()
    and not exists (select 1 from public.bookings b where b.session_id = s.id);
  if tg_op <> 'DELETE' then
    perform private.generate_sessions_for(new.id);
  end if;
  return null;
end;
$$;

create trigger session_schedule_sync after insert or update or delete on public.session_schedule
  for each row execute function private.session_schedule_sync();

create or replace function public.extend_sessions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  total integer := 0;
  ss record;
begin
  for ss in select id from public.session_schedule loop
    total := total + private.generate_sessions_for(ss.id);
  end loop;
  return total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer RPCs
-- ---------------------------------------------------------------------------

create or replace function public.get_session_availability(_sport_id uuid, _date date)
returns table (
  session_id uuid,
  resource_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  capacity integer,
  seats_left integer,
  audience text,
  price_paise integer,
  bookable boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  tz text;
  window_days integer;
begin
  select v.timezone into tz
  from public.sports s join public.venues v on v.id = s.venue_id
  where s.id = _sport_id and s.is_active and s.booking_mode = 'capacity';
  if not found then
    return;
  end if;
  window_days := public.setting_int(
    case when public.is_member(auth.uid())
      then 'booking.window_days.member' else 'booking.window_days.non_member' end);

  return query
  select x.id, x.resource_id, lower(x.time_range), upper(x.time_range), x.capacity,
         greatest(x.capacity - coalesce(used.seats, 0), 0)::integer,
         x.audience, pr.price_paise,
         (x.capacity - coalesce(used.seats, 0) > 0
           and lower(x.time_range) > now()
           and _date <= (now() at time zone tz)::date + window_days
           and pr.price_paise is not null
           and x.lifeguard_name is not null) as bookable
  from public.sessions x
  join public.resources r on r.id = x.resource_id and r.sport_id = _sport_id and r.is_active
  left join lateral (
    select sum(b.seats)::integer as seats from public.bookings b
    where b.session_id = x.id
      and (b.status in ('confirmed', 'checked_in', 'completed')
           or (b.status = 'held' and b.hold_expires_at > now()))
  ) used on true
  left join lateral public.resolve_price(x.resource_id, lower(x.time_range), upper(x.time_range)) pr on true
  where not x.is_cancelled
    and (lower(x.time_range) at time zone tz)::date = _date
  order by lower(x.time_range), r.sort_order;
end;
$$;

-- Hold seats in a session; checkout, payment and cancellation then work as for court bookings.
-- Price is per seat (pricing_rules for the session window) times seats.
create or replace function public.hold_session_seats(_session_id uuid, _seats integer, _declaration boolean)
returns table (booking_id uuid, price_paise integer, hold_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  s public.sessions;
  tz text;
  seat_price integer;
  expires timestamptz;
  new_id uuid;
begin
  if uid is null then
    perform public.app_error('forbidden');
  end if;
  if exists (select 1 from public.profiles p where p.id = uid and p.status <> 'active') then
    perform public.app_error('account_restricted');
  end if;
  if not coalesce(_declaration, false) then
    perform public.app_error('declaration_required');
  end if;
  if _seats is null or _seats not between 1 and 20 then
    perform public.app_error('invalid_input');
  end if;
  select * into s from public.sessions where id = _session_id and not is_cancelled;
  if not found then
    perform public.app_error('session_unavailable');
  end if;
  if s.lifeguard_name is null then
    perform public.app_error('lifeguard_required');
  end if;
  if lower(s.time_range) <= now() then
    perform public.app_error('in_past');
  end if;
  tz := public.resource_timezone(s.resource_id);
  if (lower(s.time_range) at time zone tz)::date > (now() at time zone tz)::date + public.setting_int(
    case when public.is_member(uid) then 'booking.window_days.member' else 'booking.window_days.non_member' end
  ) then
    perform public.app_error('window_closed');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('user:' || uid::text, 0));
  if (
    select count(*) from public.bookings b
    where b.user_id = uid and b.status = 'held' and b.hold_expires_at > now()
  ) >= public.setting_int('booking.max_active_holds') then
    perform public.app_error('too_many_holds');
  end if;

  select rp.price_paise into seat_price
  from public.resolve_price(s.resource_id, lower(s.time_range), upper(s.time_range)) rp;
  if seat_price is null then
    perform public.app_error('no_price');
  end if;

  expires := now() + make_interval(mins => public.setting_int('booking.hold_minutes'));
  begin
    insert into public.bookings (user_id, resource_id, time_range, status, hold_expires_at,
      price_paise, list_price_paise, booking_type, created_by, session_id, seats, declaration_at)
    values (uid, s.resource_id, s.time_range, 'held', expires, seat_price * _seats,
      seat_price * _seats, 'online', uid, s.id, _seats, now())
    returning id into new_id;
  exception when exclusion_violation then
    perform public.app_error('session_full');
  end;
  return query select new_id, seat_price * _seats, expires;
end;
$$;

-- Admin: cancel a session and refund every seat to the wallet (admin override of the 4h rule).
create or replace function public.cancel_session(_session_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  refunded integer := 0;
begin
  if not public.has_role(auth.uid(), 'admin') then
    perform public.app_error('forbidden');
  end if;
  update public.sessions set is_cancelled = true where id = _session_id and not is_cancelled;
  if not found then
    perform public.app_error('session_unavailable');
  end if;
  for b in
    select id from public.bookings where session_id = _session_id and status in ('held', 'confirmed')
  loop
    refunded := refunded + public.cancel_booking(b.id, 'session_cancelled', true);
  end loop;
  return refunded;
end;
$$;

-- ---------------------------------------------------------------------------
-- Timestamps, audit, schedules, privileges
-- ---------------------------------------------------------------------------

create trigger session_schedule_set_updated_at before update on public.session_schedule
  for each row execute function public.set_updated_at();
create trigger sessions_set_updated_at before update on public.sessions
  for each row execute function public.set_updated_at();
create trigger session_schedule_audit after insert or update or delete on public.session_schedule
  for each row execute function public.audit_row_change();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('extend-sessions', '20 0 * * *', 'select public.extend_sessions()');
  end if;
end;
$$;

alter table public.session_schedule enable row level security;
alter table public.sessions enable row level security;

grant select on public.session_schedule, public.sessions to anon, authenticated;
grant insert, update, delete on public.session_schedule to authenticated;
grant update (lifeguard_name, capacity) on public.sessions to authenticated;

create policy "session_schedule: public read" on public.session_schedule for select
  to anon, authenticated using (true);
create policy "session_schedule: admin inserts" on public.session_schedule for insert
  to authenticated with check (public.has_role((select auth.uid()), 'admin'));
create policy "session_schedule: admin updates" on public.session_schedule for update
  to authenticated using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));
create policy "session_schedule: admin deletes" on public.session_schedule for delete
  to authenticated using (public.has_role((select auth.uid()), 'admin'));

create policy "sessions: public read" on public.sessions for select to anon, authenticated
  using (true);
create policy "sessions: admin updates" on public.sessions for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

revoke all on all functions in schema private from public, anon;
revoke execute on all functions in schema public from public;

grant execute on function public.get_session_availability(uuid, date) to anon, authenticated;
grant execute on function
  public.hold_session_seats(uuid, integer, boolean),
  public.cancel_session(uuid)
  to authenticated;
grant execute on function public.extend_sessions() to service_role;
