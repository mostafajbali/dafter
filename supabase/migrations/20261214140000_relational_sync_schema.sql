-- MOJITAL Dafter — Relational Offline-First Sync Schema & Strict RLS
-- Target: Staging ("دافتر سترنق") first. Do NOT apply to production ("موجيتال دفتر") without explicit owner approval.
-- Preserves legacy public.dafter_cloud_backups and public.dafter_backup_history untouched.

begin;

-- 1. Shared metadata trigger function (SECURITY INVOKER, immutable owner_id & created_at)
create or replace function mojital_private.touch_sync_metadata()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := coalesce(new.updated_at, now());
    new.version := greatest(coalesce(new.version, 1), 1);
    return new;
  end if;

  -- Prevent ownership or creation-time tampering on UPDATE
  new.owner_id := old.owner_id;
  new.created_at := old.created_at;
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end;
$$;

revoke all on function mojital_private.touch_sync_metadata() from public;
grant execute on function mojital_private.touch_sync_metadata() to authenticated;

-- 2. Customers
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  full_name text not null default '' check (length(full_name) <= 200),
  whatsapp_raw text not null default '' check (length(whatsapp_raw) <= 60),
  whatsapp_normalized text not null default '' check (length(whatsapp_normalized) <= 30),
  notes text not null default '' check (length(notes) <= 4000),
  tags text[] not null default '{}' check (cardinality(tags) <= 30),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  last_modified_by_device text null check (last_modified_by_device is null or length(last_modified_by_device) <= 120)
);

create unique index if not exists idx_customers_owner_phone_unique
  on public.customers (owner_id, whatsapp_normalized)
  where deleted_at is null and whatsapp_normalized <> '';

create index if not exists idx_customers_owner_updated
  on public.customers (owner_id, updated_at desc);

-- 3. Suppliers
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 200),
  contact text not null default '' check (length(contact) <= 1000),
  notes text not null default '' check (length(notes) <= 4000),
  is_active boolean not null default true,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  last_modified_by_device text null check (last_modified_by_device is null or length(last_modified_by_device) <= 120)
);

create unique index if not exists idx_suppliers_owner_name_unique
  on public.suppliers (owner_id, lower(trim(name)))
  where deleted_at is null;

create index if not exists idx_suppliers_owner_updated
  on public.suppliers (owner_id, updated_at desc);

-- 4. Subscriptions (sales & stock) with hybrid client-side encrypted credentials
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  customer_id uuid null references public.customers(id) on delete set null,
  supplier_id uuid null references public.suppliers(id) on delete set null,
  record_kind text not null default 'sale' check (record_kind in ('sale', 'stock')),
  title text not null check (length(trim(title)) between 1 and 200),
  plan_type text not null default 'shared' check (plan_type in ('shared', 'private', 'custom', '')),
  custom_plan text not null default '' check (length(custom_plan) <= 120),
  activation_date date not null,
  activation_time text not null default '' check (activation_time = '' or activation_time ~ '^\d{2}:\d{2}$'),
  duration_value integer null check (duration_value is null or (duration_value >= 1 and duration_value <= 36500)),
  duration_unit text not null default '' check (duration_unit in ('days', 'months', 'years', '')),
  custom_unit_name text not null default '' check (length(custom_unit_name) <= 60),
  custom_unit_days integer null check (custom_unit_days is null or (custom_unit_days >= 1 and custom_unit_days <= 36500)),
  end_date date null,
  sale_date date null,
  currency text not null default '' check (length(currency) <= 20),
  wholesale_cost numeric(12,2) null check (wholesale_cost is null or wholesale_cost >= 0),
  sale_price numeric(12,2) null check (sale_price is null or sale_price >= 0),
  total_amount numeric(12,2) null check (total_amount is null or total_amount >= 0),
  renewed_from_id uuid null references public.subscriptions(id) on delete set null,
  -- Client-side AES-GCM-256 encrypted credentials ({version:2, salt, iv, ciphertext})
  credentials_encrypted jsonb null check (
    credentials_encrypted is null or (
      jsonb_typeof(credentials_encrypted) = 'object'
      and credentials_encrypted ?& array['version', 'salt', 'iv', 'ciphertext']
      and credentials_encrypted ->> 'version' = '2'
      and octet_length(credentials_encrypted::text) <= 32768
    )
  ),
  notes text not null default '' check (length(notes) <= 4000),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  last_modified_by_device text null check (last_modified_by_device is null or length(last_modified_by_device) <= 120)
);

