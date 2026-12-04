-- Member pass (README §11 "Members"): a QR that changes every minute so a screenshot cannot be
-- shared. Staff scan it to see that the membership is valid today; court time still needs a
-- booking.

insert into public.app_settings (key, value) values ('membership.pass_seconds', '60');

create or replace function public.issue_member_pass()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  body text;
begin
  if uid is null or (private.membership_on(uid, private.local_today())).id is null then
    perform public.app_error('forbidden');
  end if;
  body := private.b64url(convert_to(jsonb_build_object(
    't', 'member', 'v', 1, 'uid', uid,
    'exp', floor(extract(epoch from now()))::bigint + public.setting_int('membership.pass_seconds')
  )::text, 'utf8'));
  return body || '.' || private.sign_checkin(body);
end;
$$;

create or replace function public.verify_member_pass(_token text)
returns table (
  valid boolean,
  full_name text,
  plan_en text,
  plan_hi text,
  end_date date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(coalesce(btrim(_token), ''), '.');
  payload jsonb;
  uid uuid;
  m public.memberships;
begin
  if not private.is_staff() then
    perform public.app_error('forbidden');
  end if;
  if array_length(parts, 1) = 2 and parts[2] = private.sign_checkin(parts[1]) then
    begin
      payload := convert_from(private.b64url_decode(parts[1]), 'utf8')::jsonb;
      if payload ->> 't' = 'member' and payload ->> 'v' = '1'
         and (payload ->> 'exp')::bigint > floor(extract(epoch from now())) then
        uid := (payload ->> 'uid')::uuid;
      end if;
    exception when others then
      uid := null;
    end;
  end if;
  if uid is null then
    perform public.app_error('invalid_token');
  end if;
  m := private.membership_on(uid, private.local_today());
  return query
  select m.id is not null, p.full_name, pl.name_en, pl.name_hi, m.end_date
  from public.profiles p
  left join public.membership_plans pl on pl.id = m.plan_id
  where p.id = uid;
end;
$$;

revoke execute on all functions in schema public from public;
grant execute on function public.issue_member_pass(), public.verify_member_pass(text)
  to authenticated;
