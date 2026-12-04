-- Phase 2: bookings, payments, wallet, coupons, cash sessions, availability and booking RPCs.
-- All sensitive writes go through SECURITY DEFINER functions; clients get read-only table access.

insert into public.app_settings (key, value) values ('booking.max_active_holds', '2');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Raises a stable, client-mappable error code (see ERROR_CODES in packages/shared).
create or replace function public.app_error(_code text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = _code;
end;
$$;

create or replace function public.setting_int(_key text)
returns integer
language sql
stable
set search_path = ''
as $$
  select (value #>> '{}')::integer from public.app_settings where key = _key
$$;

create or replace function public.resource_timezone(_resource_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select v.timezone
  from public.resources r
  join public.sports s on s.id = r.sport_id
  join public.venues v on v.id = s.venue_id
  where r.id = _resource_id
$$;

-- Replaced in Phase 4 (memberships).
create or replace function public.is_member(_user_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select false
$$;

-- 6-digit manual check-in code (README §9).
create or replace function public.generate_checkin_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000))::text, 6, '0')
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  type text not null check (type in ('percent', 'flat')),
  value integer not null check (value > 0),
  max_discount_paise integer check (max_discount_paise is null or max_discount_paise > 0),
  min_amount_paise integer not null default 0 check (min_amount_paise >= 0),
  valid_from timestamptz,
  valid_to timestamptz,
  usage_limit_total integer check (usage_limit_total is null or usage_limit_total > 0),
  usage_limit_per_user integer default 1 check (usage_limit_per_user is null or usage_limit_per_user > 0),
  audience text not null default 'all' check (audience in ('new', 'member', 'all')),
  sports uuid[],
  stackable boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (type <> 'percent' or value <= 100),
  check (valid_to is null or valid_from is null or valid_to > valid_from)
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  customer_name text check (customer_name is null or char_length(btrim(customer_name)) between 1 and 80),
  customer_phone text check (customer_phone is null or customer_phone ~ '^\+[1-9][0-9]{7,14}$'),
  resource_id uuid not null references public.resources (id) on delete restrict,
  time_range tstzrange not null check (
    not isempty(time_range)
    and lower(time_range) is not null
    and upper(time_range) is not null
    and lower_inc(time_range)
    and not upper_inc(time_range)
  ),
  status text not null default 'held' check (
    status in ('held', 'confirmed', 'checked_in', 'completed', 'expired', 'cancelled', 'no_show')
  ),
  hold_expires_at timestamptz,
  price_paise integer not null check (price_paise >= 0),
  discount_paise integer not null default 0,
  final_paise integer generated always as (price_paise - discount_paise) stored,
  coupon_id uuid references public.coupons (id) on delete restrict,
  membership_id uuid,
  booking_type text not null default 'online'
    check (booking_type in ('online', 'walk_in', 'recurring', 'batch')),
  created_by uuid references public.profiles (id) on delete set null,
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 200),
  qr_secret text check (qr_secret is null or qr_secret ~ '^\d{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (discount_paise between 0 and price_paise),
  check (user_id is not null or booking_type = 'walk_in'),
  check (status <> 'held' or hold_expires_at is not null),
  -- THE double-booking guard (README §8.2).
  constraint bookings_no_overlap exclude using gist (resource_id with =, time_range with &&)
    where (status in ('held', 'confirmed', 'checked_in', 'completed'))
);

create index bookings_user_idx on public.bookings (user_id);
create index bookings_resource_idx on public.bookings (resource_id);
create index bookings_held_idx on public.bookings (hold_expires_at) where status = 'held';

create table public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.coupons (id) on delete restrict,
  user_id uuid references public.profiles (id) on delete set null,
  phone text,
  booking_id uuid not null unique references public.bookings (id) on delete restrict,
  discount_paise integer not null check (discount_paise >= 0),
  created_at timestamptz not null default now(),
  unique (coupon_id, user_id, booking_id)
);

create index coupon_redemptions_coupon_idx on public.coupon_redemptions (coupon_id);

create table public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  opened_by uuid not null references public.profiles (id) on delete restrict,
  opened_at timestamptz not null default now(),
  opening_float_paise integer not null check (opening_float_paise >= 0),
  closed_at timestamptz,
  counted_cash_paise integer check (counted_cash_paise is null or counted_cash_paise >= 0),
  expected_cash_paise integer,
  variance_paise integer,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((closed_at is null) = (counted_cash_paise is null))
);

