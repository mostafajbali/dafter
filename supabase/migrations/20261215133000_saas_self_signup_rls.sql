-- MOJITAL Dafter — Phase 3: Self-Signup Multi-User SaaS RLS (STAGING ONLY)
-- Allows any authenticated user who signs up via Supabase Auth to read/write ONLY their own rows
-- (owner_id = auth.uid()), while keeping anon 100% revoked and cross-user isolation strict.

do $$
declare
  tbl text;
begin
  foreach tbl in array array['customers', 'suppliers', 'subscriptions', 'payments', 'expenses', 'tasks']
  loop
    execute format('drop policy if exists %I on public.%I', tbl || '_select_own', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_insert_own', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_update_own', tbl);

    execute format(
      'create policy %I on public.%I for select to authenticated using ((select auth.uid()) = owner_id)',
      tbl || '_select_own', tbl
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = owner_id)',
      tbl || '_insert_own', tbl
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)',
      tbl || '_update_own', tbl
    );
  end loop;
end;
$$;
