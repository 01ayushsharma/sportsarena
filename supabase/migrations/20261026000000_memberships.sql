-- Phase 4: membership plans, purchase, member pricing and booking window, freeze, renewal
-- reminders and recurring weekly slots (README §7.2, §7.3).

insert into public.app_settings (key, value) values
  ('membership.max_recurring_slots', '1'),
  ('membership.reminder_days', '[7, 3, 1]');

alter table public.wallet_transactions drop constraint wallet_transactions_reason_check;
alter table public.wallet_transactions add constraint wallet_transactions_reason_check check (
  reason in ('refund', 'conflict_refund', 'referral', 'booking_payment', 'admin_adjustment',
             'membership_payment')
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function private.local_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone (select v.timezone from public.venues v limit 1))::date
$$;

-- Integer from a jsonb key, or null when absent / not a whole number (no unsafe casts).
create or replace function private.json_int(_value jsonb, _key text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(_value -> _key) = 'number' then
    case when (_value ->> _key)::numeric = trunc((_value ->> _key)::numeric)
              and abs((_value ->> _key)::numeric) < 2147483647
      then (_value ->> _key)::integer end
  end
$$;

create or replace function private.valid_benefit(_type text, _config jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(case _type
    when 'percent_discount' then private.json_int(_config, 'percent') between 1 and 100
    when 'included_hours' then private.json_int(_config, 'hours') between 1 and 1000
      and private.json_int(_config, 'overage_price_paise') >= 0
    when 'unlimited_offpeak' then private.json_int(_config, 'peak_percent') between 0 and 100
  end, false)
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.membership_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,30}$'),
  name_en text not null check (char_length(btrim(name_en)) between 1 and 60),
  name_hi text not null check (char_length(btrim(name_hi)) between 1 and 60),
  duration_days integer not null check (duration_days between 1 and 730),
  price_paise integer not null check (price_paise > 0),
  benefit_type text not null
    check (benefit_type in ('percent_discount', 'included_hours', 'unlimited_offpeak')),
  benefit_config jsonb not null default '{}',
  sports uuid[],
  max_freeze_days integer not null default 0 check (max_freeze_days between 0 and 365),
  allows_recurring boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (private.valid_benefit(benefit_type, benefit_config))
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  plan_id uuid not null references public.membership_plans (id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'active', 'expired', 'cancelled')),
  start_date date,
  end_date date,
  price_paise integer not null check (price_paise > 0),
  frozen_days_used integer not null default 0 check (frozen_days_used >= 0),
  freeze_from date,
  freeze_until date,
  paid_payment_id uuid references public.payments (id) on delete set null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status in ('pending', 'cancelled') or (start_date is not null and end_date >= start_date)),
  check ((freeze_from is null) = (freeze_until is null)),
  check (freeze_until is null or freeze_until >= freeze_from),
  -- A renewal bought early starts the day after the current plan ends (README §7.3).
  constraint memberships_no_overlap exclude using gist (
    user_id with =, daterange(start_date, end_date, '[]') with &&
  ) where (status = 'active')
);

create index memberships_user_idx on public.memberships (user_id);
create index memberships_plan_idx on public.memberships (plan_id);

alter table public.payments
  add constraint payments_membership_fk foreign key (membership_id)
  references public.memberships (id) on delete restrict;

alter table public.bookings
  add column list_price_paise integer check (list_price_paise is null or list_price_paise >= 0),
  add column member_covered_minutes integer not null default 0 check (member_covered_minutes >= 0),
  add constraint bookings_membership_fk foreign key (membership_id)
    references public.memberships (id) on delete set null;

create index bookings_membership_idx on public.bookings (membership_id) where membership_id is not null;

create table public.recurring_slots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  membership_id uuid not null references public.memberships (id) on delete cascade,
  resource_id uuid not null references public.resources (id) on delete cascade,
  day_of_week integer not null check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index recurring_slots_user_idx on public.recurring_slots (user_id);

alter table public.notifications
  add column membership_id uuid references public.memberships (id) on delete cascade,
  add column dedupe_key text;

create unique index notifications_dedupe_key_idx on public.notifications (dedupe_key)
  where dedupe_key is not null;

alter table public.notifications drop constraint notifications_template_check;
alter table public.notifications add constraint notifications_template_check check (
  template in ('booking_confirmed', 'booking_reminder', 'booking_cancelled', 'no_show_recorded',
               'membership_purchased', 'membership_expiring')
);

