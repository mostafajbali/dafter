begin;

create table public.dafter_backup_history (
  owner uuid not null references auth.users(id) on delete cascade,
  revision uuid not null,
  saved_at timestamptz not null default now(),
  payload jsonb not null,
  primary key (owner, revision)
);
alter table public.dafter_backup_history enable row level security;
revoke all on public.dafter_backup_history from anon, authenticated;
grant select on public.dafter_backup_history to authenticated;
create policy dafter_backup_history_owner on public.dafter_backup_history
for select to authenticated
using ((select auth.uid()) = owner and (select mojital_private.allowed_user()));

create function mojital_private.archive_previous_backup() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.dafter_backup_history (owner, revision, payload)
  values (old.owner, old.revision, old.payload)
  on conflict (owner, revision) do nothing;
  return new;
end;
$$;
revoke all on function mojital_private.archive_previous_backup() from public;
create trigger dafter_archive_changed_backup
before update of payload on public.dafter_cloud_backups
for each row when (old.payload is distinct from new.payload)
execute function mojital_private.archive_previous_backup();

notify pgrst, 'reload schema';
commit;
