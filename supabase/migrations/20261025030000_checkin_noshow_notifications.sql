-- Phase 3: signed QR check-in, manual check-in, no-shows, auto-completion, and the
-- notification outbox for confirmations/reminders (README §7.4, §9, §10, §12).

insert into public.app_settings (key, value) values
  ('checkin.before_minutes', '15'),
  ('checkin.after_minutes', '15'),
  ('no_show.restrict_days', '7'),
  ('reminders.booking_before_minutes', '120');

-- Language for WhatsApp templates; temporary restriction end for repeated no-shows.
alter table public.profiles
  add column locale text not null default 'hi' check (locale in ('hi', 'en')),
  add column restricted_until timestamptz;

grant update (locale) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Private schema: never exposed through the API.
-- ---------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public;

create table private.signing_keys (
  purpose text primary key,
  secret bytea not null check (length(secret) >= 32),
  created_at timestamptz not null default now()
);

-- Generated inside each database, so the QR key never exists in git, env files or seed data.
-- Rotate with: update private.signing_keys set secret = extensions.gen_random_bytes(32) ...
insert into private.signing_keys (purpose, secret)
values ('checkin_qr', extensions.gen_random_bytes(32));

create or replace function private.signing_key(_purpose text)
returns bytea
language sql
stable
set search_path = ''
as $$
  select secret from private.signing_keys where purpose = _purpose
$$;

create or replace function private.b64url(_data bytea)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(encode(_data, 'base64'), E'+/=\n', '-_')
$$;

