-- Phase 7 admin visibility and offers (README §7.5, §13, §16): daily/hourly reports for the
-- dashboard and CSV export, customer search, wallet adjustments, referral credits and the
-- referral / membership-paused notifications.

insert into public.app_settings (key, value) values ('referral.reward_paise', '5000');

alter table public.notifications drop constraint notifications_template_check;
alter table public.notifications add constraint notifications_template_check check (
  template in ('booking_confirmed', 'booking_reminder', 'booking_cancelled', 'no_show_recorded',
               'membership_purchased', 'membership_expiring', 'membership_frozen',
               'referral_reward', 'academy_checked_in', 'academy_absent', 'academy_pickup',
               'academy_fee_due', 'academy_incident')
);

create index if not exists wallet_transactions_ref_idx on public.wallet_transactions (ref_type, ref_id);
create index if not exists payments_created_idx on public.payments (created_at) where status = 'paid';
create index if not exists bookings_time_range_idx on public.bookings using gist (time_range);

-- ---------------------------------------------------------------------------
-- Reports (admin only). Revenue reconciles with the payments table (README §16 Phase 7):
-- money in = paid online + counter payments; wallet spends and refunds are shown separately.
-- ---------------------------------------------------------------------------

create or replace function private.require_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.has_role(auth.uid(), 'admin') then
    perform public.app_error('forbidden');
  end if;
end;
$$;