create unique index cash_sessions_one_open_per_staff on public.cash_sessions (opened_by)
  where closed_at is null;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.bookings (id) on delete restrict,
  membership_id uuid,
  enrolment_id uuid,
  user_id uuid references public.profiles (id) on delete set null,
  amount_paise integer not null check (amount_paise > 0),
  method text not null check (method in ('razorpay', 'cash', 'upi_counter', 'wallet')),
  status text not null default 'created'
    check (status in ('created', 'paid', 'failed', 'refunded', 'partial_refund')),
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  idempotency_key text not null unique,
  received_by uuid references public.profiles (id) on delete set null,
  cash_session_id uuid references public.cash_sessions (id) on delete restrict,
  refunded_paise integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (refunded_paise between 0 and amount_paise),
  check (method <> 'cash' or cash_session_id is not null),
  check (method not in ('cash', 'upi_counter') or received_by is not null)
);

create index payments_booking_idx on public.payments (booking_id);
create index payments_cash_session_idx on public.payments (cash_session_id);

create table public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  amount_paise integer not null check (amount_paise <> 0),
  reason text not null check (
    reason in ('refund', 'conflict_refund', 'referral', 'booking_payment', 'admin_adjustment')
  ),
  ref_type text,
  ref_id uuid,
  balance_after integer not null check (balance_after >= 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create index wallet_transactions_user_idx on public.wallet_transactions (user_id, created_at);

-- Customers subscribe to this (no PII) and refetch availability when a day changes.
create table public.slot_events (
  resource_id uuid not null references public.resources (id) on delete cascade,
  day date not null,
  changed_at timestamptz not null default now(),
  primary key (resource_id, day)
);

create trigger coupons_set_updated_at before update on public.coupons
  for each row execute function public.set_updated_at();
create trigger bookings_set_updated_at before update on public.bookings
  for each row execute function public.set_updated_at();
create trigger cash_sessions_set_updated_at before update on public.cash_sessions
  for each row execute function public.set_updated_at();
create trigger payments_set_updated_at before update on public.payments
  for each row execute function public.set_updated_at();
create trigger coupons_audit after insert or update or delete on public.coupons
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------

create or replace function public.lock_resource(_resource_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('resource:' || _resource_id::text, 0))
$$;

-- Bookings and blocks share one timeline per court; the per-court lock serialises both sides.
create or replace function public.bookings_check_blocks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('held', 'confirmed', 'checked_in', 'completed') then
    perform public.lock_resource(new.resource_id);
    if exists (
      select 1 from public.resource_blocks rb
      where rb.resource_id = new.resource_id and rb.time_range && new.time_range
    ) then
      perform public.app_error('slot_unavailable');
    end if;
  end if;
  return new;
end;
$$;

create trigger bookings_check_blocks
  before insert or update of status, time_range, resource_id on public.bookings
  for each row execute function public.bookings_check_blocks();

create or replace function public.resource_blocks_check_bookings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_resource(new.resource_id);
  update public.bookings b
     set status = 'expired'
   where b.resource_id = new.resource_id
     and b.status = 'held'
     and b.hold_expires_at <= now()
     and b.time_range && new.time_range;
  if exists (
    select 1 from public.bookings b
    where b.resource_id = new.resource_id
      and b.status in ('held', 'confirmed', 'checked_in', 'completed')
      and b.time_range && new.time_range
  ) then
    raise exception 'block overlaps an active booking' using errcode = '23P01';
  end if;
  return new;
end;
$$;

create trigger resource_blocks_check_bookings
  before insert or update of time_range, resource_id on public.resource_blocks
  for each row execute function public.resource_blocks_check_bookings();

create or replace function public.wallet_transactions_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'wallet_transactions is append-only' using errcode = '42501';
end;
$$;

create trigger wallet_transactions_append_only
  before update or delete on public.wallet_transactions
  for each row execute function public.wallet_transactions_append_only();

-- README §7.6: cash cannot be edited once its session is closed.
create or replace function public.payments_guard_closed_cash()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.method = 'cash' and exists (
    select 1 from public.cash_sessions cs
    where cs.id = old.cash_session_id and cs.closed_at is not null
  ) then
    perform public.app_error('cash_session_closed');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger payments_guard_closed_cash
  before update or delete on public.payments
  for each row execute function public.payments_guard_closed_cash();

create or replace function public.touch_slot_days(_resource_id uuid, _range tstzrange)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tz text := public.resource_timezone(_resource_id);
begin
  insert into public.slot_events (resource_id, day, changed_at)
  select _resource_id, d::date, now()
  from generate_series(
    (lower(_range) at time zone tz)::date,
    ((upper(_range) - interval '1 microsecond') at time zone tz)::date,
    interval '1 day'
  ) d
  on conflict (resource_id, day) do update set changed_at = excluded.changed_at;
end;
$$;

create or replace function public.touch_slot_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.touch_slot_days(new.resource_id, new.time_range);
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.time_range is distinct from new.time_range) then
    perform public.touch_slot_days(old.resource_id, old.time_range);
  end if;
  return null;