create table public.recurring_occurrences (
  recurring_slot_id uuid not null references public.recurring_slots (id) on delete cascade,
  occurrence_date date not null,
  booking_id uuid references public.bookings (id) on delete set null,
  status text not null check (status in ('booked', 'skipped')),
  reason text check (reason is null or reason in ('unavailable', 'insufficient_wallet', 'no_price')),
  created_at timestamptz not null default now(),
  primary key (recurring_slot_id, occurrence_date)
);

create trigger membership_plans_set_updated_at before update on public.membership_plans
  for each row execute function public.set_updated_at();
create trigger memberships_set_updated_at before update on public.memberships
  for each row execute function public.set_updated_at();
create trigger recurring_slots_set_updated_at before update on public.recurring_slots
  for each row execute function public.set_updated_at();
create trigger membership_plans_audit after insert or update or delete on public.membership_plans
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Membership lookup and member pricing
-- ---------------------------------------------------------------------------

-- The membership that gives benefits on a local date (active, covering the date, not frozen).
create or replace function private.membership_on(_user_id uuid, _day date)
returns public.memberships
language sql
stable
set search_path = ''
as $$
  select m.* from public.memberships m
  where m.user_id = _user_id and m.status = 'active'
    and _day between m.start_date and m.end_date
    and not (m.freeze_from is not null and _day between m.freeze_from and m.freeze_until)
  order by m.start_date
  limit 1
$$;

