begin;
alter table public.dafter_cloud_backups add column reminder_dates date[] not null default '{}';
alter table public.dafter_cloud_backups add constraint dafter_reminder_dates_size
  check (cardinality(reminder_dates) <= 10000);

create table public.dafter_push_devices (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null check (length(endpoint) <= 2048),
  subscription jsonb not null check (octet_length(subscription::text) <= 4096),
  primary key (owner, endpoint)
);
alter table public.dafter_push_devices enable row level security;
revoke all on public.dafter_push_devices from anon, authenticated;
grant select, insert, update, delete on public.dafter_push_devices to authenticated;
create policy dafter_push_owner on public.dafter_push_devices
for all to authenticated
using ((select auth.uid()) = owner and (select mojital_private.allowed_user()))
with check ((select auth.uid()) = owner and (select mojital_private.allowed_user()));

create table public.dafter_push_sent (
  owner uuid not null,
  endpoint text not null,
  reminder_date date not null,
  primary key (owner, endpoint, reminder_date),
  foreign key (owner, endpoint) references public.dafter_push_devices(owner, endpoint) on delete cascade
);
alter table public.dafter_push_sent enable row level security;
revoke all on public.dafter_push_sent from anon, authenticated;

create function public.dafter_due_pushes() returns table (
  owner uuid, endpoint text, subscription jsonb, reminder_date date
)
language sql stable set search_path = ''
as $$
  select device.owner, device.endpoint, device.subscription, due.date
  from public.dafter_push_devices device
  join public.dafter_cloud_backups backup on backup.owner = device.owner
  cross join lateral unnest(backup.reminder_dates) due(date)
  where due.date between current_date and current_date + 3
    and not exists (
      select 1 from public.dafter_push_sent sent
      where sent.owner = device.owner and sent.endpoint = device.endpoint and sent.reminder_date = due.date
    )
  order by due.date
  limit 100;
$$;
revoke all on function public.dafter_due_pushes() from public, anon, authenticated;
grant execute on function public.dafter_due_pushes() to service_role;
notify pgrst, 'reload schema';
commit;