end;
$$;

create trigger bookings_touch_slot_events after insert or update or delete on public.bookings
  for each row execute function public.touch_slot_events();
create trigger resource_blocks_touch_slot_events after insert or update or delete on public.resource_blocks
  for each row execute function public.touch_slot_events();

-- ---------------------------------------------------------------------------
-- Wallet ledger
-- ---------------------------------------------------------------------------

create or replace function public.wallet_post(
  _user_id uuid,
  _amount_paise integer,
  _reason text,
  _ref_type text default null,
  _ref_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  balance integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('wallet:' || _user_id::text, 0));
  select coalesce(sum(amount_paise), 0) into balance
  from public.wallet_transactions where user_id = _user_id;
  if balance + _amount_paise < 0 then
    perform public.app_error('insufficient_wallet');
  end if;
  insert into public.wallet_transactions (user_id, amount_paise, reason, ref_type, ref_id, balance_after)
  values (_user_id, _amount_paise, _reason, _ref_type, _ref_id, balance + _amount_paise);
  return balance + _amount_paise;
end;
$$;

create or replace function public.wallet_balance(_user_id uuid default auth.uid())
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if _user_id is distinct from auth.uid() and not public.has_role(auth.uid(), 'admin') then
    perform public.app_error('forbidden');
  end if;
  return (select coalesce(sum(amount_paise), 0) from public.wallet_transactions where user_id = _user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Slot validation and pricing
-- ---------------------------------------------------------------------------

-- Validates a booking window against the slot grid and opening hours; returns the summed slot price.
create or replace function public.booking_slot_price(
  _resource_id uuid,
  _starts_at timestamptz,
  _ends_at timestamptz
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  oh record;
  local_start timestamp;
  local_end timestamp;
  step interval;
  slot_start timestamptz;
  slot_price integer;
  total integer := 0;
begin
  select res.id, (res.is_active and s.is_active) as active, s.id as sport_id, s.slot_minutes, v.timezone
    into r
  from public.resources res
  join public.sports s on s.id = res.sport_id
  join public.venues v on v.id = s.venue_id
  where res.id = _resource_id;
  if not found or not r.active or _ends_at <= _starts_at then
    perform public.app_error('invalid_slot');
  end if;

  local_start := _starts_at at time zone r.timezone;
  local_end := _ends_at at time zone r.timezone;
  step := make_interval(mins => r.slot_minutes);

  select * into oh from public.operating_hours
  where sport_id = r.sport_id and day_of_week = extract(dow from local_start);
  if not found
     or local_start::time < oh.open_time
     or local_end > local_start::date + oh.close_time then
    perform public.app_error('outside_hours');
  end if;

  if extract(epoch from (local_start::time - oh.open_time))::bigint % (r.slot_minutes * 60) <> 0
     or extract(epoch from (_ends_at - _starts_at))::bigint % (r.slot_minutes * 60) <> 0 then
    perform public.app_error('invalid_slot');
  end if;

  slot_start := _starts_at;
  while slot_start < _ends_at loop
    slot_price := null;
    select rp.price_paise into slot_price
    from public.resolve_price(_resource_id, slot_start, slot_start + step) rp;
    if slot_price is null then
      perform public.app_error('no_price');
    end if;
    total := total + slot_price;
    slot_start := slot_start + step;
  end loop;
  return total;
end;
$$;

-- Every slot of a sport on a local date, with status and the caller's price (README §8.3).
create or replace function public.get_availability(_sport_id uuid, _date date)
returns table (
  resource_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  status text,
  price_paise integer,
  daypart text,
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
  slot_mins integer;
  oh record;
  step interval;
  window_days integer;
  today date;
begin
  select v.timezone, s.slot_minutes into tz, slot_mins
  from public.sports s join public.venues v on v.id = s.venue_id
  where s.id = _sport_id and s.is_active;
  if not found then
    return;
  end if;

  select * into oh from public.operating_hours
  where sport_id = _sport_id and day_of_week = extract(dow from _date);
  if not found then
    return;
  end if;

  step := make_interval(mins => slot_mins);
  today := (now() at time zone tz)::date;
  window_days := public.setting_int(
    case when auth.uid() is not null and public.is_member(auth.uid())
      then 'booking.window_days.member' else 'booking.window_days.non_member' end
  );

  return query
  with slots as (
    select res.id as rid,
           (g at time zone tz) as s_at,
           ((g + step) at time zone tz) as e_at
    from public.resources res
    cross join generate_series(_date + oh.open_time, _date + oh.close_time - step, step) g
    where res.sport_id = _sport_id and res.is_active
  ),
  states as (
    select sl.rid, sl.s_at, sl.e_at,
      case
        when exists (
          select 1 from public.resource_blocks rb
          where rb.resource_id = sl.rid and rb.time_range && tstzrange(sl.s_at, sl.e_at)
        ) then 'blocked'
        when exists (
          select 1 from public.bookings b
          where b.resource_id = sl.rid
            and b.status in ('confirmed', 'checked_in', 'completed')
            and b.time_range && tstzrange(sl.s_at, sl.e_at)
        ) then 'booked'
        when exists (
          select 1 from public.bookings b
          where b.resource_id = sl.rid
            and b.status = 'held' and b.hold_expires_at > now()
            and b.time_range && tstzrange(sl.s_at, sl.e_at)
        ) then 'held'
        else 'free'
      end as slot_status
    from slots sl
  )
  select st.rid, st.s_at, st.e_at, st.slot_status, pr.price_paise, pr.daypart,
         (st.slot_status = 'free'
           and st.s_at > now()
           and _date <= today + window_days
           and pr.price_paise is not null) as bookable
  from states st
  left join lateral public.resolve_price(st.rid, st.s_at, st.e_at) pr on true
  order by st.rid, st.s_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Holds (README §7.4)
-- ---------------------------------------------------------------------------

create or replace function public.expire_stale_holds()
returns integer
language sql
security definer
set search_path = ''
as $$
  with expired as (
    update public.bookings set status = 'expired'
    where status = 'held' and hold_expires_at <= now()
    returning 1
  )
  select count(*)::integer from expired
$$;

create or replace function public.hold_booking(
  _resource_id uuid,
  _starts_at timestamptz,
  _ends_at timestamptz
)
returns table (booking_id uuid, price_paise integer, hold_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  tz text;
  member boolean;
  local_date date;
  slot_price integer;
  used_minutes integer;
  new_id uuid;
  expires timestamptz;
begin
  if uid is null then
    perform public.app_error('forbidden');
  end if;
  if exists (select 1 from public.profiles p where p.id = uid and p.status <> 'active') then
    perform public.app_error('account_restricted');
  end if;

  slot_price := public.booking_slot_price(_resource_id, _starts_at, _ends_at);
  if _starts_at < now() then
    perform public.app_error('in_past');
  end if;

  tz := public.resource_timezone(_resource_id);
  member := public.is_member(uid);
  local_date := (_starts_at at time zone tz)::date;
  if local_date > (now() at time zone tz)::date + public.setting_int(
    case when member then 'booking.window_days.member' else 'booking.window_days.non_member' end
  ) then
    perform public.app_error('window_closed');
  end if;

  -- Serialise this user's holds so the limits below cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended('user:' || uid::text, 0));

  if (
    select count(*) from public.bookings b
    where b.user_id = uid and b.status = 'held' and b.hold_expires_at > now()
  ) >= public.setting_int('booking.max_active_holds') then
    perform public.app_error('too_many_holds');
  end if;

  select coalesce(sum(extract(epoch from (upper(b.time_range) - lower(b.time_range))) / 60), 0)::integer
    into used_minutes
  from public.bookings b
  where b.user_id = uid
    and (b.status in ('confirmed', 'checked_in', 'completed')
         or (b.status = 'held' and b.hold_expires_at > now()))
    and (lower(b.time_range) at time zone tz)::date = local_date;
  if used_minutes + extract(epoch from (_ends_at - _starts_at)) / 60 > 60 * public.setting_int(
    case when member then 'booking.max_hours_per_day.member' else 'booking.max_hours_per_day.non_member' end
  ) then
    perform public.app_error('daily_limit');
  end if;

  perform public.lock_resource(_resource_id);
  -- A stale hold must not block the slot even if the sweeper has not run yet.
  update public.bookings b set status = 'expired'
  where b.resource_id = _resource_id and b.status = 'held' and b.hold_expires_at <= now()
    and b.time_range && tstzrange(_starts_at, _ends_at);

  expires := now() + make_interval(mins => public.setting_int('booking.hold_minutes'));
  begin
    insert into public.bookings
      (user_id, resource_id, time_range, status, hold_expires_at, price_paise, booking_type, created_by)
    values
      (uid, _resource_id, tstzrange(_starts_at, _ends_at), 'held', expires, slot_price, 'online', uid)
    returning id into new_id;
  exception when exclusion_violation then
    perform public.app_error('slot_unavailable');
  end;

  return query select new_id, slot_price, expires;
end;
$$;

-- ---------------------------------------------------------------------------
-- Coupons (README §7.5)
-- ---------------------------------------------------------------------------

create or replace function public.coupon_discount(_coupon_id uuid, _user_id uuid, _booking_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.coupons;
  b public.bookings;
  sport uuid;
  user_phone text;
  used_by_user integer;
  used_total integer;
begin
  select * into c from public.coupons where id = _coupon_id;
  select * into b from public.bookings where id = _booking_id;
  select r.sport_id into sport from public.resources r where r.id = b.resource_id;
  select p.phone into user_phone from public.profiles p where p.id = _user_id;

  if not c.is_active then
    perform public.app_error('coupon_invalid');
  end if;
  if (c.valid_from is not null and now() < c.valid_from) or (c.valid_to is not null and now() >= c.valid_to) then
    perform public.app_error('coupon_expired');
  end if;
  if (c.sports is not null and not (sport = any (c.sports)))
     or (c.audience = 'member' and not public.is_member(_user_id))
     or (c.audience = 'new' and exists (
       select 1 from public.bookings x
       where x.user_id = _user_id and x.id <> b.id
         and x.status in ('confirmed', 'checked_in', 'completed', 'no_show')
     )) then
    perform public.app_error('coupon_not_eligible');
  end if;
  if b.price_paise < c.min_amount_paise then
    perform public.app_error('coupon_min_amount');
  end if;

  -- Redemptions plus other live holds carrying the coupon; one per user and per phone number.
  select count(*) into used_by_user from (
    select 1 from public.coupon_redemptions cr
    where cr.coupon_id = c.id and (cr.user_id = _user_id or (user_phone is not null and cr.phone = user_phone))
    union all
    select 1 from public.bookings x
    where x.coupon_id = c.id and x.user_id = _user_id and x.id <> b.id
      and x.status = 'held' and x.hold_expires_at > now()
  ) used;
  if c.usage_limit_per_user is not null and used_by_user >= c.usage_limit_per_user then
    perform public.app_error('coupon_used');
  end if;

  select count(*) into used_total from (
    select 1 from public.coupon_redemptions cr where cr.coupon_id = c.id
    union all
    select 1 from public.bookings x
    where x.coupon_id = c.id and x.id <> b.id and x.status = 'held' and x.hold_expires_at > now()
  ) used;
  if c.usage_limit_total is not null and used_total >= c.usage_limit_total then
    perform public.app_error('coupon_used');
  end if;

  -- Integer maths only: percent discounts round down to the paisa.
  return case c.type
    when 'percent' then least(b.price_paise * c.value / 100, coalesce(c.max_discount_paise, b.price_paise))
    else least(c.value, b.price_paise)
  end;
end;
$$;

create or replace function public.apply_coupon(_booking_id uuid, _code text)
returns table (price_paise integer, discount_paise integer, final_paise integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  b public.bookings;
  c public.coupons;
  discount integer := 0;
begin
  select * into b from public.bookings where id = _booking_id and user_id = uid for update;
  if not found then
    perform public.app_error('forbidden');
  end if;
  if b.status <> 'held' or b.hold_expires_at <= now() then
    perform public.app_error('hold_expired');
  end if;

  if _code is null or btrim(_code) = '' then
    update public.bookings set coupon_id = null, discount_paise = 0 where id = b.id;
  else
    -- Row lock serialises concurrent attempts to use the same coupon.
    select * into c from public.coupons where code = upper(btrim(_code)) for update;
    if not found then
      perform public.app_error('coupon_invalid');
    end if;
    discount := public.coupon_discount(c.id, uid, b.id);
    update public.bookings set coupon_id = c.id, discount_paise = discount where id = b.id;
  end if;

  return query select b.price_paise, discount, b.price_paise - discount;
end;
$$;

-- ---------------------------------------------------------------------------
-- Confirmation and payments (README §7.6)
-- ---------------------------------------------------------------------------

-- Confirms a paid booking; if the slot was lost meanwhile, the money goes to the wallet instead.
create or replace function public.settle_booking_payment(_booking_id uuid, _amount_paise integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = _booking_id for update;
  if b.status in ('held', 'expired') then
    begin
      update public.bookings
         set status = 'confirmed', hold_expires_at = null, qr_secret = public.generate_checkin_code()
       where id = b.id;
      if b.coupon_id is not null then
        insert into public.coupon_redemptions (coupon_id, user_id, phone, booking_id, discount_paise)
        select b.coupon_id, b.user_id, p.phone, b.id, b.discount_paise
        from public.profiles p where p.id = b.user_id;
      end if;
      return 'confirmed';
    exception when exclusion_violation or raise_exception then
      null;
    end;
  end if;

  if _amount_paise > 0 and b.user_id is not null then
    perform public.wallet_post(b.user_id, _amount_paise, 'conflict_refund', 'booking', b.id);
  end if;
  if b.status = 'held' then
    update public.bookings set status = 'expired' where id = b.id;
  end if;
  return 'refunded_to_wallet';
end;
$$;

create or replace function public.prepare_online_payment(_booking_id uuid)
returns table (payment_id uuid, amount_paise integer, razorpay_order_id text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  b public.bookings;
  p public.payments;
begin
  select * into b from public.bookings where id = _booking_id and user_id = uid for update;
  if not found then
    perform public.app_error('forbidden');
  end if;
  if b.status <> 'held' or b.hold_expires_at <= now() then
    perform public.app_error('hold_expired');
  end if;
  if b.final_paise <= 0 then
    perform public.app_error('invalid_input');
  end if;

  select * into p from public.payments
  where booking_id = b.id and method = 'razorpay' and status = 'created'
  order by created_at desc limit 1;
  if found and p.amount_paise = b.final_paise then
    return query select p.id, p.amount_paise, p.razorpay_order_id;
    return;
  end if;
  if found then
    update public.payments set status = 'failed' where id = p.id;
  end if;

  insert into public.payments (booking_id, user_id, amount_paise, method, status, idempotency_key)
  values (b.id, uid, b.final_paise, 'razorpay', 'created', 'rzp:' || b.id || ':' || gen_random_uuid())
  returning * into p;
  return query select p.id, p.amount_paise, p.razorpay_order_id;
end;
$$;

create or replace function public.attach_razorpay_order(_payment_id uuid, _order_id text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.payments set razorpay_order_id = _order_id
  where id = _payment_id and status = 'created' and razorpay_order_id is null
$$;

-- Called only by the verified Razorpay webhook. Idempotent: replays return 'duplicate'.
create or replace function public.confirm_razorpay_payment(
  _order_id text,
  _payment_id text,
  _amount_paise integer
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.payments;
begin
  select * into p from public.payments where razorpay_order_id = _order_id for update;
  if not found then
    perform public.app_error('payment_mismatch');
  end if;
  if p.status in ('paid', 'refunded', 'partial_refund') then
    return 'duplicate';
  end if;
  if p.amount_paise <> _amount_paise then
    perform public.app_error('payment_mismatch');
  end if;
  update public.payments set status = 'paid', razorpay_payment_id = _payment_id where id = p.id;
  return public.settle_booking_payment(p.booking_id, p.amount_paise);
end;
$$;

create or replace function public.pay_booking_with_wallet(_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  b public.bookings;
begin
  select * into b from public.bookings where id = _booking_id and user_id = uid for update;
  if not found then
    perform public.app_error('forbidden');
  end if;
  if b.status <> 'held' or b.hold_expires_at <= now() then
    perform public.app_error('hold_expired');
  end if;
  if b.final_paise > 0 then
    perform public.wallet_post(uid, -b.final_paise, 'booking_payment', 'booking', b.id);
    insert into public.payments (booking_id, user_id, amount_paise, method, status, idempotency_key)
    values (b.id, uid, b.final_paise, 'wallet', 'paid', 'wallet:' || b.id);
  end if;
  return public.settle_booking_payment(b.id, b.final_paise);
end;
$$;

-- ---------------------------------------------------------------------------
-- Cancellation (README §7.4)
-- ---------------------------------------------------------------------------

create or replace function public.cancel_booking(
  _booking_id uuid,
  _reason text default null,
  _override boolean default false
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  b public.bookings;
  is_staff boolean := public.has_role(auth.uid(), 'staff') or public.has_role(auth.uid(), 'admin');
  is_free boolean;
  paid integer;
  refund integer := 0;
begin
  select * into b from public.bookings where id = _booking_id for update;
  if not found or (b.user_id is distinct from uid and not is_staff) then
    perform public.app_error('forbidden');
  end if;
  if _override and not public.has_role(uid, 'admin') then
    perform public.app_error('forbidden');
  end if;

  if b.status = 'held' then
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancel_reason = _reason
    where id = b.id;
    return 0;
  end if;
  if b.status <> 'confirmed' then
    perform public.app_error('cancel_not_allowed');
  end if;

  is_free := lower(b.time_range) - now()
    >= make_interval(hours => public.setting_int('cancellation.free_before_hours'));
  select coalesce(sum(amount_paise - refunded_paise), 0) into paid
  from public.payments where booking_id = b.id and status = 'paid';
  if (is_free or _override) and b.user_id is not null then
    refund := paid;
  end if;

  update public.bookings set status = 'cancelled', cancelled_at = now(), cancel_reason = _reason
  where id = b.id;
  if refund > 0 then
    perform public.wallet_post(b.user_id, refund, 'refund', 'booking', b.id);
    -- Closed cash sessions are immutable; the wallet ledger records cash refunds instead.
    update public.payments set refunded_paise = amount_paise, status = 'refunded'
    where booking_id = b.id and status = 'paid' and method <> 'cash';
  end if;
  return refund;
end;
$$;

-- ---------------------------------------------------------------------------
-- Counter: walk-ins and cash sessions (README §7.6, §11.2)
-- ---------------------------------------------------------------------------

create or replace function public.open_cash_session(_opening_float_paise integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not (public.has_role(auth.uid(), 'staff') or public.has_role(auth.uid(), 'admin')) then
    perform public.app_error('forbidden');
  end if;
  begin
    insert into public.cash_sessions (opened_by, opening_float_paise)
    values (auth.uid(), _opening_float_paise)
    returning id into new_id;
  exception when unique_violation then
    perform public.app_error('cash_session_open');
  end;
  return new_id;
end;
$$;

create or replace function public.close_cash_session(_counted_cash_paise integer, _note text default null)
returns table (expected_cash_paise integer, counted_cash_paise integer, variance_paise integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  s public.cash_sessions;
  expected integer;
begin
  select * into s from public.cash_sessions
  where opened_by = auth.uid() and closed_at is null
  for update;
  if not found then
    perform public.app_error('no_open_cash_session');
  end if;
  select s.opening_float_paise + coalesce(sum(p.amount_paise), 0) into expected
  from public.payments p
  where p.cash_session_id = s.id and p.method = 'cash' and p.status = 'paid';

  update public.cash_sessions
     set closed_at = now(),
         counted_cash_paise = _counted_cash_paise,
         expected_cash_paise = expected,
         variance_paise = _counted_cash_paise - expected,
         note = _note
   where id = s.id;
  return query select expected, _counted_cash_paise, _counted_cash_paise - expected;
end;
$$;

create or replace function public.create_walk_in_booking(
  _resource_id uuid,
  _starts_at timestamptz,
  _ends_at timestamptz,
  _customer_name text,
  _customer_phone text,
  _method text,
  _idempotency_key text,
  _amount_paise integer default null
)
returns table (booking_id uuid, amount_paise integer, qr_secret text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  existing record;
  slot_price integer;
  amount integer;
  session_id uuid;
  customer uuid;
  new_booking public.bookings;
begin
  if not (public.has_role(uid, 'staff') or public.has_role(uid, 'admin')) then
    perform public.app_error('forbidden');
  end if;

  -- A double-tapped submit returns the first result instead of booking twice.
  select p.booking_id, p.amount_paise, b.qr_secret into existing
  from public.payments p join public.bookings b on b.id = p.booking_id
  where p.idempotency_key = 'walkin:' || _idempotency_key;
  if found then
    return query select existing.booking_id, existing.amount_paise, existing.qr_secret;
    return;
  end if;

  if _method not in ('cash', 'upi_counter') then
    perform public.app_error('invalid_input');
  end if;
  slot_price := public.booking_slot_price(_resource_id, _starts_at, _ends_at);
  if _ends_at <= now() then
    perform public.app_error('in_past');
  end if;
  amount := coalesce(_amount_paise, slot_price);
  if amount < 0 or amount > slot_price then
    perform public.app_error('invalid_input');
  end if;

  if _method = 'cash' and amount > 0 then
    select id into session_id from public.cash_sessions where opened_by = uid and closed_at is null;
    if session_id is null then
      perform public.app_error('no_open_cash_session');
    end if;
  end if;

  select id into customer from public.profiles where phone = _customer_phone;

  perform public.lock_resource(_resource_id);
  update public.bookings b set status = 'expired'
  where b.resource_id = _resource_id and b.status = 'held' and b.hold_expires_at <= now()
    and b.time_range && tstzrange(_starts_at, _ends_at);
  begin
    insert into public.bookings (
      user_id, customer_name, customer_phone, resource_id, time_range, status,
      price_paise, discount_paise, booking_type, created_by, qr_secret
    ) values (
      customer, nullif(btrim(_customer_name), ''), _customer_phone, _resource_id,
      tstzrange(_starts_at, _ends_at), 'confirmed', slot_price, slot_price - amount,
      'walk_in', uid, public.generate_checkin_code()
    ) returning * into new_booking;
  exception when exclusion_violation then
    perform public.app_error('slot_unavailable');
  end;

  if amount > 0 then
    insert into public.payments (
      booking_id, user_id, amount_paise, method, status, idempotency_key, received_by, cash_session_id
    ) values (
      new_booking.id, customer, amount, _method, 'paid', 'walkin:' || _idempotency_key, uid, session_id
    );
  end if;
  return query select new_booking.id, amount, new_booking.qr_secret;
end;
$$;

-- ---------------------------------------------------------------------------
-- Optional infrastructure (present on Supabase, absent in PGlite tests)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.slot_events;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('expire-holds', '* * * * *', 'select public.expire_stale_holds()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------

alter table public.coupons enable row level security;
alter table public.bookings enable row level security;
alter table public.coupon_redemptions enable row level security;
alter table public.cash_sessions enable row level security;
alter table public.payments enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.slot_events enable row level security;

-- Read-only from clients; every write goes through the functions above.
grant select on public.bookings, public.payments, public.wallet_transactions,
  public.coupon_redemptions, public.cash_sessions, public.coupons to authenticated;
grant insert, update on public.coupons to authenticated;
grant select on public.slot_events to anon, authenticated;

create policy "bookings: own or staff" on public.bookings for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_role((select auth.uid()), 'staff')
    or public.has_role((select auth.uid()), 'admin')
  );

create policy "payments: own or staff" on public.payments for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_role((select auth.uid()), 'staff')
    or public.has_role((select auth.uid()), 'admin')
  );

create policy "wallet_transactions: own or admin" on public.wallet_transactions for select
  to authenticated
  using (user_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));

create policy "coupon_redemptions: own or admin" on public.coupon_redemptions for select
  to authenticated
  using (user_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));

create policy "cash_sessions: own or admin" on public.cash_sessions for select to authenticated
  using (opened_by = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));

create policy "coupons: admin" on public.coupons for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "slot_events: public read" on public.slot_events for select to anon, authenticated
  using (true);

-- Per-schema default privileges cannot remove PostgreSQL's global PUBLIC execute grant, so new
-- functions were callable by everyone. Close that globally and for everything created so far;
-- explicit grants to anon/authenticated/service_role (above and below) are unaffected.
alter default privileges revoke execute on functions from public;
revoke execute on all functions in schema public from public;

grant execute on function public.setting_int(text) to anon, authenticated;
grant execute on function public.get_availability(uuid, date) to anon, authenticated;
grant execute on function
  public.hold_booking(uuid, timestamptz, timestamptz),
  public.apply_coupon(uuid, text),
  public.prepare_online_payment(uuid),
  public.pay_booking_with_wallet(uuid),
  public.cancel_booking(uuid, text, boolean),
  public.wallet_balance(uuid),
  public.open_cash_session(integer),
  public.close_cash_session(integer, text),
  public.create_walk_in_booking(uuid, timestamptz, timestamptz, text, text, text, text, integer)
  to authenticated;
grant execute on function
  public.attach_razorpay_order(uuid, text),
  public.confirm_razorpay_payment(text, text, integer),
  public.expire_stale_holds()
  to service_role;

-- ---------------------------------------------------------------------------
-- Production default offer (README §7.5): 10% off the first booking, capped at ₹100.
-- ---------------------------------------------------------------------------

insert into public.coupons (code, type, value, max_discount_paise, audience, usage_limit_per_user)
values ('FIRST10', 'percent', 10, 10000, 'new', 1);