create or replace function public.is_member(_user_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select _user_id is not null
    and (private.membership_on(_user_id, private.local_today())).id is not null
$$;

create or replace function private.included_minutes_used(_membership_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(member_covered_minutes), 0)::integer
  from public.bookings
  where membership_id = _membership_id
    and (status in ('confirmed', 'checked_in', 'completed', 'no_show')
         or (status = 'held' and hold_expires_at > now()))
$$;

-- Price for a user (README §7.3): validates the window like booking_slot_price, then applies the
-- plan benefit per slot. Integer paise; percentages round down per slot.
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
          else least(private.json_int(p.benefit_config, 'overage_price_paise'), rp.price_paise) end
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

-- Caller-specific grid (member-aware prices). Same signature as Phase 2.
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
  uid uuid := auth.uid();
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
    case when public.is_member(uid)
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
  select st.rid, st.s_at, st.e_at, st.slot_status,
         case when uid is not null and pr.price_paise is not null
           then (select q.price_paise from private.price_booking(uid, st.rid, st.s_at, st.e_at) q)
           else pr.price_paise end,
         pr.daypart,
         (st.slot_status = 'free'
           and st.s_at > now()
           and _date <= today + window_days
           and pr.price_paise is not null) as bookable
  from states st
  left join lateral public.resolve_price(st.rid, st.s_at, st.e_at) pr on true
  order by st.rid, st.s_at;
end;
$$;

-- Phase 2 hold, now priced through the caller's membership (and consuming included hours).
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
  quote record;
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

  perform public.booking_slot_price(_resource_id, _starts_at, _ends_at);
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

  -- Serialise this user's holds so limits and included hours cannot be raced.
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

  select * into quote from private.price_booking(uid, _resource_id, _starts_at, _ends_at);

  perform public.lock_resource(_resource_id);
  update public.bookings b set status = 'expired'
  where b.resource_id = _resource_id and b.status = 'held' and b.hold_expires_at <= now()
    and b.time_range && tstzrange(_starts_at, _ends_at);

  expires := now() + make_interval(mins => public.setting_int('booking.hold_minutes'));
  begin
    insert into public.bookings
      (user_id, resource_id, time_range, status, hold_expires_at, price_paise, list_price_paise,
       membership_id, member_covered_minutes, booking_type, created_by)
    values
      (uid, _resource_id, tstzrange(_starts_at, _ends_at), 'held', expires, quote.price_paise,
       quote.list_price_paise, quote.membership_id, quote.covered_minutes, 'online', uid)
    returning id into new_id;
  exception when exclusion_violation then
    perform public.app_error('slot_unavailable');
  end;

  return query select new_id, quote.price_paise, expires;
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchase and activation
-- ---------------------------------------------------------------------------

create or replace function private.queue_membership_notification(
  _membership_id uuid,
  _template text,
  _dedupe_key text,
  _days_left integer default null
)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications
    (user_id, membership_id, phone, template, locale, payload, dedupe_key)
  select m.user_id, m.id, p.phone, _template, p.locale,
         jsonb_build_object(
           'customer_name', p.full_name,
           'plan_en', pl.name_en,
           'plan_hi', pl.name_hi,
           'start_date', m.start_date,
           'end_date', m.end_date,
           'days_left', _days_left
         ),
         _dedupe_key
  from public.memberships m
  join public.membership_plans pl on pl.id = m.plan_id
  join public.profiles p on p.id = m.user_id
  where m.id = _membership_id and p.phone is not null
  on conflict (dedupe_key) where dedupe_key is not null do nothing
$$;

-- Starts today, or the day after the user's last active plan ends (no proration in v1).
create or replace function private.activate_membership(_membership_id uuid, _payment_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  m public.memberships;
  plan public.membership_plans;
  starts date;
begin
  select * into m from public.memberships where id = _membership_id for update;
  if m.status in ('active', 'expired') then
    return 'duplicate';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('user:' || m.user_id::text, 0));
  select * into plan from public.membership_plans where id = m.plan_id;
  select greatest(private.local_today(), coalesce(max(end_date) + 1, private.local_today()))
    into starts
  from public.memberships where user_id = m.user_id and status = 'active';

  update public.memberships
     set status = 'active', start_date = starts, end_date = starts + plan.duration_days - 1,
         paid_payment_id = _payment_id
   where id = m.id;
  perform private.queue_membership_notification(m.id, 'membership_purchased', 'mbuy:' || m.id);
  return 'confirmed';
end;
$$;

create or replace function public.start_membership_purchase(_plan_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  plan public.membership_plans;
  new_id uuid;
begin
  if uid is null then
    perform public.app_error('forbidden');
  end if;
  select * into plan from public.membership_plans where id = _plan_id and is_active;
  if not found then
    perform public.app_error('plan_unavailable');
  end if;
  update public.memberships set status = 'cancelled' where user_id = uid and status = 'pending';
  insert into public.memberships (user_id, plan_id, status, price_paise)
  values (uid, plan.id, 'pending', plan.price_paise)
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function private.pending_membership(_membership_id uuid)
returns public.memberships
language plpgsql
set search_path = ''
as $$
declare
  m public.memberships;
begin
  select * into m from public.memberships where id = _membership_id and user_id = auth.uid() for update;
  if not found then
    perform public.app_error('forbidden');
  end if;
  if m.status <> 'pending' then
    perform public.app_error('membership_not_pending');
  end if;
  return m;
end;
$$;

create or replace function public.prepare_membership_payment(_membership_id uuid)
returns table (payment_id uuid, amount_paise integer, razorpay_order_id text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  m public.memberships := private.pending_membership(_membership_id);
  p public.payments;
begin
  select * into p from public.payments
  where membership_id = m.id and method = 'razorpay' and status = 'created'
  order by created_at desc limit 1;
  if not found then
    insert into public.payments (membership_id, user_id, amount_paise, method, status, idempotency_key)
    values (m.id, m.user_id, m.price_paise, 'razorpay', 'created', 'rzp:m:' || m.id)
    returning * into p;
  end if;
  return query select p.id, p.amount_paise, p.razorpay_order_id;
end;
$$;

create or replace function public.buy_membership_with_wallet(_membership_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.memberships := private.pending_membership(_membership_id);
  payment_id uuid;
begin
  perform public.wallet_post(m.user_id, -m.price_paise, 'membership_payment', 'membership', m.id);
  insert into public.payments (membership_id, user_id, amount_paise, method, status, idempotency_key)
  values (m.id, m.user_id, m.price_paise, 'wallet', 'paid', 'wallet:m:' || m.id)
  returning id into payment_id;
  return private.activate_membership(m.id, payment_id);
end;
$$;

-- Counter sale to an existing customer (found by phone), paid in cash or UPI at the desk.
create or replace function public.sell_membership_at_counter(
  _customer_phone text,
  _plan_id uuid,
  _method text,
  _idempotency_key text
)
returns table (membership_id uuid, start_date date, end_date date)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  customer uuid;
  plan public.membership_plans;
  session_id uuid;
  new_id uuid;
  payment_id uuid;
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  select p.membership_id into new_id from public.payments p
  where p.idempotency_key = 'mship:' || _idempotency_key;
  if found then
    return query select m.id, m.start_date, m.end_date from public.memberships m where m.id = new_id;
    return;
  end if;
  if _method not in ('cash', 'upi_counter') then
    perform public.app_error('invalid_input');
  end if;
  select id into customer from public.profiles where phone = _customer_phone;
  if customer is null then
    perform public.app_error('customer_not_found');
  end if;
  select * into plan from public.membership_plans where id = _plan_id and is_active;
  if not found then
    perform public.app_error('plan_unavailable');
  end if;
  if _method = 'cash' then
    select id into session_id from public.cash_sessions where opened_by = uid and closed_at is null;
    if session_id is null then
      perform public.app_error('no_open_cash_session');
    end if;
  end if;

  insert into public.memberships (user_id, plan_id, status, price_paise, created_by)
  values (customer, plan.id, 'pending', plan.price_paise, uid)
  returning id into new_id;
  insert into public.payments (
    membership_id, user_id, amount_paise, method, status, idempotency_key, received_by, cash_session_id
  ) values (
    new_id, customer, plan.price_paise, _method, 'paid', 'mship:' || _idempotency_key, uid, session_id
  ) returning id into payment_id;
  perform private.activate_membership(new_id, payment_id);
  return query select m.id, m.start_date, m.end_date from public.memberships m where m.id = new_id;
end;
$$;

-- Phase 2 webhook confirmation, extended to membership payments.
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
  if p.membership_id is not null then
    return private.activate_membership(p.membership_id, p.id);
  end if;
  return public.settle_booking_payment(p.booking_id, p.amount_paise);
end;
$$;

-- ---------------------------------------------------------------------------
-- Freeze (README §7.3): pauses benefits and extends the end date (and any queued renewal).
-- ---------------------------------------------------------------------------

create or replace function public.freeze_membership(_membership_id uuid, _from date, _days integer)
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.memberships;
  plan public.membership_plans;
  later record;
  today date := private.local_today();
begin
  select * into m from public.memberships where id = _membership_id for update;
  if not found or (m.user_id is distinct from auth.uid() and not public.has_role(auth.uid(), 'admin')) then
    perform public.app_error('forbidden');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('user:' || m.user_id::text, 0));
  select * into plan from public.membership_plans where id = m.plan_id;
  if m.status <> 'active' or _days is null or _days < 1 or _from is null
     or _from <= today or _from < m.start_date or _from > m.end_date then
    perform public.app_error('freeze_invalid');
  end if;
  if m.freeze_until is not null and m.freeze_until >= today then
    perform public.app_error('freeze_active');
  end if;
  if m.frozen_days_used + _days > plan.max_freeze_days then
    perform public.app_error('freeze_limit');
  end if;

  -- Move queued renewals first (latest first) so the no-overlap constraint always holds.
  for later in
    select id from public.memberships
    where user_id = m.user_id and status = 'active' and start_date > m.end_date
    order by start_date desc
  loop
    update public.memberships
       set start_date = start_date + _days, end_date = end_date + _days
     where id = later.id;
  end loop;

  update public.memberships
     set freeze_from = _from,
         freeze_until = _from + _days - 1,
         frozen_days_used = frozen_days_used + _days,
         end_date = end_date + _days
   where id = m.id
  returning end_date into m.end_date;
  return m.end_date;
end;
$$;

create or replace function public.expire_memberships()
returns integer
language sql
security definer
set search_path = ''
as $$
  with expired as (
    update public.memberships set status = 'expired'
    where status = 'active' and end_date < private.local_today()
    returning 1
  )
  select count(*)::integer from expired
$$;

-- ---------------------------------------------------------------------------
-- Renewal reminders (7/3/1 days before expiry by default; app_settings membership.reminder_days)
-- ---------------------------------------------------------------------------

create or replace function public.queue_membership_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := private.local_today();
  queued integer := 0;
  m record;
begin
  for m in
    select ms.id, ms.end_date - today as days_left
    from public.memberships ms
    where ms.status = 'active'
      and (ms.end_date - today) in (
        select value::integer
        from jsonb_array_elements_text(
          (select value from public.app_settings where key = 'membership.reminder_days'))
      )
      -- Already renewed: a later plan is queued.
      and not exists (
        select 1 from public.memberships n
        where n.user_id = ms.user_id and n.status = 'active' and n.start_date > ms.end_date
      )
  loop
    perform private.queue_membership_notification(
      m.id, 'membership_expiring', 'mexp:' || m.id || ':' || m.days_left, m.days_left);
    queued := queued + 1;
  end loop;
  return queued;
end;
$$;

-- ---------------------------------------------------------------------------
-- Recurring weekly slots (README §7.3 add-on)
-- ---------------------------------------------------------------------------

create or replace function private.generate_recurring_for(_slot_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  rs public.recurring_slots;
  tz text;
  today date;
  horizon date;
  d date;
  m public.memberships;
  allows boolean;
  s_at timestamptz;
  e_at timestamptz;
  quote record;
  new_id uuid;
  made integer := 0;
begin
  select * into rs from public.recurring_slots where id = _slot_id and is_active;
  if not found then
    return 0;
  end if;
  tz := public.resource_timezone(rs.resource_id);
  today := (now() at time zone tz)::date;
  horizon := today + public.setting_int('booking.window_days.member');
  perform pg_advisory_xact_lock(hashtextextended('user:' || rs.user_id::text, 0));

  for d in select g::date from generate_series(today, horizon, interval '1 day') g
           where extract(dow from g) = rs.day_of_week
  loop
    continue when exists (
      select 1 from public.recurring_occurrences o
      where o.recurring_slot_id = rs.id and o.occurrence_date = d);
    s_at := (d + rs.start_time) at time zone tz;
    e_at := (d + rs.end_time) at time zone tz;
    continue when s_at <= now();
    m := private.membership_on(rs.user_id, d);
    allows := null;
    select p.allows_recurring into allows from public.membership_plans p where p.id = m.plan_id;
    continue when m.id is null or not coalesce(allows, false);

    begin
      select * into quote from private.price_booking(rs.user_id, rs.resource_id, s_at, e_at);
    exception when raise_exception then
      insert into public.recurring_occurrences (recurring_slot_id, occurrence_date, status, reason)
      values (rs.id, d, 'skipped', 'no_price');
      continue;
    end;

    -- Nothing is charged for a skipped week; paid weeks come from included hours or the wallet.
    if quote.price_paise > 0 and private.wallet_balance_of(rs.user_id) < quote.price_paise then
      insert into public.recurring_occurrences (recurring_slot_id, occurrence_date, status, reason)
      values (rs.id, d, 'skipped', 'insufficient_wallet');
      continue;
    end if;

    begin
      perform public.lock_resource(rs.resource_id);
      insert into public.bookings
        (user_id, resource_id, time_range, status, price_paise, list_price_paise, membership_id,
         member_covered_minutes, booking_type, qr_secret)
      values
        (rs.user_id, rs.resource_id, tstzrange(s_at, e_at), 'confirmed', quote.price_paise,
         quote.list_price_paise, quote.membership_id, quote.covered_minutes, 'recurring',
         public.generate_checkin_code())
      returning id into new_id;
      if quote.price_paise > 0 then
        perform public.wallet_post(rs.user_id, -quote.price_paise, 'booking_payment', 'booking', new_id);
        insert into public.payments (booking_id, user_id, amount_paise, method, status, idempotency_key)
        values (new_id, rs.user_id, quote.price_paise, 'wallet', 'paid', 'recurring:' || new_id);
      end if;
      insert into public.recurring_occurrences (recurring_slot_id, occurrence_date, booking_id, status)
      values (rs.id, d, new_id, 'booked');
      made := made + 1;
    exception when exclusion_violation or raise_exception then
      insert into public.recurring_occurrences (recurring_slot_id, occurrence_date, status, reason)
      values (rs.id, d, 'skipped', 'unavailable');
    end;
  end loop;
  return made;
end;
$$;

create or replace function private.wallet_balance_of(_user_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(amount_paise), 0)::integer from public.wallet_transactions where user_id = _user_id
$$;

create or replace function public.generate_recurring_bookings()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  total integer := 0;
  rs record;
begin
  for rs in select id from public.recurring_slots where is_active loop
    total := total + private.generate_recurring_for(rs.id);
  end loop;
  return total;
end;
$$;

create or replace function public.create_recurring_slot(
  _resource_id uuid,
  _day_of_week integer,
  _start_time time,
  _end_time time
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  m public.memberships;
  allows boolean;
  tz text;
  next_day date;
  new_id uuid;
begin
  if uid is null then
    perform public.app_error('forbidden');
  end if;
  m := private.membership_on(uid, private.local_today());
  select p.allows_recurring into allows from public.membership_plans p where p.id = m.plan_id;
  if m.id is null or not coalesce(allows, false) then
    perform public.app_error('recurring_not_allowed');
  end if;
  if _day_of_week is null or _day_of_week not between 0 and 6 then
    perform public.app_error('invalid_input');
  end if;
  if (select count(*) from public.recurring_slots where membership_id = m.id and is_active)
     >= public.setting_int('membership.max_recurring_slots') then
    perform public.app_error('recurring_limit');
  end if;

  -- Validate grid, opening hours and pricing against the next matching date.
  tz := public.resource_timezone(_resource_id);
  next_day := private.local_today() + ((_day_of_week - extract(dow from private.local_today())::integer + 7) % 7);
  perform public.booking_slot_price(
    _resource_id, (next_day + _start_time) at time zone tz, (next_day + _end_time) at time zone tz);

  insert into public.recurring_slots (user_id, membership_id, resource_id, day_of_week, start_time, end_time)
  values (uid, m.id, _resource_id, _day_of_week, _start_time, _end_time)
  returning id into new_id;
  perform private.generate_recurring_for(new_id);
  return new_id;
end;
$$;

create or replace function public.cancel_recurring_slot(_slot_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.recurring_slots set is_active = false
  where id = _slot_id and (user_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
  if not found then
    perform public.app_error('forbidden');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Schedules
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('expire-memberships', '5 0 * * *', 'select public.expire_memberships()');
    perform cron.schedule('membership-reminders', '0 10 * * *', 'select public.queue_membership_reminders()');
    -- Just after midnight IST (18:30 UTC) the member window opens a new day.
    perform cron.schedule('generate-recurring', '35 18 * * *', 'select public.generate_recurring_bookings()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------

alter table public.membership_plans enable row level security;
alter table public.memberships enable row level security;
alter table public.recurring_slots enable row level security;
alter table public.recurring_occurrences enable row level security;

grant select on public.membership_plans to anon, authenticated;
grant insert, update on public.membership_plans to authenticated;
grant select on public.memberships, public.recurring_slots, public.recurring_occurrences to authenticated;

create policy "membership_plans: anon reads active" on public.membership_plans for select
  to anon using (is_active);
create policy "membership_plans: users read active, admin all" on public.membership_plans for select
  to authenticated using (is_active or public.has_role((select auth.uid()), 'admin'));
create policy "membership_plans: admin inserts" on public.membership_plans for insert
  to authenticated with check (public.has_role((select auth.uid()), 'admin'));
create policy "membership_plans: admin updates" on public.membership_plans for update
  to authenticated using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "memberships: own or staff" on public.memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_role((select auth.uid()), 'staff')
    or public.has_role((select auth.uid()), 'admin')
  );

create policy "recurring_slots: own or admin" on public.recurring_slots for select to authenticated
  using (user_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));

create policy "recurring_occurrences: own or admin" on public.recurring_occurrences for select
  to authenticated
  using (exists (
    select 1 from public.recurring_slots rs
    where rs.id = recurring_slot_id
      and (rs.user_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'))
  ));

revoke all on all functions in schema private from public, anon, authenticated;
revoke execute on all functions in schema public from public;

grant execute on function
  public.start_membership_purchase(uuid),
  public.prepare_membership_payment(uuid),
  public.buy_membership_with_wallet(uuid),
  public.sell_membership_at_counter(text, uuid, text, text),
  public.freeze_membership(uuid, date, integer),
  public.create_recurring_slot(uuid, integer, time, time),
  public.cancel_recurring_slot(uuid)
  to authenticated;

grant execute on function
  public.expire_memberships(),
  public.queue_membership_reminders(),
  public.generate_recurring_bookings()
  to service_role;

-- ---------------------------------------------------------------------------
-- Starting plans (README §7.3 table; admin-editable). Overage ₹270/hr; included hours expire.
-- ---------------------------------------------------------------------------

insert into public.membership_plans
  (code, name_en, name_hi, duration_days, price_paise, benefit_type, benefit_config,
   max_freeze_days, allows_recurring, sort_order)
values
  ('monthly', 'Monthly', 'मासिक', 30, 200000, 'included_hours',
   '{"hours": 8, "overage_price_paise": 27000}', 7, false, 1),
  ('quarterly', '3 months', '3 महीने', 90, 540000, 'included_hours',
   '{"hours": 24, "overage_price_paise": 27000}', 14, true, 2),
  ('half_yearly', '6 months', '6 महीने', 180, 960000, 'included_hours',
   '{"hours": 48, "overage_price_paise": 27000}', 21, true, 3),
  ('yearly', 'Yearly', 'वार्षिक', 365, 1800000, 'included_hours',
   '{"hours": 96, "overage_price_paise": 27000}', 30, true, 4);
