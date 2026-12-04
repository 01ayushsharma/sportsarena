-- Phase 7: public contact details for the website footer/contact page, and account deletion on
-- request (README §13, DPDP Act). Financial records are kept but no longer linked to a person.

alter table public.venues
  add column address_en text check (address_en is null or char_length(address_en) <= 300),
  add column address_hi text check (address_hi is null or char_length(address_hi) <= 300),
  add column phone text check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$'),
  add column whatsapp text check (whatsapp is null or whatsapp ~ '^\+[1-9][0-9]{7,14}$'),
  add column email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column maps_url text check (maps_url is null or maps_url ~ '^https://');

grant update (address_en, address_hi, phone, whatsapp, email, maps_url) on public.venues
  to authenticated;

-- Anonymises the caller's profile. Refused while anything is still running so nobody loses a paid
-- booking, membership or a child's place by accident. The account-delete Edge Function then
-- soft-deletes the auth user so the phone number can no longer sign in to this profile.
create or replace function public.request_account_deletion()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    perform public.app_error('forbidden');
  end if;
  if exists (
    select 1 from public.bookings b
    where b.user_id = uid
      and (b.status in ('confirmed', 'checked_in')
           or (b.status = 'held' and b.hold_expires_at > now()))
      and upper(b.time_range) > now()
  ) or exists (
    select 1 from public.memberships m
    where m.user_id = uid and m.status = 'active' and m.end_date >= private.local_today()
  ) or exists (
    select 1 from public.enrolments e
    join public.children c on c.id = e.child_id
    where c.parent_id = uid and e.status in ('active', 'paused')
  ) then
    perform public.app_error('account_has_active_items');
  end if;

  delete from public.notifications where user_id = uid and status = 'queued';
  delete from public.authorised_guardians g
  using public.children c where c.id = g.child_id and c.parent_id = uid;
  update public.children
  set full_name = 'Deleted', school = null, medical_notes = null, photo_url = null,
      emergency_contact = '+910000000000'
  where parent_id = uid;
  update public.recurring_slots set is_active = false where user_id = uid;
  update public.profiles
  set full_name = null, phone = null, email = null, dob = null, avatar_url = null,
      status = 'deleted'
  where id = uid;
end;
$$;

revoke execute on all functions in schema public from public;
grant execute on function public.request_account_deletion() to authenticated;
