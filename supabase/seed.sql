-- Local development seed (README §15). 1 admin, 1 staff, 2 customers, 1 verified coach.
-- Sign in locally with these phones and OTP 123456 (see config.toml [auth.sms.test_otp]).

insert into auth.users (
  instance_id, id, aud, role, phone, phone_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
values
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', '919000000001', now(),
   '{"provider":"phone","providers":["phone"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', '919000000002', now(),
   '{"provider":"phone","providers":["phone"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', '919000000003', now(),
   '{"provider":"phone","providers":["phone"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', '919000000004', now(),
   '{"provider":"phone","providers":["phone"]}', '{}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', '919000000005', now(),
   '{"provider":"phone","providers":["phone"]}', '{}', now(), now(), '', '', '', '');

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'phone', u.phone), 'phone', now(), now(), now()
from auth.users u
where u.id::text like 'a0000000-0000-4000-8000-00000000000_';

update public.profiles p
set full_name = v.full_name
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'Venue Admin'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'Front Desk'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, 'Customer One'),
  ('a0000000-0000-4000-8000-000000000004'::uuid, 'Customer Two'),
  ('a0000000-0000-4000-8000-000000000005'::uuid, 'Coach Priya')
) as v(id, full_name)
where p.id = v.id;

insert into public.user_roles (user_id, role) values
  ('a0000000-0000-4000-8000-000000000001', 'admin'),
  ('a0000000-0000-4000-8000-000000000002', 'staff'),
  ('a0000000-0000-4000-8000-000000000005', 'coach');

-- Catalogue (README §15): badminton, 4 courts, 06:00-22:00 daily, peak 17-20 and off-peak both ₹300.
insert into public.sports (id, venue_id, slug, name_en, name_hi, slot_minutes, sort_order) values
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1',
   'badminton', 'Badminton', 'बैडमिंटन', 60, 1);

insert into public.resources (id, sport_id, name_en, name_hi, sort_order)
select
  ('c0000000-0000-4000-8000-00000000000' || n)::uuid,
  'b0000000-0000-4000-8000-000000000001',
  'Court ' || n,
  'कोर्ट ' || n,
  n
from generate_series(1, 4) as n;

insert into public.operating_hours (sport_id, day_of_week, open_time, close_time)
select 'b0000000-0000-4000-8000-000000000001', d, '06:00', '22:00'
from generate_series(0, 6) as d;

insert into public.pricing_rules (sport_id, start_time, end_time, daypart, price_paise) values
  ('b0000000-0000-4000-8000-000000000001', '06:00', '22:00', 'offpeak', 30000),
  ('b0000000-0000-4000-8000-000000000001', '17:00', '20:00', 'peak', 30000);

-- Starting membership plans cover badminton only; the Super plan (sports null) covers all.
update public.membership_plans
set sports = array['b0000000-0000-4000-8000-000000000001'::uuid]
where code in ('monthly', 'quarterly', 'half_yearly', 'yearly');

-- Phase 6 sports (local demo values; real counts, hours and prices are set in admin).
insert into public.sports (id, venue_id, slug, name_en, name_hi, slot_minutes, sort_order, booking_mode) values
  ('b0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1',
   'table_tennis', 'Table tennis', 'टेबल टेनिस', 30, 2, 'exclusive'),
  ('b0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1',
   'snooker', 'Snooker', 'स्नूकर', 60, 3, 'exclusive'),
  ('b0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1',
   'air_hockey', 'Air hockey', 'एयर हॉकी', 15, 4, 'exclusive'),
  ('b0000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-0000000000a1',
   'box_turf', 'Box turf (cricket/football)', 'बॉक्स टर्फ (क्रिकेट/फ़ुटबॉल)', 60, 5, 'exclusive'),
  ('b0000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-0000000000a1',
   'swimming', 'Swimming', 'तैराकी', 45, 6, 'capacity');

insert into public.resources (id, sport_id, name_en, name_hi, capacity, sort_order) values
  ('d0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'Table 1', 'टेबल 1', 1, 1),
  ('d0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'Table 2', 'टेबल 2', 1, 2),
  ('d0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000003', 'Snooker table 1', 'स्नूकर टेबल 1', 1, 1),
  ('d0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000004', 'Air hockey', 'एयर हॉकी', 1, 1),
  ('d0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000005', 'Turf A', 'टर्फ A', 1, 1),
  ('d0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000006', 'Pool', 'पूल', 25, 1);

insert into public.operating_hours (sport_id, day_of_week, open_time, close_time)
select s.id, d, s.open_time, s.close_time
from (values
  ('b0000000-0000-4000-8000-000000000002'::uuid, time '08:00', time '22:00'),
  ('b0000000-0000-4000-8000-000000000003'::uuid, time '10:00', time '22:00'),
  ('b0000000-0000-4000-8000-000000000004'::uuid, time '10:00', time '22:00'),
  -- Outdoor turf in the evening (README §21: summer heat).
  ('b0000000-0000-4000-8000-000000000005'::uuid, time '16:00', time '23:00'),
  ('b0000000-0000-4000-8000-000000000006'::uuid, time '06:00', time '21:00')
) as s(id, open_time, close_time)
cross join generate_series(0, 6) as d;

insert into public.pricing_rules (sport_id, start_time, end_time, daypart, price_paise) values
  ('b0000000-0000-4000-8000-000000000002', '08:00', '22:00', 'offpeak', 10000),
  ('b0000000-0000-4000-8000-000000000003', '10:00', '22:00', 'offpeak', 20000),
  ('b0000000-0000-4000-8000-000000000004', '10:00', '22:00', 'offpeak', 5000),
  ('b0000000-0000-4000-8000-000000000005', '16:00', '23:00', 'offpeak', 80000),
  ('b0000000-0000-4000-8000-000000000005', '17:00', '20:00', 'peak', 100000),
  -- Swimming: price per seat per session.
  ('b0000000-0000-4000-8000-000000000006', '06:00', '21:00', 'offpeak', 15000);

insert into public.session_schedule (resource_id, day_of_week, start_time, end_time, capacity, audience, lifeguard_name, valid_from)
select 'd0000000-0000-4000-8000-000000000006', d, s.start_time, s.end_time, s.capacity, s.audience, 'Ramesh (local)', current_date
from (values
  (time '06:00', time '06:45', 20, 'adults'),
  (time '07:00', time '07:45', 20, 'all'),
  (time '17:00', time '17:45', 15, 'kids'),
  (time '18:00', time '18:45', 15, 'women')
) as s(start_time, end_time, capacity, audience)
cross join generate_series(0, 6) as d;

-- Local-only verified coach (placeholder document links) so academy batches can be created.
insert into public.coach_verifications (coach_id, id_proof_url, address_proof_url,
  police_verification_url, "references", code_of_conduct_signed_at, status, expires_at)
values ('a0000000-0000-4000-8000-000000000005', 'local://id', 'local://address', 'local://police',
  '[{"name": "Ref One"}, {"name": "Ref Two"}]', now(), 'approved', current_date + 365);
