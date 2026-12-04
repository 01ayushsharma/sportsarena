-- Mobile push notifications (README §12): Expo push tokens per device. The dispatcher sends a
-- push alongside each WhatsApp message to the user's registered devices.

create table public.push_tokens (
  token text primary key check (token ~ '^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  platform text not null check (platform in ('android', 'ios')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index push_tokens_user_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from anon, authenticated;
grant select, delete on public.push_tokens to authenticated;

create policy "push_tokens: own" on public.push_tokens for select to authenticated
  using (user_id = (select auth.uid()));
create policy "push_tokens: delete own" on public.push_tokens for delete to authenticated
  using (user_id = (select auth.uid()));

-- A device that changes hands (sign out, another person signs in) moves to the new user.
create or replace function public.register_push_token(_token text, _platform text)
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
  if _token is null or _token !~ '^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$'
     or _platform not in ('android', 'ios') then
    perform public.app_error('invalid_input');
  end if;
  insert into public.push_tokens (token, user_id, platform)
  values (_token, uid, _platform)
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, last_seen_at = now();
end;
$$;

revoke execute on all functions in schema public from public;
grant execute on function public.register_push_token(text, text) to authenticated;