create or replace function private.require_range(_from date, _to date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if _from is null or _to is null or _to < _from or _to - _from > 366 then
    perform public.app_error('invalid_input');
  end if;
end;
$$;

-- Minutes each court/table is open on a date (capacity sports such as the pool are excluded).
create or replace function private.open_windows(_day date)
returns table (resource_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select r.id,
         (_day + oh.open_time) at time zone v.timezone,
         (_day + oh.close_time) at time zone v.timezone
  from public.resources r
  join public.sports s on s.id = r.sport_id
  join public.venues v on v.id = s.venue_id
  join public.operating_hours oh on oh.sport_id = s.id and oh.day_of_week = extract(dow from _day)
  where r.is_active and s.is_active and s.booking_mode = 'exclusive'
$$;

create or replace function public.admin_daily_report(_from date, _to date)
returns table (
  day date,
  bookings integer,
  booked_minutes integer,
  open_minutes integer,
  no_shows integer,
  cancellations integer,
  online_paise integer,
  counter_paise integer,
  wallet_spent_paise integer,
  refunds_to_wallet_paise integer,
  new_customers integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  tz text := (select v.timezone from public.venues v limit 1);
begin
  perform private.require_admin();
  perform private.require_range(_from, _to);
  return query
  select d::date,
    (select count(*)::integer from public.bookings b
      where b.status in ('confirmed', 'checked_in', 'completed', 'no_show')
        and (lower(b.time_range) at time zone tz)::date = d),
    (select coalesce(sum(extract(epoch from
        least(upper(b.time_range), w.ends_at) - greatest(lower(b.time_range), w.starts_at)) / 60), 0)::integer
      from public.bookings b
      join private.open_windows(d::date) w on w.resource_id = b.resource_id
      where b.status in ('confirmed', 'checked_in', 'completed', 'no_show')
        and b.session_id is null
        and b.time_range && tstzrange(w.starts_at, w.ends_at)),
    (select coalesce(sum(extract(epoch from w.ends_at - w.starts_at) / 60), 0)::integer
      from private.open_windows(d::date) w),
    (select count(*)::integer from public.bookings b
      where b.status = 'no_show' and (lower(b.time_range) at time zone tz)::date = d),
    (select count(*)::integer from public.bookings b
      where b.status = 'cancelled' and (b.cancelled_at at time zone tz)::date = d),
    (select coalesce(sum(p.amount_paise), 0)::integer from public.payments p
      where p.status in ('paid', 'refunded', 'partial_refund') and p.method = 'razorpay'
        and (p.created_at at time zone tz)::date = d),
    (select coalesce(sum(p.amount_paise), 0)::integer from public.payments p
      where p.status in ('paid', 'refunded', 'partial_refund') and p.method in ('cash', 'upi_counter')
        and (p.created_at at time zone tz)::date = d),
    (select coalesce(sum(p.amount_paise), 0)::integer from public.payments p
      where p.status in ('paid', 'refunded', 'partial_refund') and p.method = 'wallet'
        and (p.created_at at time zone tz)::date = d),
    (select coalesce(sum(w.amount_paise), 0)::integer from public.wallet_transactions w
      where w.reason in ('refund', 'conflict_refund')
        and (w.created_at at time zone tz)::date = d),
    (select count(*)::integer from public.profiles pr
      where (pr.created_at at time zone tz)::date = d)
  from generate_series(_from, _to, interval '1 day') d
  order by 1;
end;
$$;

-- Fill rate by hour of day across a date range (README §21: tune peak hours from real data).
create or replace function public.admin_hourly_fill(_from date, _to date)
returns table (hour integer, booked_minutes integer, open_minutes integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  tz text := (select v.timezone from public.venues v limit 1);
begin
  perform private.require_admin();
  perform private.require_range(_from, _to);
  return query
  with hours as (
    select d::date as day, h,
           ((d::date + make_interval(hours => h)) at time zone tz) as h_start,
           ((d::date + make_interval(hours => h + 1)) at time zone tz) as h_end
    from generate_series(_from, _to, interval '1 day') d
    cross join generate_series(0, 23) h
  ),
  open_parts as (
    select hr.h, hr.h_start, hr.h_end, w.resource_id,
           greatest(w.starts_at, hr.h_start) as s, least(w.ends_at, hr.h_end) as e
    from hours hr
    join lateral private.open_windows(hr.day) w on w.starts_at < hr.h_end and w.ends_at > hr.h_start
  )
  select op.h,
    coalesce(sum((select coalesce(sum(extract(epoch from
        least(upper(b.time_range), op.e) - greatest(lower(b.time_range), op.s)) / 60), 0)
      from public.bookings b
      where b.resource_id = op.resource_id
        and b.status in ('confirmed', 'checked_in', 'completed', 'no_show')
        and b.session_id is null
        and b.time_range && tstzrange(op.s, op.e))), 0)::integer,
    coalesce(sum(extract(epoch from op.e - op.s) / 60), 0)::integer
  from open_parts op
  group by op.h
  order by op.h;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customers (admin): search, wallet adjustment
-- ---------------------------------------------------------------------------

create or replace function public.admin_find_customers(_query text default '')
returns table (
  id uuid,
  full_name text,
  phone text,
  status text,
  roles text[],
  created_at timestamptz,
  bookings integer,
  no_shows integer,
  wallet_paise integer,
  is_member boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q text := btrim(coalesce(_query, ''));
begin
  perform private.require_admin();
  if char_length(q) > 80 then
    perform public.app_error('invalid_input');
  end if;
  return query
  select p.id, p.full_name, p.phone, p.status,
    array(select ur.role from public.user_roles ur where ur.user_id = p.id order by ur.role),
    p.created_at,
    (select count(*)::integer from public.bookings b
      where b.user_id = p.id and b.status in ('confirmed', 'checked_in', 'completed', 'no_show')),
    (select count(*)::integer from public.bookings b where b.user_id = p.id and b.status = 'no_show'),
    (select coalesce(sum(w.amount_paise), 0)::integer from public.wallet_transactions w
      where w.user_id = p.id),
    public.is_member(p.id)
  from public.profiles p
  where q = ''
     or p.phone like '%' || regexp_replace(q, '[^0-9]', '', 'g') || '%' and q ~ '[0-9]{3,}'
     or p.full_name ilike '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  order by p.created_at desc
  limit 50;
end;
$$;

create or replace function public.admin_adjust_wallet(_user_id uuid, _amount_paise integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if _amount_paise is null or _amount_paise = 0 or abs(_amount_paise) > 10000000 then
    perform public.app_error('invalid_amount');
  end if;
  return public.wallet_post(_user_id, _amount_paise, 'admin_adjustment', 'admin', auth.uid());
end;
$$;

-- ---------------------------------------------------------------------------
-- Referrals (README §7.5): both get wallet credit after the friend's first completed booking.
-- ---------------------------------------------------------------------------

create or replace function public.apply_referral_code(_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  referrer uuid;
begin
  if uid is null then
    perform public.app_error('forbidden');
  end if;
  select p.id into referrer from public.profiles p
  where upper(p.referral_code) = upper(btrim(coalesce(_code, '')));
  if referrer is null or referrer = uid then
    perform public.app_error('referral_invalid');
  end if;
  if (select p.referred_by from public.profiles p where p.id = uid) is not null then
    perform public.app_error('referral_already_used');
  end if;
  if exists (select 1 from public.bookings b where b.user_id = uid and b.status = 'completed') then
    perform public.app_error('referral_not_eligible');
  end if;
  update public.profiles set referred_by = referrer where id = uid;
end;
$$;

create or replace function private.queue_referral_notification(
  _user_id uuid,
  _friend_id uuid,
  _amount_paise integer
)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications (user_id, phone, template, locale, payload, dedupe_key)
  select p.id, p.phone, 'referral_reward', p.locale,
         jsonb_build_object('customer_name', p.full_name, 'amount_paise', _amount_paise),
         'referral:' || _friend_id || ':' || p.id
  from public.profiles p
  where p.id = _user_id and p.phone is not null
  on conflict (dedupe_key) where dedupe_key is not null do nothing
$$;

create or replace function private.bookings_referral_reward()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  referrer uuid;
  reward integer;
begin
  select p.referred_by into referrer from public.profiles p where p.id = new.user_id;
  if referrer is null or referrer = new.user_id then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('referral:' || new.user_id::text, 0));
  if exists (
    select 1 from public.wallet_transactions w
    where w.ref_type = 'referral' and w.ref_id = new.user_id
  ) then
    return null;
  end if;
  reward := public.setting_int('referral.reward_paise');
  if reward is null or reward <= 0 then
    return null;
  end if;
  perform public.wallet_post(new.user_id, reward, 'referral', 'referral', new.user_id);
  perform public.wallet_post(referrer, reward, 'referral', 'referral', new.user_id);
  perform private.queue_referral_notification(new.user_id, new.user_id, reward);
  perform private.queue_referral_notification(referrer, new.user_id, reward);
  return null;
end;
$$;

create trigger bookings_referral_reward
  after update of status on public.bookings
  for each row
  when (new.status = 'completed' and old.status <> 'completed' and new.user_id is not null)
  execute function private.bookings_referral_reward();

-- ---------------------------------------------------------------------------
-- Membership paused notification (README §12)
-- ---------------------------------------------------------------------------

create or replace function private.memberships_queue_frozen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications
    (user_id, membership_id, phone, template, locale, payload, dedupe_key)
  select new.user_id, new.id, p.phone, 'membership_frozen', p.locale,
         jsonb_build_object(
           'customer_name', p.full_name,
           'plan_en', pl.name_en,
           'plan_hi', pl.name_hi,
           'start_date', new.freeze_from,
           'end_date', new.end_date,
           'freeze_until', new.freeze_until,
           'days_left', null
         ),
         'frozen:' || new.id || ':' || new.freeze_from
  from public.profiles p
  join public.membership_plans pl on pl.id = new.plan_id
  where p.id = new.user_id and p.phone is not null
  on conflict (dedupe_key) where dedupe_key is not null do nothing;
  return null;
end;
$$;

create trigger memberships_queue_frozen
  after update of freeze_from on public.memberships
  for each row
  when (new.freeze_from is not null and new.freeze_from is distinct from old.freeze_from)
  execute function private.memberships_queue_frozen();

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- Role grants/revocations are security-sensitive admin actions (README §13 audit log).
create trigger user_roles_audit after insert or update or delete on public.user_roles
  for each row execute function public.audit_row_change();

revoke execute on all functions in schema public from public;
revoke execute on function
  private.queue_referral_notification(uuid, uuid, integer),
  private.bookings_referral_reward(),
  private.memberships_queue_frozen()
  from public;
grant execute on function
  public.admin_daily_report(date, date),
  public.admin_hourly_fill(date, date),
  public.admin_find_customers(text),
  public.admin_adjust_wallet(uuid, integer),
  public.apply_referral_code(text)
  to authenticated;
