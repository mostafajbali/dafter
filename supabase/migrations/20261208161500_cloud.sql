begin;
create schema if not exists mojital_private;
revoke all on schema mojital_private from public;
create table mojital_private.allowed_users (email text primary key);
create function mojital_private.allowed_user() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from mojital_private.allowed_users
    where email = lower(auth.jwt() ->> 'email')
  );
$$;
revoke all on function mojital_private.allowed_user() from public;
grant usage on schema mojital_private to authenticated;
grant execute on function mojital_private.allowed_user() to authenticated;

create table public.dafter_cloud_backups (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object' and payload ?& array['version','salt','iv','ciphertext']
    and payload ->> 'version' = '2' and octet_length(payload::text) <= 16000000
  )
);
alter table public.dafter_cloud_backups enable row level security;
revoke all on table public.dafter_cloud_backups from anon, authenticated;
grant select, insert, update on public.dafter_cloud_backups to authenticated;
create policy dafter_cloud_owner on public.dafter_cloud_backups
for all to authenticated
using ((select auth.uid()) = owner and (select mojital_private.allowed_user()))
with check ((select auth.uid()) = owner and (select mojital_private.allowed_user()));
notify pgrst, 'reload schema';
commit;
