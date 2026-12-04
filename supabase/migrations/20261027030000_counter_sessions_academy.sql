-- Phase 7 gaps: pool seats sold at the counter, a one-time code to the parent when someone not on
-- the pickup list collects a child (README §7.7.5), and one invoice per school per month for
-- school tie-ups (README §7.7 "bulk invoice").

insert into public.app_settings (key, value) values ('academy.pickup_code_minutes', '15');

alter table public.notifications drop constraint notifications_template_check;
alter table public.notifications add constraint notifications_template_check check (
  template in ('booking_confirmed', 'booking_reminder', 'booking_cancelled', 'no_show_recorded',
               'membership_purchased', 'membership_expiring', 'membership_frozen',
               'referral_reward', 'academy_checked_in', 'academy_absent', 'academy_pickup',
               'academy_pickup_code', 'academy_fee_due', 'academy_incident')
);

-- ---------------------------------------------------------------------------
-- Pool seats at the counter
-- ---------------------------------------------------------------------------

-- Staff sell seats to walk-ins. The safety declaration is taken in person by staff.
create or replace function public.sell_session_seats_at_counter(
  _session_id uuid,
  _seats integer,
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
  s public.sessions;
  seat_price integer;
  full_price integer;
  amount integer;
  cash_session uuid;
  customer uuid;
  new_booking public.bookings;
begin
  if not (public.has_role(uid, 'staff') or public.has_role(uid, 'admin')) then
    perform public.app_error('forbidden');
  end if;

  select p.booking_id, p.amount_paise, b.qr_secret into existing
  from public.payments p join public.bookings b on b.id = p.booking_id
  where p.idempotency_key = 'seats:' || _idempotency_key;
  if found then
    return query select existing.booking_id, existing.amount_paise, existing.qr_secret;
    return;
  end if;

  if _method not in ('cash', 'upi_counter') or _seats is null or _seats not between 1 and 20 then
    perform public.app_error('invalid_input');
  end if;
  select * into s from public.sessions where id = _session_id and not is_cancelled;
  if not found then
    perform public.app_error('session_unavailable');
  end if;
  if s.lifeguard_name is null then
    perform public.app_error('lifeguard_required');
  end if;
  if upper(s.time_range) <= now() then
    perform public.app_error('in_past');
  end if;
  select rp.price_paise into seat_price
  from public.resolve_price(s.resource_id, lower(s.time_range), upper(s.time_range)) rp;
  if seat_price is null then
    perform public.app_error('no_price');
  end if;
  full_price := seat_price * _seats;
  amount := coalesce(_amount_paise, full_price);
  if amount < 0 or amount > full_price then
    perform public.app_error('invalid_input');
  end if;
  if _method = 'cash' and amount > 0 then
    select id into cash_session from public.cash_sessions where opened_by = uid and closed_at is null;
    if cash_session is null then
      perform public.app_error('no_open_cash_session');
    end if;
  end if;

  select id into customer from public.profiles where phone = _customer_phone;
  begin
    insert into public.bookings (
      user_id, customer_name, customer_phone, resource_id, time_range, status, price_paise,
      discount_paise, list_price_paise, booking_type, created_by, qr_secret, session_id, seats,
      declaration_at
    ) values (
      customer, nullif(btrim(_customer_name), ''), _customer_phone, s.resource_id, s.time_range,
      'confirmed', full_price, full_price - amount, full_price, 'walk_in', uid,
      public.generate_checkin_code(), s.id, _seats, now()
    ) returning * into new_booking;
  exception when exclusion_violation then
    perform public.app_error('session_full');
  end;

  if amount > 0 then
    insert into public.payments (
      booking_id, user_id, amount_paise, method, status, idempotency_key, received_by, cash_session_id
    ) values (
      new_booking.id, customer, amount, _method, 'paid', 'seats:' || _idempotency_key, uid, cash_session
    );
  end if;
  return query select new_booking.id, amount, new_booking.qr_secret;
end;
$$;

-- ---------------------------------------------------------------------------
-- Unknown pickup: the parent receives a code and passes it to whoever collects the child.
-- ---------------------------------------------------------------------------

alter table public.attendance
  add column pickup_person_name text
    check (pickup_person_name is null or char_length(btrim(pickup_person_name)) between 2 and 80),
  add column pickup_person_phone text
    check (pickup_person_phone is null or pickup_person_phone ~ '^\+[1-9][0-9]{7,14}$');

create table public.pickup_requests (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance (id) on delete cascade,
  person_name text not null check (char_length(btrim(person_name)) between 2 and 80),
  person_phone text not null check (person_phone ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  verified_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index pickup_requests_attendance_idx on public.pickup_requests (attendance_id);
alter table public.pickup_requests enable row level security;
revoke all on public.pickup_requests from anon, authenticated;

create or replace function private.pickup_code_hash(_request_id uuid, _code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(_request_id::text || ':' || _code, 'sha256'), 'hex')
$$;

create or replace function public.request_unknown_pickup(
  _attendance_id uuid,
  _person_name text,
  _person_phone text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.attendance;
  e public.enrolments;
  req_id uuid := gen_random_uuid();
  code text := public.generate_checkin_code();
begin
  select * into a from public.attendance where id = _attendance_id;
  select * into e from public.enrolments where id = a.enrolment_id;
  if a.id is null or not private.can_coach(e.batch_id) then
    perform public.app_error('forbidden');
  end if;
  if a.status not in ('present', 'late') or a.picked_up_at is not null then
    perform public.app_error('invalid_input');
  end if;
  if _person_phone is null or _person_phone !~ '^\+[1-9][0-9]{7,14}$'
     or char_length(btrim(coalesce(_person_name, ''))) not between 2 and 80 then
    perform public.app_error('invalid_input');
  end if;
  -- One live code at a time per attendance.
  update public.pickup_requests set expires_at = now()
  where attendance_id = a.id and verified_at is null and expires_at > now();
  insert into public.pickup_requests
    (id, attendance_id, person_name, person_phone, code_hash, expires_at, created_by)
  values (req_id, a.id, btrim(_person_name), _person_phone, private.pickup_code_hash(req_id, code),
          now() + make_interval(mins => public.setting_int('academy.pickup_code_minutes')),
          auth.uid());
  perform private.queue_child_notification(e.id, 'academy_pickup_code', 'pickcode:' || req_id,
    jsonb_build_object('guardian_name', btrim(_person_name), 'code', code));
  return req_id;
end;
$$;

-- Returns false for a wrong code (the failed attempt is kept; 5 wrong codes void the request).
create or replace function public.confirm_unknown_pickup(_request_id uuid, _code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.pickup_requests;
  a public.attendance;
  e public.enrolments;
begin
  select * into r from public.pickup_requests where id = _request_id for update;
  select * into a from public.attendance where id = r.attendance_id for update;
  select * into e from public.enrolments where id = a.enrolment_id;
  if r.id is null or not private.can_coach(e.batch_id) then
    perform public.app_error('forbidden');
  end if;
  if r.verified_at is not null or r.expires_at <= now() or r.attempts >= 5
     or a.picked_up_at is not null then
    perform public.app_error('pickup_code_expired');
  end if;
  if private.pickup_code_hash(r.id, btrim(coalesce(_code, ''))) <> r.code_hash then
    update public.pickup_requests set attempts = attempts + 1 where id = r.id;
    return false;
  end if;
  update public.pickup_requests set verified_at = now() where id = r.id;
  update public.attendance
     set picked_up_at = now(), pickup_verified_by = auth.uid(),
         pickup_person_name = r.person_name, pickup_person_phone = r.person_phone
   where id = a.id;
  perform private.queue_child_notification(e.id, 'academy_pickup', 'pick:' || a.id,
    jsonb_build_object('guardian_name', r.person_name));
  return true;
end;
$$;

drop function public.coach_roster(uuid, date);
create function public.coach_roster(_batch_id uuid, _session_date date)
returns table (
  enrolment_id uuid,
  child_name text,
  age integer,
  medical_notes text,
  emergency_contact text,
  attendance_id uuid,
  status text,
  note text,
  picked_up_at timestamptz,
  picked_up_by uuid,
  pickup_name text,
  guardians jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.can_coach(_batch_id) then
    perform public.app_error('forbidden');
  end if;
  return query
  select e.id, c.full_name, extract(year from age(_session_date, c.dob))::integer, c.medical_notes,
         c.emergency_contact, a.id, a.status, a.note, a.picked_up_at, a.picked_up_by,
         coalesce(pg.name, a.pickup_person_name),
         coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'relation', g.relation,
                   'phone', g.phone) order by g.name)
                   from public.authorised_guardians g where g.child_id = c.id), '[]')
  from public.enrolments e
  join public.children c on c.id = e.child_id
  left join public.attendance a on a.enrolment_id = e.id and a.session_date = _session_date
  left join public.authorised_guardians pg on pg.id = a.picked_up_by
  where e.batch_id = _batch_id and e.status = 'active' and e.start_date <= _session_date
  order by c.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- School tie-ups: one statement per school and month, paid in one go at the counter.
-- ---------------------------------------------------------------------------

create or replace function public.school_invoice(_school_id uuid, _month date)
returns table (
  invoice_id uuid,
  child_name text,
  batch_en text,
  batch_hi text,
  amount_paise integer,
  paid_paise integer,
  status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  return query
  select i.id, c.full_name, b.name_en, b.name_hi, i.amount_paise, i.paid_paise, i.status
  from public.fee_invoices i
  join public.enrolments e on e.id = i.enrolment_id
  join public.children c on c.id = e.child_id
  join public.batches b on b.id = e.batch_id
  where e.school_id = _school_id and i.period_start = date_trunc('month', _month)::date
  order by c.full_name, b.name_en;
end;
$$;

-- Pays every open invoice on the statement in full; returns the total collected.
create or replace function public.record_school_payment(
  _school_id uuid,
  _month date,
  _method text,
  _idempotency_key text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv record;
  total integer := 0;
  session_id uuid;
  payment_id uuid;
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  if _method not in ('cash', 'upi_counter') or coalesce(_idempotency_key, '') = '' then
    perform public.app_error('invalid_input');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('school:' || _school_id::text, 0));
  if exists (select 1 from public.payments where idempotency_key like 'school:' || _idempotency_key || ':%') then
    return (select coalesce(sum(amount_paise), 0)::integer from public.payments
            where idempotency_key like 'school:' || _idempotency_key || ':%');
  end if;
  if _method = 'cash' then
    select id into session_id from public.cash_sessions where opened_by = auth.uid() and closed_at is null;
    if session_id is null then
      perform public.app_error('no_open_cash_session');
    end if;
  end if;
  for inv in
    select i.id, i.enrolment_id, i.amount_paise - i.paid_paise as outstanding, c.parent_id
    from public.fee_invoices i
    join public.enrolments e on e.id = i.enrolment_id
    join public.children c on c.id = e.child_id
    where e.school_id = _school_id and i.period_start = date_trunc('month', _month)::date
      and i.status in ('due', 'partial')
    for update of i
  loop
    insert into public.payments (enrolment_id, fee_invoice_id, user_id, amount_paise, method, status,
      idempotency_key, received_by, cash_session_id)
    values (inv.enrolment_id, inv.id, inv.parent_id, inv.outstanding, _method, 'paid',
      'school:' || _idempotency_key || ':' || inv.id, auth.uid(), session_id)
    returning id into payment_id;
    perform private.apply_fee_payment(inv.id, inv.outstanding, payment_id);
    total := total + inv.outstanding;
  end loop;
  if total = 0 then
    perform public.app_error('nothing_due');
  end if;
  return total;
end;
$$;

revoke execute on all functions in schema public from public;
revoke execute on function private.pickup_code_hash(uuid, text) from public;
grant execute on function
  public.sell_session_seats_at_counter(uuid, integer, text, text, text, text, integer),
  public.request_unknown_pickup(uuid, text, text),
  public.confirm_unknown_pickup(uuid, text),
  public.coach_roster(uuid, date),
  public.school_invoice(uuid, date),
  public.record_school_payment(uuid, date, text, text)
  to authenticated;
