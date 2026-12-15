-- MOJITAL Dafter — Relational 3-Day Expiry Reminders (backward-compatible with legacy backups)
-- Target: Staging ("دافتر سترنق") first. Do NOT apply to production without explicit owner approval.

begin;

create or replace function public.dafter_due_pushes()
returns table (
  owner uuid,
  endpoint text,
  subscription jsonb,
  reminder_date date
)
language sql
stable
set search_path = ''
as $$
  with relational_due as (
    select distinct
      s.owner_id as owner,
      s.end_date as due_date
    from public.subscriptions s
    where s.record_kind = 'sale'
      and s.deleted_at is null
      and s.end_date between current_date and current_date + 3
      and not exists (
        select 1
        from public.subscriptions r
        where r.owner_id = s.owner_id
          and r.renewed_from_id = s.id
          and r.deleted_at is null
      )
  ),
  legacy_due as (
    select distinct
      b.owner,
      due.date as due_date
    from public.dafter_cloud_backups b
    cross join lateral unnest(b.reminder_dates) due(date)
    where due.date between current_date and current_date + 3
  ),
  all_due as (
    select owner, due_date from relational_due
    union
    select owner, due_date from legacy_due
  )
  select
    device.owner,
    device.endpoint,
    device.subscription,
    due.due_date as reminder_date
  from public.dafter_push_devices device
  join all_due due on due.owner = device.owner
  where not exists (
    select 1
    from public.dafter_push_sent sent
    where sent.owner = device.owner
      and sent.endpoint = device.endpoint
      and sent.reminder_date = due.due_date
  )
  order by due.due_date
  limit 100;
$$;

revoke all on function public.dafter_due_pushes() from public, anon, authenticated;
grant execute on function public.dafter_due_pushes() to service_role;

notify pgrst, 'reload schema';
commit;
