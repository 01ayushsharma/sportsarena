begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

-- Fixtures (inserted as postgres; the signup trigger runs).
insert into auth.users (id, aud, role, phone) values
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', '919100000001'),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', '919100000002'),
  ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', '919100000003');

insert into public.user_roles (user_id, role)
values ('10000000-0000-4000-8000-000000000003', 'admin');

-- Schema-wide guarantees
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0,
  'RLS is enabled on every public table'
);

-- Signup trigger
select is(
  (select count(*)::int from public.profiles where id::text like '10000000-%'),
  3,
  'signup trigger creates one profile per auth user'
);

select is(
  (select phone from public.profiles where id = '10000000-0000-4000-8000-000000000001'),
  '+919100000001',
  'profile phone is stored in E.164'
);

select matches(
  (select referral_code from public.profiles where id = '10000000-0000-4000-8000-000000000001'),
  '^[A-HJKMNP-Z2-9]{8}$',
  'referral code is generated from the unambiguous alphabet'
);

select results_eq(
  $$ select role from public.user_roles where user_id = '10000000-0000-4000-8000-000000000001' $$,
  $$ values ('customer'::text) $$,
  'new users get only the customer role'
);

-- has_role()
select ok(public.has_role('10000000-0000-4000-8000-000000000003', 'admin'), 'has_role: admin is admin');
select ok(not public.has_role('10000000-0000-4000-8000-000000000001', 'admin'), 'has_role: customer is not admin');

-- Act as customer 1
set local role authenticated;
set local request.jwt.claims to '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.profiles), 1, 'customer sees only own profile');
select is((select count(*)::int from public.user_roles), 1, 'customer sees only own roles');

update public.profiles set full_name = 'Asha Patil' where id = '10000000-0000-4000-8000-000000000001';
update public.profiles set full_name = 'Not Mine' where id = '10000000-0000-4000-8000-000000000002';

select is(
  (select full_name from public.profiles where id = '10000000-0000-4000-8000-000000000001'),
  'Asha Patil',
  'customer can set own name'
);

select throws_ok(
  $$ update public.profiles set status = 'active' where id = '10000000-0000-4000-8000-000000000001' $$,
  '42501', null, 'customer cannot change own status'
);

select throws_ok(
  $$ update public.profiles set phone = '+919999999999' where id = '10000000-0000-4000-8000-000000000001' $$,
  '42501', null, 'customer cannot change own phone'
);

select throws_ok(
  $$ insert into public.user_roles (user_id, role) values ('10000000-0000-4000-8000-000000000001', 'admin') $$,
  '42501', null, 'customer cannot grant themselves admin'
);

select throws_ok(
  $$ insert into public.profiles (id, referral_code) values (gen_random_uuid(), 'ABCDEFGH') $$,
  '42501', null, 'customer cannot insert profiles directly'
);

-- Anonymous
reset role;
set local role anon;

select throws_ok($$ select 1 from public.profiles $$, '42501', null, 'anon cannot read profiles');

-- Act as admin
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';

select is(
  (select count(*)::int from public.profiles where id::text like '10000000-%'),
  3,
  'admin reads all profiles'
);

select lives_ok(
  $$ insert into public.user_roles (user_id, role) values ('10000000-0000-4000-8000-000000000002', 'staff') $$,
  'admin can grant roles'
);

-- Verify as superuser
reset role;

select is(
  (select full_name from public.profiles where id = '10000000-0000-4000-8000-000000000002'),
  null,
  'customer could not update another profile'
);

select * from finish();
rollback;