create index if not exists idx_subscriptions_owner_end_date
  on public.subscriptions (owner_id, end_date)
  where deleted_at is null and record_kind = 'sale';

create index if not exists idx_subscriptions_owner_sale_date
  on public.subscriptions (owner_id, sale_date desc)
  where deleted_at is null and record_kind = 'sale';

create index if not exists idx_subscriptions_owner_customer
  on public.subscriptions (owner_id, customer_id)
  where deleted_at is null;

create index if not exists idx_subscriptions_owner_supplier
  on public.subscriptions (owner_id, supplier_id)
  where deleted_at is null;

create index if not exists idx_subscriptions_owner_updated
  on public.subscriptions (owner_id, updated_at desc);

-- 5. Payments (installments & settlement ledger with idempotency protection)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default '' check (length(currency) <= 20),
  paid_at date not null,
  method text not null default '' check (length(method) <= 80),
  notes text not null default '' check (length(notes) <= 2000),
  idempotency_key text null check (idempotency_key is null or length(idempotency_key) <= 160),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  last_modified_by_device text null check (last_modified_by_device is null or length(last_modified_by_device) <= 120)
);

create unique index if not exists idx_payments_owner_idempotency
  on public.payments (owner_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_payments_owner_subscription
  on public.payments (owner_id, subscription_id)
  where deleted_at is null;

create index if not exists idx_payments_owner_updated
  on public.payments (owner_id, updated_at desc);

-- 6. Expenses (operational costs for accurate Net Profit)
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 200),
  category text not null default 'general' check (length(trim(category)) between 1 and 80),
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default '' check (length(currency) <= 20),
  expense_date date not null,
  supplier_id uuid null references public.suppliers(id) on delete set null,
  notes text not null default '' check (length(notes) <= 2000),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  last_modified_by_device text null check (last_modified_by_device is null or length(last_modified_by_device) <= 120)
);

create index if not exists idx_expenses_owner_date
  on public.expenses (owner_id, expense_date desc)
  where deleted_at is null;

create index if not exists idx_expenses_owner_updated
  on public.expenses (owner_id, updated_at desc);

-- 7. Tasks
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 200),
  due_date date not null,
  state text not null default 'open' check (state in ('open', 'done')),
  notes text not null default '' check (length(notes) <= 2000),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  last_modified_by_device text null check (last_modified_by_device is null or length(last_modified_by_device) <= 120)
);

create index if not exists idx_tasks_owner_due
  on public.tasks (owner_id, due_date desc)
  where deleted_at is null;

create index if not exists idx_tasks_owner_updated
  on public.tasks (owner_id, updated_at desc);

-- 8. Attach metadata triggers, strict RLS policies, and Realtime publication
do $$
declare
  tbl text;
begin
  foreach tbl in array array['customers', 'suppliers', 'subscriptions', 'payments', 'expenses', 'tasks']
  loop
    execute format('drop trigger if exists trg_%I_sync_metadata on public.%I', tbl, tbl);
    execute format(
      'create trigger trg_%I_sync_metadata before insert or update on public.%I for each row execute function mojital_private.touch_sync_metadata()',
      tbl, tbl
    );

    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all on table public.%I from public, anon, authenticated', tbl);
    -- Soft-delete model: grant select, insert, update only (no hard DELETE from client)
    execute format('grant select, insert, update on table public.%I to authenticated', tbl);

    execute format('drop policy if exists %I on public.%I', 'dafter_' || tbl || '_select', tbl);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select auth.uid()) = owner_id and (select mojital_private.allowed_user()))',
      'dafter_' || tbl || '_select', tbl
    );

    execute format('drop policy if exists %I on public.%I', 'dafter_' || tbl || '_insert', tbl);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = owner_id and (select mojital_private.allowed_user()))',
      'dafter_' || tbl || '_insert', tbl
    );

    execute format('drop policy if exists %I on public.%I', 'dafter_' || tbl || '_update', tbl);
    execute format(
      'create policy %I on public.%I for update to authenticated using ((select auth.uid()) = owner_id and (select mojital_private.allowed_user())) with check ((select auth.uid()) = owner_id and (select mojital_private.allowed_user()))',
      'dafter_' || tbl || '_update', tbl
    );

    -- Add to supabase_realtime publication if publication exists and table not yet included
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (
         select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
       ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
