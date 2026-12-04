-- Phase 5: kids' academy (README §7.7): children and guardians, coach vetting, batches whose
-- schedules block courts, enrolment with consent, monthly fees (part-payment), attendance with
-- child QR, pickup control and incident log. Children's data: parent, assigned coach, admin only.

insert into public.app_settings (key, value) values
  ('academy.block_horizon_days', '30'),
  ('academy.sibling_discount_percent', '10'),
  ('academy.fee_due_day', '7'),
  ('academy.consent_version', '"2026-10-v1"');

alter table public.wallet_transactions drop constraint wallet_transactions_reason_check;
alter table public.wallet_transactions add constraint wallet_transactions_reason_check check (
  reason in ('refund', 'conflict_refund', 'referral', 'booking_payment', 'admin_adjustment',
             'membership_payment', 'academy_fee')
);

alter table public.notifications drop constraint notifications_template_check;
alter table public.notifications add constraint notifications_template_check check (
  template in ('booking_confirmed', 'booking_reminder', 'booking_cancelled', 'no_show_recorded',
               'membership_purchased', 'membership_expiring', 'academy_checked_in',
               'academy_absent', 'academy_pickup', 'academy_fee_due', 'academy_incident')
);

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

create table public.children (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 80),
  dob date not null check (dob > date '2000-01-01'),
  gender text check (gender in ('female', 'male', 'other')),
  school text check (school is null or char_length(school) <= 120),
  emergency_contact text not null check (emergency_contact ~ '^\+[1-9][0-9]{7,14}$'),
  medical_notes text check (medical_notes is null or char_length(medical_notes) <= 1000),
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index children_parent_idx on public.children (parent_id);

create table public.authorised_guardians (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  relation text not null check (char_length(btrim(relation)) between 2 and 40),
  created_at timestamptz not null default now()
);

create index authorised_guardians_child_idx on public.authorised_guardians (child_id);

create table public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  code text not null unique check (code ~ '^[A-Z0-9]{3,20}$'),
  discount_percent integer not null default 0 check (discount_percent between 0 and 100),
  contact text check (contact is null or char_length(contact) <= 200),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- README §7.7.1: no coach is assigned to a batch without approved, unexpired verification.
create table public.coach_verifications (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null unique references public.profiles (id) on delete cascade,
  id_proof_url text,
  address_proof_url text,
  police_verification_url text,
  "references" jsonb not null default '[]',
  code_of_conduct_signed_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  expires_at date,
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'approved' or (
    id_proof_url is not null and address_proof_url is not null
    and police_verification_url is not null and code_of_conduct_signed_at is not null
    and jsonb_array_length("references") >= 2
  ))
);

create or replace function private.is_verified_coach(_user_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.has_role(_user_id, 'coach') and exists (
    select 1 from public.coach_verifications cv
    where cv.coach_id = _user_id and cv.status = 'approved'
      and (cv.expires_at is null or cv.expires_at >= private.local_today())
  )
$$;

-- Only admins approve; a coach editing their own record sends it back to pending.
create or replace function private.coach_verifications_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.has_role(auth.uid(), 'admin') then
    if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
      new.approved_by := auth.uid();
      new.approved_at := now();
    end if;
  elsif auth.uid() is not null then
    new.status := 'pending';
    new.approved_by := null;
    new.approved_at := null;
    new.expires_at := case when tg_op = 'UPDATE' then old.expires_at end;
  end if;
  return new;
end;
$$;

create trigger coach_verifications_guard before insert or update on public.coach_verifications
  for each row execute function private.coach_verifications_guard();

-- ---------------------------------------------------------------------------
-- Batches and schedules
-- ---------------------------------------------------------------------------

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  sport_id uuid not null references public.sports (id) on delete restrict,
  name_en text not null check (char_length(btrim(name_en)) between 2 and 80),
  name_hi text not null check (char_length(btrim(name_hi)) between 2 and 80),
  age_min integer not null check (age_min between 3 and 25),
  age_max integer not null check (age_max between 3 and 25),
  level text not null default 'beginner' check (level in ('beginner', 'intermediate', 'advanced')),
  coach_id uuid references public.profiles (id) on delete set null,
  capacity integer not null check (capacity between 1 and 100),
  monthly_fee_paise integer not null check (monthly_fee_paise >= 0),
  girls_only boolean not null default false,
  -- README §7.7.6: a female coach or female attendant must be present for girls' batches.
  female_staff_confirmed boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (age_max >= age_min),
  check (not girls_only or female_staff_confirmed)
);