create or replace function private.b64url_decode(_text text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select decode(rpad(translate(_text, '-_', '+/'), (length(_text) + 3) / 4 * 4, '='), 'base64')
$$;

create or replace function private.sign_checkin(_body text)
returns text
language sql
stable
set search_path = ''
as $$
  select private.b64url(
    extensions.hmac(convert_to(_body, 'utf8'), private.signing_key('checkin_qr'), 'sha256')
  )
$$;

create or replace function private.is_staff()
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.has_role(auth.uid(), 'staff') or public.has_role(auth.uid(), 'admin')
$$;

-- ---------------------------------------------------------------------------
-- Check-ins
-- ---------------------------------------------------------------------------

-- Every scan is logged, including rejected ones (README §9).
create table public.check_ins (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.bookings (id) on delete cascade,
  scanned_by uuid references public.profiles (id) on delete set null,
  scanned_at timestamptz not null default now(),
  method text not null check (method in ('qr', 'manual')),
  result text not null check (
    result in ('checked_in', 'already_checked_in', 'invalid_token', 'too_early', 'too_late',
               'not_confirmed', 'not_found')
  ),
  created_at timestamptz not null default now()
);

create index check_ins_booking_idx on public.check_ins (booking_id);
create index check_ins_scanned_at_idx on public.check_ins (scanned_at);

-- Signed token for the customer's QR: base64url(payload).base64url(HMAC-SHA256).
create or replace function public.issue_checkin_token(_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  body text;
begin
  select * into b from public.bookings where id = _booking_id;
  if not found or (b.user_id is distinct from auth.uid() and not private.is_staff()) then
    perform public.app_error('forbidden');
  end if;
  if b.status <> 'confirmed' then
    perform public.app_error('checkin_not_allowed');
  end if;
  body := private.b64url(convert_to(jsonb_build_object(
    'bid', b.id,
    'uid', b.user_id,
    'rid', b.resource_id,
    'nbf', floor(extract(epoch from lower(b.time_range)
      - make_interval(mins => public.setting_int('checkin.before_minutes'))))::bigint,
    'exp', floor(extract(epoch from lower(b.time_range)
      + make_interval(mins => public.setting_int('checkin.after_minutes'))))::bigint,
    'v', 1
  )::text, 'utf8'));
  return body || '.' || private.sign_checkin(body);
end;
$$;

-- Offline-queued scans carry the device time of the scan; bound it so it cannot be abused.
create or replace function private.scan_time(_scanned_at timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if _scanned_at is null or _scanned_at > now() then
    return now();
  end if;
  if _scanned_at < now() - interval '12 hours' then
    perform public.app_error('invalid_input');
  end if;
  return _scanned_at;
end;
$$;

create or replace function private.log_scan(
  _booking_id uuid,
  _method text,
  _scanned_at timestamptz,
  _result text
)
returns text
language sql
set search_path = ''
as $$
  insert into public.check_ins (booking_id, scanned_by, scanned_at, method, result)
  values (_booking_id, auth.uid(), _scanned_at, _method, _result)
  returning result
$$;

-- Single-use: the first valid scan moves the booking to checked_in; later scans are rejected.
create or replace function private.record_check_in(
  _booking_id uuid,
  _method text,
  _scanned_at timestamptz
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  b public.bookings;
  outcome text;
begin
  select * into b from public.bookings where id = _booking_id for update;
  if not found then
    return private.log_scan(null, _method, _scanned_at, 'not_found');
  end if;
  outcome := case
    when b.status in ('checked_in', 'completed') then 'already_checked_in'
    when b.status <> 'confirmed' then 'not_confirmed'
    when _scanned_at < lower(b.time_range)
      - make_interval(mins => public.setting_int('checkin.before_minutes')) then 'too_early'
    when _scanned_at > lower(b.time_range)
      + make_interval(mins => public.setting_int('checkin.after_minutes')) then 'too_late'
    else 'checked_in'
  end;
  if outcome = 'checked_in' then
    update public.bookings set status = 'checked_in' where id = b.id;
  end if;
  return private.log_scan(b.id, _method, _scanned_at, outcome);
end;
$$;

create or replace function private.checkin_details(_result text, _booking_id uuid)
returns table (
  result text,
  booking_id uuid,
  customer_name text,
  resource_id uuid,
  starts_at timestamptz,
  ends_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select _result, b.id, coalesce(p.full_name, b.customer_name), b.resource_id,
         lower(b.time_range), upper(b.time_range)
  from (select 1) one
  left join public.bookings b on b.id = _booking_id
  left join public.profiles p on p.id = b.user_id
$$;

create or replace function public.verify_checkin_token(_token text, _scanned_at timestamptz default null)
returns table (
  result text,
  booking_id uuid,
  customer_name text,
  resource_id uuid,
  starts_at timestamptz,
  ends_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  scanned timestamptz;
  parts text[];
  payload jsonb;
  bid uuid;
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  scanned := private.scan_time(_scanned_at);
  parts := string_to_array(coalesce(btrim(_token), ''), '.');

  if array_length(parts, 1) = 2 and parts[2] = private.sign_checkin(parts[1]) then
    begin
      payload := convert_from(private.b64url_decode(parts[1]), 'utf8')::jsonb;
      if payload ->> 'v' = '1' then
        bid := (payload ->> 'bid')::uuid;
      end if;
    exception when others then
      bid := null;
    end;
  end if;

  if bid is null then
    return query select * from private.checkin_details(
      private.log_scan(null, 'qr', scanned, 'invalid_token'), null);
    return;
  end if;
  return query select * from private.checkin_details(
    private.record_check_in(bid, 'qr', scanned), bid);
end;
$$;

-- Manual fallback (search by phone/name/code, then tap). Same window and single-use rules.
create or replace function public.check_in_booking(_booking_id uuid, _scanned_at timestamptz default null)
returns table (
  result text,
  booking_id uuid,
  customer_name text,
  resource_id uuid,
  starts_at timestamptz,
  ends_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  return query select * from private.checkin_details(
    private.record_check_in(_booking_id, 'manual', private.scan_time(_scanned_at)), _booking_id);
end;
$$;

-- Staff search for one local day: 6-digit code, phone digits, or part of a name.
create or replace function public.find_checkin_bookings(_query text default '', _date date default null)
returns table (
  booking_id uuid,
  customer_name text,
  customer_phone text,
  resource_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  status text,
  booking_type text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  tz text;
  day date;
  q text := btrim(coalesce(_query, ''));
  digits text := regexp_replace(coalesce(_query, ''), '\D', '', 'g');
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  select v.timezone into tz from public.venues v limit 1;
  day := coalesce(_date, (now() at time zone tz)::date);

  return query
  select b.id, coalesce(p.full_name, b.customer_name), coalesce(p.phone, b.customer_phone),
         b.resource_id, lower(b.time_range), upper(b.time_range), b.status, b.booking_type
  from public.bookings b
  left join public.profiles p on p.id = b.user_id
  where b.status in ('confirmed', 'checked_in', 'completed', 'no_show')
    and b.time_range && tstzrange((day::timestamp) at time zone tz, ((day + 1)::timestamp) at time zone tz)
    and (
      q = ''
      or (q ~ '^\d{6}$' and b.qr_secret = q)
      or (length(digits) >= 4 and length(digits) = length(regexp_replace(q, '[\s+\-]', '', 'g'))
          and right(coalesce(p.phone, b.customer_phone, ''), length(digits)) = digits)
      or (length(digits) = 0 and coalesce(p.full_name, b.customer_name, '')
          ilike '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    )
  order by lower(b.time_range), b.resource_id
  limit 50;
end;
$$;

-- ---------------------------------------------------------------------------
-- No-shows (README §7.4)
-- ---------------------------------------------------------------------------

-- Payment is forfeited; repeated no-shows restrict online booking for a configurable period.
create or replace function public.mark_no_show(_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  recent integer;
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  select * into b from public.bookings where id = _booking_id for update;
  if not found or b.status <> 'confirmed' then
    perform public.app_error('no_show_not_allowed');
  end if;
  if now() < lower(b.time_range) + make_interval(mins => public.setting_int('no_show.grace_minutes')) then
    perform public.app_error('no_show_too_early');
  end if;

  update public.bookings set status = 'no_show' where id = b.id;
  if b.user_id is null then
    return 'no_show';
  end if;

  select count(*) into recent from public.bookings
  where user_id = b.user_id and status = 'no_show'
    and lower(time_range) >= now() - make_interval(days => public.setting_int('no_show.window_days'));
  if recent >= public.setting_int('no_show.restrict_threshold') then
    update public.profiles
       set status = 'restricted',
           restricted_until = greatest(
             coalesce(restricted_until, now()),
             now() + make_interval(days => public.setting_int('no_show.restrict_days')))
     where id = b.user_id and status in ('active', 'restricted');
    return 'restricted';
  end if;
  return 'no_show';
end;
$$;

create or replace function public.lift_expired_restrictions()
returns integer
language sql
security definer
set search_path = ''
as $$
  with lifted as (
    update public.profiles set status = 'active', restricted_until = null
    where status = 'restricted' and restricted_until is not null and restricted_until <= now()
    returning 1
  )
  select count(*)::integer from lifted
$$;

create or replace function public.lift_restriction(_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_role(auth.uid(), 'admin') then
    perform public.app_error('forbidden');
  end if;
  update public.profiles set status = 'active', restricted_until = null
  where id = _user_id and status = 'restricted';
end;
$$;

create or replace function public.complete_finished_bookings()
returns integer
language sql
security definer
set search_path = ''
as $$
  with done as (
    update public.bookings set status = 'completed'
    where status = 'checked_in' and upper(time_range) <= now()
    returning 1
  )
  select count(*)::integer from done
$$;

-- ---------------------------------------------------------------------------
-- Notification outbox (dispatched by the notifications-dispatch Edge Function)
-- ---------------------------------------------------------------------------

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete cascade,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  channel text not null default 'whatsapp' check (channel in ('whatsapp', 'sms', 'push')),
  template text not null check (
    template in ('booking_confirmed', 'booking_reminder', 'booking_cancelled', 'no_show_recorded')
  ),
  locale text not null check (locale in ('hi', 'en')),
  payload jsonb not null default '{}',
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id, template)
);

create index notifications_queued_idx on public.notifications (created_at) where status = 'queued';

create trigger notifications_set_updated_at before update on public.notifications
  for each row execute function public.set_updated_at();

create or replace function private.queue_booking_notification(_booking_id uuid, _template text)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications (user_id, booking_id, phone, template, locale, payload)
  select b.user_id, b.id, coalesce(p.phone, b.customer_phone), _template, coalesce(p.locale, 'hi'),
         jsonb_build_object(
           'customer_name', coalesce(p.full_name, b.customer_name),
           'court_en', r.name_en,
           'court_hi', r.name_hi,
           'starts_at', lower(b.time_range),
           'ends_at', upper(b.time_range),
           'time_zone', public.resource_timezone(b.resource_id),
           'code', b.qr_secret,
           'amount_paise', b.final_paise
         )
  from public.bookings b
  join public.resources r on r.id = b.resource_id
  left join public.profiles p on p.id = b.user_id
  where b.id = _booking_id and coalesce(p.phone, b.customer_phone) is not null
  on conflict (booking_id, template) do nothing
$$;

create or replace function private.bookings_queue_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status in ('held', 'expired')) then
    perform private.queue_booking_notification(new.id, 'booking_confirmed');
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status = 'confirmed' then
    perform private.queue_booking_notification(new.id, 'booking_cancelled');
  elsif tg_op = 'UPDATE' and new.status = 'no_show' and old.status = 'confirmed' then
    perform private.queue_booking_notification(new.id, 'no_show_recorded');
  end if;
  return null;
end;
$$;

create trigger bookings_queue_notifications
  after insert or update of status on public.bookings
  for each row execute function private.bookings_queue_notifications();

-- Bookings made inside the reminder window already got a confirmation moments ago.
create or replace function public.queue_booking_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  lead_time interval := make_interval(mins => public.setting_int('reminders.booking_before_minutes'));
  queued integer := 0;
  b record;
begin
  for b in
    select id from public.bookings
    where status = 'confirmed'
      and lower(time_range) > now()
      and lower(time_range) <= now() + lead_time
      and created_at < lower(time_range) - lead_time
  loop
    perform private.queue_booking_notification(b.id, 'booking_reminder');
    queued := queued + 1;
  end loop;
  return queued;
end;
$$;

-- Dispatcher API (service role only): claim a batch, then report each result.
create or replace function public.claim_notifications(_limit integer default 20)
returns setof public.notifications
language sql
security definer
set search_path = ''
as $$
  update public.notifications n
     set status = 'sending', attempts = n.attempts + 1
   where n.id in (
     select id from public.notifications
     where status = 'queued'
        or (status = 'sending' and updated_at < now() - interval '10 minutes' and attempts < 5)
     order by created_at
     limit least(greatest(_limit, 1), 100)
     for update skip locked
   )
  returning n.*
$$;

create or replace function public.finish_notification(_id uuid, _ok boolean, _error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications
     set status = case when _ok then 'sent' when attempts >= 5 then 'failed' else 'queued' end,
         sent_at = case when _ok then now() end,
         last_error = left(_error, 500)
   where id = _id and status = 'sending'
$$;

-- ---------------------------------------------------------------------------
-- Schedules (Supabase only; PGlite tests call the functions directly)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('complete-bookings', '*/5 * * * *', 'select public.complete_finished_bookings()');
    perform cron.schedule('lift-restrictions', '*/5 * * * *', 'select public.lift_expired_restrictions()');
    perform cron.schedule('booking-reminders', '*/15 * * * *', 'select public.queue_booking_reminders()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------

revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

alter table public.check_ins enable row level security;
alter table public.notifications enable row level security;

grant select on public.check_ins, public.notifications to authenticated;

create policy "check_ins: staff" on public.check_ins for select to authenticated
  using (public.has_role((select auth.uid()), 'staff') or public.has_role((select auth.uid()), 'admin'));

create policy "notifications: own or admin" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));

revoke execute on all functions in schema public from public;

grant execute on function
  public.issue_checkin_token(uuid),
  public.verify_checkin_token(text, timestamptz),
  public.check_in_booking(uuid, timestamptz),
  public.find_checkin_bookings(text, date),
  public.mark_no_show(uuid),
  public.lift_restriction(uuid)
  to authenticated;

grant execute on function
  public.claim_notifications(integer),
  public.finish_notification(uuid, boolean, text),
  public.queue_booking_reminders(),
  public.complete_finished_bookings(),
  public.lift_expired_restrictions()
  to service_role;