create table public.batch_schedule (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.batches (id) on delete cascade,
  resource_id uuid not null references public.resources (id) on delete restrict,
  day_of_week integer not null check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  valid_from date not null default current_date,
  valid_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from)
);

create index batch_schedule_batch_idx on public.batch_schedule (batch_id);

create or replace function private.batches_require_verified_coach()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_active and new.coach_id is not null and not private.is_verified_coach(new.coach_id) then
    perform public.app_error('coach_not_verified');
  end if;
  return new;
end;
$$;

create trigger batches_require_verified_coach before insert or update on public.batches
  for each row execute function private.batches_require_verified_coach();

-- Batch schedule -> resource_blocks (source 'batch') for the next N days, so the same
-- non-overlap rules keep public bookings out (README §7.7). Strict mode raises on conflicts.
create or replace function private.sync_schedule_blocks(_schedule_id uuid, _strict boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.batch_schedule;
  b public.batches;
  tz text;
  today date;
  horizon date;
  d date;
  made integer := 0;
begin
  delete from public.resource_blocks
  where source = 'batch' and source_ref = _schedule_id and lower(time_range) > now();

  select * into s from public.batch_schedule where id = _schedule_id;
  if not found then
    return 0;
  end if;
  select * into b from public.batches where id = s.batch_id;
  if not b.is_active then
    return 0;
  end if;

  tz := public.resource_timezone(s.resource_id);
  today := (now() at time zone tz)::date;
  horizon := today + public.setting_int('academy.block_horizon_days');
  for d in
    select g::date from generate_series(
      greatest(today, s.valid_from), least(horizon, coalesce(s.valid_to, horizon)), interval '1 day') g
    where extract(dow from g) = s.day_of_week
  loop
    continue when (d + s.start_time) at time zone tz <= now();
    begin
      insert into public.resource_blocks (resource_id, time_range, reason, source, source_ref)
      values (s.resource_id,
              tstzrange((d + s.start_time) at time zone tz, (d + s.end_time) at time zone tz),
              b.name_en, 'batch', s.id);
      made := made + 1;
    exception when exclusion_violation then
      if _strict then
        raise;
      end if;
    end;
  end loop;
  return made;
end;
$$;

create or replace function private.batch_schedule_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.resource_blocks
    where source = 'batch' and source_ref = old.id and lower(time_range) > now();
    return null;
  end if;
  perform private.sync_schedule_blocks(new.id, true);
  return null;
end;
$$;

create trigger batch_schedule_sync after insert or update or delete on public.batch_schedule
  for each row execute function private.batch_schedule_sync();

create or replace function private.batches_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
begin
  for s in select id from public.batch_schedule where batch_id = new.id loop
    perform private.sync_schedule_blocks(s.id, true);
  end loop;
  return null;
end;
$$;

create trigger batches_sync after update of is_active, name_en on public.batches
  for each row execute function private.batches_sync();

-- Daily: extend blocks to the horizon; days already taken by bookings are skipped, not failed.
create or replace function public.extend_batch_blocks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  total integer := 0;
  s record;
begin
  for s in
    select bs.id from public.batch_schedule bs join public.batches b on b.id = bs.batch_id
    where b.is_active
  loop
    total := total + private.sync_schedule_blocks(s.id, false);
  end loop;
  return total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Enrolment and fees
-- ---------------------------------------------------------------------------

create table public.enrolments (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.batches (id) on delete restrict,
  child_id uuid not null references public.children (id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled', 'completed')),
  start_date date not null,
  end_date date,
  school_id uuid references public.schools (id) on delete set null,
  discount_percent integer not null default 0 check (discount_percent between 0 and 100),
  fee_paise integer not null check (fee_paise >= 0),
  consent_version text not null,
  consent_signed_at timestamptz not null,
  consent_signed_by uuid not null references public.profiles (id) on delete restrict,
  photo_consent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index enrolments_one_active on public.enrolments (batch_id, child_id)
  where status in ('active', 'paused');
create index enrolments_child_idx on public.enrolments (child_id);

create table public.fee_invoices (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.enrolments (id) on delete restrict,
  period_start date not null,
  period_end date not null,
  due_date date not null,
  amount_paise integer not null check (amount_paise >= 0),
  paid_paise integer not null default 0 check (paid_paise >= 0),
  waived boolean not null default false,
  status text generated always as (
    case when waived then 'waived'
         when paid_paise >= amount_paise then 'paid'
         when paid_paise > 0 then 'partial'
         else 'due' end
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (enrolment_id, period_start),
  check (paid_paise <= amount_paise)
);

alter table public.payments
  add column fee_invoice_id uuid references public.fee_invoices (id) on delete restrict,
  add constraint payments_enrolment_fk foreign key (enrolment_id)
    references public.enrolments (id) on delete restrict;

create index payments_fee_invoice_idx on public.payments (fee_invoice_id) where fee_invoice_id is not null;

-- Monthly invoice for the calendar month containing _day (no proration in v1).
create or replace function private.ensure_invoice(_enrolment_id uuid, _day date)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  e public.enrolments;
  month_start date := date_trunc('month', _day)::date;
  invoice_id uuid;
begin
  select * into e from public.enrolments where id = _enrolment_id;
  insert into public.fee_invoices (enrolment_id, period_start, period_end, due_date, amount_paise)
  values (e.id, month_start, (month_start + interval '1 month - 1 day')::date,
          greatest(month_start + public.setting_int('academy.fee_due_day') - 1, _day), e.fee_paise)
  on conflict (enrolment_id, period_start) do nothing
  returning id into invoice_id;
  return invoice_id;
end;
$$;

create or replace function public.enrol_child(
  _batch_id uuid,
  _child_id uuid,
  _school_code text,
  _consent_version text,
  _photo_consent boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.children;
  b public.batches;
  sch public.schools;
  today date := private.local_today();
  child_age integer;
  discount integer := 0;
  new_id uuid;
begin
  select * into c from public.children where id = _child_id and parent_id = uid;
  if not found then
    perform public.app_error('forbidden');
  end if;
  if _consent_version is distinct from
     (select value #>> '{}' from public.app_settings where key = 'academy.consent_version') then
    perform public.app_error('consent_required');
  end if;
  select * into b from public.batches where id = _batch_id and is_active for update;
  if not found then
    perform public.app_error('batch_unavailable');
  end if;
  child_age := extract(year from age(today, c.dob))::integer;
  if child_age not between b.age_min and b.age_max or (b.girls_only and c.gender is distinct from 'female') then
    perform public.app_error('batch_not_eligible');
  end if;
  if exists (select 1 from public.enrolments where batch_id = b.id and child_id = c.id
             and status in ('active', 'paused')) then
    perform public.app_error('already_enrolled');
  end if;
  if (select count(*) from public.enrolments where batch_id = b.id and status in ('active', 'paused'))
     >= b.capacity then
    perform public.app_error('batch_full');
  end if;

  if nullif(btrim(_school_code), '') is not null then
    select * into sch from public.schools where code = upper(btrim(_school_code)) and is_active;
    if not found then
      perform public.app_error('school_code_invalid');
    end if;
    discount := sch.discount_percent;
  end if;
  -- Sibling and school discounts do not stack; the larger one applies.
  if exists (
    select 1 from public.enrolments e join public.children o on o.id = e.child_id
    where o.parent_id = uid and o.id <> c.id and e.status = 'active'
  ) then
    discount := greatest(discount, public.setting_int('academy.sibling_discount_percent'));
  end if;

  insert into public.enrolments (batch_id, child_id, start_date, school_id, discount_percent,
    fee_paise, consent_version, consent_signed_at, consent_signed_by, photo_consent)
  values (b.id, c.id, today, sch.id, discount, b.monthly_fee_paise * (100 - discount) / 100,
    _consent_version, now(), uid, coalesce(_photo_consent, false))
  returning id into new_id;
  perform private.ensure_invoice(new_id, today);
  return new_id;
end;
$$;

create or replace function public.cancel_enrolment(_enrolment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.enrolments e set status = 'cancelled', end_date = private.local_today()
  where e.id = _enrolment_id and e.status in ('active', 'paused')
    and (public.has_role(auth.uid(), 'admin') or exists (
      select 1 from public.children c where c.id = e.child_id and c.parent_id = auth.uid()));
  if not found then
    perform public.app_error('forbidden');
  end if;
end;
$$;

-- Applies money to an invoice; anything beyond the outstanding amount goes to the wallet.
create or replace function private.apply_fee_payment(_invoice_id uuid, _amount integer, _payment_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  inv public.fee_invoices;
  parent uuid;
  applied integer;
begin
  select * into inv from public.fee_invoices where id = _invoice_id for update;
  applied := least(_amount, greatest(inv.amount_paise - inv.paid_paise, 0));
  update public.fee_invoices set paid_paise = paid_paise + applied where id = inv.id;
  if _amount > applied then
    select c.parent_id into parent from public.enrolments e join public.children c on c.id = e.child_id
    where e.id = inv.enrolment_id;
    perform public.wallet_post(parent, _amount - applied, 'refund', 'payment', _payment_id);
    return 'excess_to_wallet';
  end if;
  return 'paid';
end;
$$;

create or replace function private.payable_invoice(_invoice_id uuid, _amount integer, _owner_only boolean)
returns public.fee_invoices
language plpgsql
set search_path = ''
as $$
declare
  inv public.fee_invoices;
begin
  select i.* into inv from public.fee_invoices i
  join public.enrolments e on e.id = i.enrolment_id
  join public.children c on c.id = e.child_id
  where i.id = _invoice_id and (not _owner_only or c.parent_id = auth.uid());
  if not found then
    perform public.app_error('forbidden');
  end if;
  if inv.waived or _amount is null or _amount < 1 or _amount > inv.amount_paise - inv.paid_paise then
    perform public.app_error('invalid_amount');
  end if;
  return inv;
end;
$$;

create or replace function public.pay_fee_with_wallet(_invoice_id uuid, _amount integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.fee_invoices := private.payable_invoice(_invoice_id, _amount, true);
  payment_id uuid;
begin
  perform public.wallet_post(auth.uid(), -_amount, 'academy_fee', 'fee_invoice', inv.id);
  insert into public.payments
    (enrolment_id, fee_invoice_id, user_id, amount_paise, method, status, idempotency_key)
  values (inv.enrolment_id, inv.id, auth.uid(), _amount, 'wallet', 'paid', 'wallet:f:' || gen_random_uuid())
  returning id into payment_id;
  return private.apply_fee_payment(inv.id, _amount, payment_id);
end;
$$;

create or replace function public.prepare_fee_payment(_invoice_id uuid, _amount integer)
returns table (payment_id uuid, amount_paise integer, razorpay_order_id text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  inv public.fee_invoices := private.payable_invoice(_invoice_id, _amount, true);
  p public.payments;
begin
  select * into p from public.payments
  where fee_invoice_id = inv.id and method = 'razorpay' and status = 'created' and amount_paise = _amount
  order by created_at desc limit 1;
  if not found then
    insert into public.payments
      (enrolment_id, fee_invoice_id, user_id, amount_paise, method, status, idempotency_key)
    values (inv.enrolment_id, inv.id, auth.uid(), _amount, 'razorpay', 'created',
            'rzp:f:' || inv.id || ':' || gen_random_uuid())
    returning * into p;
  end if;
  return query select p.id, p.amount_paise, p.razorpay_order_id;
end;
$$;

create or replace function public.record_fee_at_counter(
  _invoice_id uuid,
  _amount integer,
  _method text,
  _idempotency_key text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.fee_invoices;
  session_id uuid;
  payment_id uuid;
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  if exists (select 1 from public.payments where idempotency_key = 'fee:' || _idempotency_key) then
    return 'duplicate';
  end if;
  if _method not in ('cash', 'upi_counter') then
    perform public.app_error('invalid_input');
  end if;
  inv := private.payable_invoice(_invoice_id, _amount, false);
  if _method = 'cash' then
    select id into session_id from public.cash_sessions where opened_by = auth.uid() and closed_at is null;
    if session_id is null then
      perform public.app_error('no_open_cash_session');
    end if;
  end if;
  insert into public.payments (enrolment_id, fee_invoice_id, user_id, amount_paise, method, status,
    idempotency_key, received_by, cash_session_id)
  select inv.enrolment_id, inv.id, c.parent_id, _amount, _method, 'paid', 'fee:' || _idempotency_key,
         auth.uid(), session_id
  from public.enrolments e join public.children c on c.id = e.child_id where e.id = inv.enrolment_id
  returning id into payment_id;
  return private.apply_fee_payment(inv.id, _amount, payment_id);
end;
$$;

-- Staff counter: open invoices for a parent's mobile number.
create or replace function public.find_due_invoices(_parent_phone text)
returns table (
  invoice_id uuid,
  child_name text,
  batch_en text,
  batch_hi text,
  period_start date,
  amount_paise integer,
  paid_paise integer,
  due_date date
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
  select i.id, c.full_name, b.name_en, b.name_hi, i.period_start, i.amount_paise, i.paid_paise, i.due_date
  from public.fee_invoices i
  join public.enrolments e on e.id = i.enrolment_id
  join public.children c on c.id = e.child_id
  join public.batches b on b.id = e.batch_id
  join public.profiles p on p.id = c.parent_id
  where p.phone = _parent_phone and i.status in ('due', 'partial')
  order by i.due_date;
end;
$$;

-- Phase 4 webhook confirmation, extended to academy fee payments.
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
  if p.fee_invoice_id is not null then
    return private.apply_fee_payment(p.fee_invoice_id, p.amount_paise, p.id);
  end if;
  if p.membership_id is not null then
    return private.activate_membership(p.membership_id, p.id);
  end if;
  return public.settle_booking_payment(p.booking_id, p.amount_paise);
end;
$$;

-- ---------------------------------------------------------------------------
-- Attendance, child QR, pickup, incidents
-- ---------------------------------------------------------------------------

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.enrolments (id) on delete cascade,
  session_date date not null,
  status text not null check (status in ('present', 'late', 'absent', 'excused')),
  marked_by uuid references public.profiles (id) on delete set null,
  marked_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 500),
  picked_up_by uuid references public.authorised_guardians (id) on delete set null,
  picked_up_at timestamptz,
  pickup_verified_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (enrolment_id, session_date)
);

create table public.incident_log (
  id uuid primary key default gen_random_uuid(),
  child_id uuid references public.children (id) on delete set null,
  enrolment_id uuid references public.enrolments (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  description text not null check (char_length(btrim(description)) between 5 and 2000),
  severity text not null check (severity in ('low', 'medium', 'high')),
  reported_by uuid references public.profiles (id) on delete set null,
  parent_notified_at timestamptz,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Coach of the batch (verified), front-desk staff, or admin.
create or replace function private.can_coach(_batch_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.is_staff() or exists (
    select 1 from public.batches b
    where b.id = _batch_id and b.coach_id = auth.uid() and private.is_verified_coach(auth.uid())
  )
$$;

create or replace function private.queue_child_notification(
  _enrolment_id uuid,
  _template text,
  _dedupe_key text,
  _extra jsonb default '{}'
)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications (user_id, phone, template, locale, payload, dedupe_key)
  select p.id, p.phone, _template, p.locale,
         jsonb_build_object(
           'child_name', c.full_name,
           'batch_en', b.name_en,
           'batch_hi', b.name_hi,
           'at', now(),
           'time_zone', (select v.timezone from public.venues v limit 1)
         ) || _extra,
         _dedupe_key
  from public.enrolments e
  join public.children c on c.id = e.child_id
  join public.batches b on b.id = e.batch_id
  join public.profiles p on p.id = c.parent_id
  where e.id = _enrolment_id and p.phone is not null
  on conflict (dedupe_key) where dedupe_key is not null do nothing
$$;

-- Coach mode: mark attendance for a session within the last week; parents get WhatsApp.
create or replace function public.mark_attendance(
  _enrolment_id uuid,
  _session_date date,
  _status text,
  _note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.enrolments;
  today date := private.local_today();
  att_id uuid;
begin
  select * into e from public.enrolments where id = _enrolment_id;
  if not found or not private.can_coach(e.batch_id) then
    perform public.app_error('forbidden');
  end if;
  if e.status <> 'active' or _session_date is null or _session_date > today
     or _session_date < today - 7 or _session_date < e.start_date
     or not exists (select 1 from public.batch_schedule s where s.batch_id = e.batch_id
                    and s.day_of_week = extract(dow from _session_date)
                    and _session_date >= s.valid_from
                    and (s.valid_to is null or _session_date <= s.valid_to)) then
    perform public.app_error('no_session');
  end if;
  if _status not in ('present', 'late', 'absent', 'excused') then
    perform public.app_error('invalid_input');
  end if;

  insert into public.attendance (enrolment_id, session_date, status, marked_by, note)
  values (e.id, _session_date, _status, auth.uid(), nullif(btrim(_note), ''))
  on conflict (enrolment_id, session_date) do update
    set status = excluded.status, marked_by = excluded.marked_by, marked_at = now(),
        note = coalesce(excluded.note, public.attendance.note)
  returning id into att_id;

  if _session_date = today and _status in ('present', 'late') then
    perform private.queue_child_notification(e.id, 'academy_checked_in', 'att:in:' || att_id);
  elsif _session_date = today and _status = 'absent' then
    perform private.queue_child_notification(e.id, 'academy_absent', 'att:abs:' || att_id);
  end if;
  return att_id;
end;
$$;

-- Permanent child QR per enrolment (README §7.7); revoked when the enrolment ends.
create or replace function public.issue_child_token(_enrolment_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.enrolments;
  body text;
begin
  select e2.* into e from public.enrolments e2 join public.children c on c.id = e2.child_id
  where e2.id = _enrolment_id and (c.parent_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
  if not found then
    perform public.app_error('forbidden');
  end if;
  body := private.b64url(convert_to(
    jsonb_build_object('eid', e.id, 'cid', e.child_id, 't', 'child', 'v', 1)::text, 'utf8'));
  return body || '.' || private.sign_checkin(body);
end;
$$;

create or replace function public.scan_child_token(_token text)
returns table (attendance_id uuid, enrolment_id uuid, child_name text, batch_en text, batch_hi text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  parts text[] := string_to_array(coalesce(btrim(_token), ''), '.');
  payload jsonb;
  eid uuid;
  att uuid;
begin
  if array_length(parts, 1) = 2 and parts[2] = private.sign_checkin(parts[1]) then
    begin
      payload := convert_from(private.b64url_decode(parts[1]), 'utf8')::jsonb;
      if payload ->> 't' = 'child' and payload ->> 'v' = '1' then
        eid := (payload ->> 'eid')::uuid;
      end if;
    exception when others then
      eid := null;
    end;
  end if;
  if eid is null then
    perform public.app_error('invalid_token');
  end if;
  att := public.mark_attendance(eid, private.local_today(), 'present');
  return query
  select att, e.id, c.full_name, b.name_en, b.name_hi
  from public.enrolments e join public.children c on c.id = e.child_id join public.batches b on b.id = e.batch_id
  where e.id = eid;
end;
$$;

-- Pickup control (README §7.7.5): only a listed guardian of this child.
create or replace function public.record_pickup(_attendance_id uuid, _guardian_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.attendance;
  e public.enrolments;
  g public.authorised_guardians;
begin
  select * into a from public.attendance where id = _attendance_id for update;
  select * into e from public.enrolments where id = a.enrolment_id;
  if a.id is null or not private.can_coach(e.batch_id) then
    perform public.app_error('forbidden');
  end if;
  select * into g from public.authorised_guardians where id = _guardian_id and child_id = e.child_id;
  if not found then
    perform public.app_error('guardian_not_authorised');
  end if;
  if a.status not in ('present', 'late') or a.picked_up_at is not null then
    perform public.app_error('invalid_input');
  end if;
  update public.attendance
     set picked_up_by = g.id, picked_up_at = now(), pickup_verified_by = auth.uid()
   where id = a.id;
  perform private.queue_child_notification(e.id, 'academy_pickup', 'pick:' || a.id,
    jsonb_build_object('guardian_name', g.name));
end;
$$;

create or replace function public.report_incident(
  _enrolment_id uuid,
  _description text,
  _severity text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.enrolments;
  new_id uuid;
begin
  select * into e from public.enrolments where id = _enrolment_id;
  if not found or not private.can_coach(e.batch_id) then
    perform public.app_error('forbidden');
  end if;
  insert into public.incident_log (child_id, enrolment_id, description, severity, reported_by, parent_notified_at)
  values (e.child_id, e.id, btrim(_description), _severity, auth.uid(), now())
  returning id into new_id;
  perform private.queue_child_notification(e.id, 'academy_incident', 'inc:' || new_id);
  return new_id;
end;
$$;

-- Coach mode roster for one session.
create or replace function public.coach_roster(_batch_id uuid, _session_date date)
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
         coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'relation', g.relation,
                   'phone', g.phone) order by g.name)
                   from public.authorised_guardians g where g.child_id = c.id), '[]')
  from public.enrolments e
  join public.children c on c.id = e.child_id
  left join public.attendance a on a.enrolment_id = e.id and a.session_date = _session_date
  where e.batch_id = _batch_id and e.status = 'active' and e.start_date <= _session_date
  order by c.full_name;
end;
$$;

-- Daily: invoices for the current month and fee-due reminders on the due date.
create or replace function public.generate_fee_invoices()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := private.local_today();
  made integer := 0;
  e record;
  inv record;
begin
  for e in select id from public.enrolments where status = 'active' loop
    if private.ensure_invoice(e.id, today) is not null then
      made := made + 1;
    end if;
  end loop;
  for inv in
    select id, enrolment_id, amount_paise - paid_paise as outstanding, due_date
    from public.fee_invoices where status in ('due', 'partial') and due_date = today
  loop
    perform private.queue_child_notification(inv.enrolment_id, 'academy_fee_due', 'fee:' || inv.id,
      jsonb_build_object('amount_paise', inv.outstanding, 'due_date', inv.due_date));
  end loop;
  return made;
end;
$$;

-- ---------------------------------------------------------------------------
-- Timestamps, audit, schedules
-- ---------------------------------------------------------------------------

create trigger children_set_updated_at before update on public.children
  for each row execute function public.set_updated_at();
create trigger schools_set_updated_at before update on public.schools
  for each row execute function public.set_updated_at();
create trigger coach_verifications_set_updated_at before update on public.coach_verifications
  for each row execute function public.set_updated_at();
create trigger batches_set_updated_at before update on public.batches
  for each row execute function public.set_updated_at();
create trigger batch_schedule_set_updated_at before update on public.batch_schedule
  for each row execute function public.set_updated_at();
create trigger enrolments_set_updated_at before update on public.enrolments
  for each row execute function public.set_updated_at();
create trigger fee_invoices_set_updated_at before update on public.fee_invoices
  for each row execute function public.set_updated_at();
create trigger attendance_set_updated_at before update on public.attendance
  for each row execute function public.set_updated_at();
create trigger incident_log_set_updated_at before update on public.incident_log
  for each row execute function public.set_updated_at();
create trigger batches_audit after insert or update or delete on public.batches
  for each row execute function public.audit_row_change();
create trigger schools_audit after insert or update or delete on public.schools
  for each row execute function public.audit_row_change();
create trigger coach_verifications_audit after insert or update or delete on public.coach_verifications
  for each row execute function public.audit_row_change();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('extend-batch-blocks', '15 0 * * *', 'select public.extend_batch_blocks()');
    perform cron.schedule('academy-fees', '30 3 * * *', 'select public.generate_fee_invoices()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------

alter table public.children enable row level security;
alter table public.authorised_guardians enable row level security;
alter table public.schools enable row level security;
alter table public.coach_verifications enable row level security;
alter table public.batches enable row level security;
alter table public.batch_schedule enable row level security;
alter table public.enrolments enable row level security;
alter table public.fee_invoices enable row level security;
alter table public.attendance enable row level security;
alter table public.incident_log enable row level security;

create or replace function private.is_parent_of(_child_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.children c where c.id = _child_id and c.parent_id = auth.uid())
$$;

create or replace function private.coaches_child(_child_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.enrolments e join public.batches b on b.id = e.batch_id
    where e.child_id = _child_id and e.status in ('active', 'paused') and b.coach_id = auth.uid()
  ) and private.is_verified_coach(auth.uid())
$$;

-- RLS helpers run as their owner so policies do not recurse through children/enrolments RLS.
alter function private.is_parent_of(uuid) security definer;
alter function private.coaches_child(uuid) security definer;
alter function private.is_staff() security definer;
grant usage on schema private to authenticated;
grant execute on function private.is_parent_of(uuid), private.coaches_child(uuid), private.is_staff()
  to authenticated;

grant select, insert, delete on public.children to authenticated;
grant update (full_name, dob, gender, school, emergency_contact, medical_notes, photo_url)
  on public.children to authenticated;
grant select, insert, delete on public.authorised_guardians to authenticated;
grant select, insert, update on public.schools, public.batches, public.batch_schedule to authenticated;
grant delete on public.batch_schedule to authenticated;
grant select on public.batches, public.batch_schedule to anon;
grant select, insert, update on public.coach_verifications to authenticated;
grant select on public.enrolments, public.fee_invoices, public.attendance, public.incident_log to authenticated;
grant update (waived) on public.fee_invoices to authenticated;
grant update (reviewed_by, reviewed_at) on public.incident_log to authenticated;

create policy "children: parent, coach, admin read" on public.children for select to authenticated
  using (parent_id = (select auth.uid()) or private.coaches_child(id)
         or public.has_role((select auth.uid()), 'admin'));
create policy "children: parent inserts" on public.children for insert to authenticated
  with check (parent_id = (select auth.uid()));
create policy "children: parent updates" on public.children for update to authenticated
  using (parent_id = (select auth.uid())) with check (parent_id = (select auth.uid()));
create policy "children: parent deletes" on public.children for delete to authenticated
  using (parent_id = (select auth.uid()));

create policy "guardians: parent, coach, admin read" on public.authorised_guardians for select
  to authenticated
  using (private.is_parent_of(child_id) or private.coaches_child(child_id)
         or public.has_role((select auth.uid()), 'admin'));
create policy "guardians: parent inserts" on public.authorised_guardians for insert to authenticated
  with check (private.is_parent_of(child_id));
create policy "guardians: parent deletes" on public.authorised_guardians for delete to authenticated
  using (private.is_parent_of(child_id));

create policy "schools: admin" on public.schools for all to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "coach_verifications: own or admin read" on public.coach_verifications for select
  to authenticated
  using (coach_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));
create policy "coach_verifications: own or admin insert" on public.coach_verifications for insert
  to authenticated
  with check ((coach_id = (select auth.uid()) and public.has_role((select auth.uid()), 'coach'))
              or public.has_role((select auth.uid()), 'admin'));
create policy "coach_verifications: own or admin update" on public.coach_verifications for update
  to authenticated
  using (coach_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'))
  with check (coach_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));

create policy "batches: anon reads active" on public.batches for select to anon using (is_active);
create policy "batches: users read active, admin all" on public.batches for select to authenticated
  using (is_active or coach_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));
create policy "batches: admin inserts" on public.batches for insert to authenticated
  with check (public.has_role((select auth.uid()), 'admin'));
create policy "batches: admin updates" on public.batches for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "batch_schedule: public read" on public.batch_schedule for select to anon, authenticated
  using (true);
create policy "batch_schedule: admin inserts" on public.batch_schedule for insert to authenticated
  with check (public.has_role((select auth.uid()), 'admin'));
create policy "batch_schedule: admin updates" on public.batch_schedule for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));
create policy "batch_schedule: admin deletes" on public.batch_schedule for delete to authenticated
  using (public.has_role((select auth.uid()), 'admin'));

create policy "enrolments: parent, coach, staff, admin" on public.enrolments for select to authenticated
  using (private.is_parent_of(child_id) or private.coaches_child(child_id) or private.is_staff());

create policy "fee_invoices: parent, staff, admin" on public.fee_invoices for select to authenticated
  using (private.is_staff() or exists (
    select 1 from public.enrolments e where e.id = enrolment_id and private.is_parent_of(e.child_id)));
create policy "fee_invoices: admin waives" on public.fee_invoices for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

create policy "attendance: parent, coach, admin" on public.attendance for select to authenticated
  using (exists (
    select 1 from public.enrolments e where e.id = enrolment_id
      and (private.is_parent_of(e.child_id) or private.coaches_child(e.child_id)
           or public.has_role((select auth.uid()), 'admin'))));

create policy "incident_log: admin, reporter, parent" on public.incident_log for select to authenticated
  using (public.has_role((select auth.uid()), 'admin') or reported_by = (select auth.uid())
         or (child_id is not null and private.is_parent_of(child_id)));
create policy "incident_log: admin reviews" on public.incident_log for update to authenticated
  using (public.has_role((select auth.uid()), 'admin'))
  with check (public.has_role((select auth.uid()), 'admin'));

revoke execute on all functions in schema public from public;

grant execute on function
  public.enrol_child(uuid, uuid, text, text, boolean),
  public.cancel_enrolment(uuid),
  public.pay_fee_with_wallet(uuid, integer),
  public.prepare_fee_payment(uuid, integer),
  public.record_fee_at_counter(uuid, integer, text, text),
  public.find_due_invoices(text),
  public.mark_attendance(uuid, date, text, text),
  public.issue_child_token(uuid),
  public.scan_child_token(text),
  public.record_pickup(uuid, uuid),
  public.report_incident(uuid, text, text),
  public.coach_roster(uuid, date)
  to authenticated;

grant execute on function
  public.extend_batch_blocks(),
  public.generate_fee_invoices()
  to service_role;
